#!/usr/bin/env node
import type { S3SigningConfig } from '@gt-sales/adapters';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { s3Send } from '../archive/archive-store.js';
import { nodeRunCommand, type RunCommand } from '../archive/command.js';
import { requiredEnv } from '../archive/env.js';
import {
  bucketObjectLabel,
  S3StorageBucketSource,
  type BucketObjectMeta,
} from '../backup/buckets.js';
import { countCopyRows } from '../backup/copy-rows.js';
import { APP_SCHEMAS, PgDumpDatabaseExporter, pgConnectionEnv } from '../backup/pg-dump.js';
import { PsqlSourceCompletenessGuard } from '../backup/sources.js';
import { PsqlAndS3RestoreTarget, TARGET_SCHEMAS_QUERY } from '../restore/target.js';
import { copyLateRows, setBackupLogin } from './late-rows.js';

/**
 * Copies the live project into an empty Supabase project in another region
 * (docs/RUNBOOKS/database-move.md). It only reads the source, with the nightly
 * backup's own read-only login, and it never clears the target: a target that
 * already holds the CRM keeps its database, and only missing or different
 * files are sent. The log holds table names and counts, never a value, a key
 * or a customer's file name, because this repository's logs are public.
 */

const SOURCE_REF = 'xykrphbgpwisqacpyeiv';
const POOLER_CLUSTERS = ['aws-0', 'aws-1'] as const;
const FILE_TIMEOUT_MS = 120_000;
const PARALLEL_FILES = 6;

export interface MoveTarget {
  ref: string;
  region: string;
  password: string;
}

/** Refuses anything that could make the live project the target. */
export function moveTarget(env: NodeJS.ProcessEnv): MoveTarget {
  const ref = requiredEnv('TARGET_PROJECT_REF', env);
  if (!/^[a-z]{20}$/.test(ref)) throw new Error('TARGET_PROJECT_REF must be a project ref');
  if (ref === SOURCE_REF || requiredEnv('SOURCE_DATABASE_URL', env).includes(ref)) {
    throw new Error('move_target_is_the_source');
  }
  return {
    ref,
    region: requiredEnv('TARGET_REGION', env),
    password: requiredEnv('TARGET_DATABASE_PASSWORD', env),
  };
}

export function targetDatabaseUrl(target: MoveTarget, cluster: string): string {
  const host = `${cluster}-${target.region}.pooler.supabase.com`;
  return `postgresql://postgres.${target.ref}:${encodeURIComponent(target.password)}@${host}:5432/postgres`;
}

/** The files the target lacks or holds with another size or checksum. */
export function filesToCopy(
  source: readonly BucketObjectMeta[],
  target: readonly BucketObjectMeta[],
): BucketObjectMeta[] {
  const held = new Map(target.map((object) => [object.key, object]));
  return source.filter((object) => {
    const other = held.get(object.key);
    return !other || other.sizeBytes !== object.sizeBytes || other.etag !== object.etag;
  });
}

async function eachInParallel<T>(items: readonly T[], work: (item: T) => Promise<void>) {
  const queue = [...items];
  await Promise.all(
    Array.from({ length: PARALLEL_FILES }, async () => {
      for (let item = queue.shift(); item !== undefined; item = queue.shift()) await work(item);
    }),
  );
}

function storage(
  env: NodeJS.ProcessEnv,
  side: 'SOURCE' | 'TARGET',
  endpoint: string,
  region: string,
) {
  return {
    endpoint,
    region,
    accessKeyId: requiredEnv(`${side}_STORAGE_ACCESS_KEY_ID`, env),
    secretAccessKey: requiredEnv(`${side}_STORAGE_SECRET_ACCESS_KEY`, env),
    bucket: '',
  } satisfies S3SigningConfig;
}

/** Copies one file with its content type, which decides how a browser shows it. */
async function copyFile(source: S3SigningConfig, target: S3SigningConfig, key: string) {
  const read = await s3Send(source, { method: 'GET', key, headers: {} }, fetch, FILE_TIMEOUT_MS);
  if (!read.ok) {
    throw new Error(
      `move_file_read_failed:${bucketObjectLabel(source.bucket, key)}:${read.status}`,
    );
  }
  const body = new Uint8Array(await read.arrayBuffer());
  const headers: Record<string, string> = {};
  for (const name of ['content-type', 'cache-control']) {
    const value = read.headers.get(name);
    if (value) headers[name] = value;
  }
  const sent = await s3Send(target, { method: 'PUT', key, headers, body }, fetch, FILE_TIMEOUT_MS);
  if (!sent.ok) {
    throw new Error(
      `move_file_write_failed:${bucketObjectLabel(target.bucket, key)}:${sent.status}`,
    );
  }
}

async function copyFiles(source: S3SigningConfig, target: S3SigningConfig): Promise<void> {
  const from = new S3StorageBucketSource(source);
  const to = new S3StorageBucketSource(target);
  const buckets = await from.listBuckets();
  if (!buckets?.length) throw new Error('move_source_buckets_not_listed');
  for (const bucket of buckets) {
    const files = (await from.listObjects(bucket)) ?? [];
    const held = await to.listObjects(bucket);
    if (!held) throw new Error(`move_target_bucket_missing:${bucket}`);
    const missing = filesToCopy(files, held);
    await eachInParallel(missing, (file) =>
      copyFile({ ...source, bucket }, { ...target, bucket }, file.key),
    );
    const left = filesToCopy(files, (await to.listObjects(bucket)) ?? []);
    log({
      event: 'move_files',
      bucket,
      files: files.length,
      copied: missing.length,
      different: left.length,
    });
    if (left.length > 0) throw new Error(`move_files_different:${bucket}:${left.length}`);
  }
}

function log(line: Record<string, unknown>): void {
  console.info(JSON.stringify(line));
}

/**
 * `copy` fills the new project. `late-rows` adds what the old one received
 * after that copy, then its files. `backup-login` opens the new project to the
 * nightly backup.
 */
export const MOVE_STEPS = ['copy', 'late-rows', 'backup-login'] as const;

export function moveStep(env: NodeJS.ProcessEnv): (typeof MOVE_STEPS)[number] {
  const step = MOVE_STEPS.find((name) => name === (env['MOVE_STEP'] || 'copy'));
  if (!step) throw new Error('MOVE_STEP must be copy, late-rows or backup-login');
  return step;
}

export async function runMove(env: NodeJS.ProcessEnv, run: RunCommand = nodeRunCommand) {
  const step = moveStep(env);
  const sourceUrl = requiredEnv('SOURCE_DATABASE_URL', env);
  const unreadable = await new PsqlSourceCompletenessGuard(sourceUrl, run).unreadableTables();
  if (unreadable.length > 0) throw new Error(`move_source_unreadable:${unreadable.join(',')}`);
  log({ event: 'move_source_ready' });

  const target = moveTarget(env);
  const sourceStorage = storage(
    env,
    'SOURCE',
    requiredEnv('SOURCE_STORAGE_ENDPOINT', env),
    requiredEnv('SOURCE_STORAGE_REGION', env),
  );
  const targetStorage = storage(
    env,
    'TARGET',
    `https://${target.ref}.storage.supabase.co/storage/v1/s3`,
    target.region,
  );

  const query = async (url: string, sql: string) => {
    const { hostname, port, username } = new URL(url);
    return run('psql', ['--no-psqlrc', '--tuples-only', '--no-align', '--command', sql], {
      env: pgConnectionEnv(
        { host: hostname, port, user: username, password: target.password, database: 'postgres' },
        env,
      ),
    });
  };
  let targetUrl: string | undefined;
  let schemas = '';
  for (const cluster of POOLER_CLUSTERS) {
    const url = targetDatabaseUrl(target, cluster);
    const answer = await query(url, TARGET_SCHEMAS_QUERY);
    if (answer.exitCode !== 0) continue;
    targetUrl = url;
    log({ event: 'move_target_ready', cluster });
    schemas = new TextDecoder().decode(answer.stdout).trim();
    break;
  }
  if (!targetUrl) throw new Error('move_target_not_reachable: check TARGET_DATABASE_PASSWORD');

  if (step !== 'copy' && schemas === '0') throw new Error('move_target_is_empty');
  if (step === 'backup-login') {
    await setBackupLogin(sourceUrl, targetUrl, run, env);
    log({ event: 'move_backup_login_set' });
    return;
  }
  if (step === 'late-rows') {
    log({ event: 'move_late_rows', added: await copyLateRows(sourceUrl, targetUrl, run, env) });
  } else if (schemas === '0') {
    const restore = new PsqlAndS3RestoreTarget({
      databaseUrl: targetUrl,
      skipRoles: false,
      run,
      baseEnv: env,
    });
    await restore.preflight();
    const dump = await new PgDumpDatabaseExporter(
      sourceUrl,
      run,
      { authData: 'skip', history: 'include' },
      env,
    ).exportAll();
    await restore.applyDatabase(dump);
    const expected = countCopyRows(new TextDecoder().decode(dump.data));
    const actual = await restore.countRows(Object.keys(expected));
    const different = Object.keys(expected).filter((name) => expected[name] !== actual[name]);
    const rows = Object.values(expected).reduce((sum, count) => sum + count, 0);
    log({
      event: 'move_database',
      schemas: APP_SCHEMAS,
      tables: Object.keys(expected).length,
      rows,
      different,
    });
    if (different.length > 0) throw new Error('move_row_counts_different');
  } else {
    log({ event: 'move_database_kept', reason: 'the target already holds the CRM' });
  }

  await copyFiles(sourceStorage, targetStorage);
  log({ event: 'move_completed' });
}

const entry = process.argv[1];
if (entry && import.meta.url === pathToFileURL(resolve(entry)).href) {
  runMove(process.env).catch((error: unknown) => {
    console.error(
      JSON.stringify({
        event: 'move_failed',
        message: error instanceof Error ? error.message : 'non_error_thrown',
      }),
    );
    process.exitCode = 1;
  });
}

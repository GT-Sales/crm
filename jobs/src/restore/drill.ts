#!/usr/bin/env node
import { signS3Request, type S3SigningConfig } from '@gt-sales/adapters';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';

import { S3ArchiveReader, S3ArchiveWriter } from '../archive/archive-store.js';
import { requiredEnv } from '../archive/env.js';

/**
 * Helpers for the restore drill (scripts/restore-drill/drill.sh,
 * docs/RUNBOOKS/restore-drill.md). Everything they print is counts, sizes,
 * hashes, table names and times: never an object key, a row value or a
 * credential, so the drill's summary can be pasted anywhere.
 *
 * The `buckets`, `put`, `summary` and `verify-files` commands only reach
 * `DRILL_STORAGE_ENDPOINT`, the drill's own throwaway S3 container. Only
 * `latest-run` reads the archive, with the same reader key the restore uses.
 */

function drillStorage(bucket: string): S3SigningConfig {
  return {
    endpoint: requiredEnv('DRILL_STORAGE_ENDPOINT'),
    region: process.env.DRILL_STORAGE_REGION ?? 'us-east-1',
    bucket,
    accessKeyId: requiredEnv('DRILL_STORAGE_ACCESS_KEY_ID'),
    secretAccessKey: requiredEnv('DRILL_STORAGE_SECRET_ACCESS_KEY'),
  };
}

async function createBucket(bucket: string): Promise<void> {
  const { url, headers } = signS3Request(drillStorage(bucket), {
    method: 'PUT',
    key: '',
    headers: {},
  });
  const response = await fetch(url, { method: 'PUT', headers });
  // 409: it exists already, which is fine for a drill run twice.
  if (!response.ok && response.status !== 409) {
    throw new Error(`drill_bucket_create_failed:${bucket}:${response.status}`);
  }
}

export interface BucketSummary {
  bucket: string;
  objects: number;
  bytes: number;
}

async function summarizeBucket(bucket: string): Promise<BucketSummary> {
  const objects = await new S3ArchiveReader(drillStorage(bucket), fetch, 120_000).listObjects('');
  return {
    bucket,
    objects: objects.length,
    bytes: objects.reduce((sum, object) => sum + object.sizeBytes, 0),
  };
}

const RUN_MANIFEST = /^(run-[A-Za-z0-9._-]+)\/manifest\.json\.enc$/;

/** The newest run that finished (has its manifest), by name, which sorts by capture time. */
async function latestRun(): Promise<string> {
  const reader = new S3ArchiveReader(
    {
      endpoint: requiredEnv('B2_ARCHIVE_ENDPOINT'),
      region: requiredEnv('B2_ARCHIVE_REGION'),
      bucket: requiredEnv('B2_ARCHIVE_BUCKET'),
      accessKeyId: requiredEnv('B2_ARCHIVE_READER_KEY_ID'),
      secretAccessKey: requiredEnv('B2_ARCHIVE_READER_APPLICATION_KEY'),
    },
    fetch,
    120_000,
  );
  const runs = (await reader.listObjects('run-'))
    .map((object) => RUN_MANIFEST.exec(object.key)?.[1])
    .filter((id): id is string => id !== undefined)
    .sort();
  const newest = runs.at(-1);
  if (!newest) throw new Error('drill_no_finished_run_in_archive');
  return newest;
}

export interface FileCheckResult {
  checked: number;
  matched: number;
  missing: number;
  mismatched: number;
}

/**
 * Every `available` document row of the restored database (tab-separated
 * `workspace_id`, `object_key`, `checksum_sha256`, `size_bytes` on stdin),
 * fetched back from the restored `documents` bucket and checked against the
 * row's own SHA-256 and size.
 */
export async function verifyFiles(
  rows: string,
  get: (key: string) => Promise<Uint8Array | undefined>,
): Promise<FileCheckResult> {
  const result: FileCheckResult = { checked: 0, matched: 0, missing: 0, mismatched: 0 };
  for (const line of rows.split(/\r?\n/)) {
    if (line.trim() === '') continue;
    const [workspaceId = '', objectKey = '', sha256 = '', size = ''] = line.split('\t');
    result.checked += 1;
    const body = await get(`workspaces/${workspaceId}/${objectKey}`);
    if (!body) {
      result.missing += 1;
      continue;
    }
    const ok =
      body.byteLength === Number(size) &&
      createHash('sha256').update(body).digest('hex') === sha256;
    if (ok) result.matched += 1;
    else result.mismatched += 1;
  }
  return result;
}

/** Every document checked came back whole. */
export function filesAllMatched(result: FileCheckResult): boolean {
  return result.missing === 0 && result.mismatched === 0;
}

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString('utf8');
}

const reportLineSchema = z.object({
  event: z.string().optional(),
  runId: z.string().optional(),
  verified: z.boolean().optional(),
  restored: z.boolean().optional(),
  failedStage: z.string().optional(),
  failureReason: z.string().optional(),
  rowCountMismatches: z.array(z.unknown()).optional(),
  missingArtifacts: z.array(z.unknown()).optional(),
  mismatchedArtifacts: z.array(z.unknown()).optional(),
  restoreDurationMs: z.number().optional(),
  message: z.string().optional(),
  manifest: z
    .object({
      capturedAt: z.string().optional(),
      rowCounts: z.record(z.string(), z.number()).optional(),
      counts: z.record(z.string(), z.unknown()).optional(),
      exclusions: z.unknown().optional(),
      bucketObjects: z
        .array(
          z.object({
            bucket: z.string(),
            key: z.string().optional(),
            artifact: z.string().optional(),
          }),
        )
        .optional(),
      missingObjects: z.array(z.unknown()).optional(),
      artifactCount: z.number().optional(),
    })
    .optional(),
});

export type ReportLine = z.input<typeof reportLineSchema>;

/**
 * The restore CLI's `restore_report` (or `restore_failed`) line, reduced to
 * what the drill summary needs: no object keys (the manifest's bucket and
 * missing-object lists name them), only counts per bucket.
 */
export function summarizeReport(input: ReportLine): Record<string, unknown> {
  const line = reportLineSchema.parse(input);
  const manifest = line.manifest ?? {};
  const perBucket: Record<string, number> = {};
  for (const object of manifest.bucketObjects ?? []) {
    perBucket[object.bucket] = (perBucket[object.bucket] ?? 0) + 1;
  }
  const rowCounts = manifest.rowCounts ?? {};
  return {
    event: line.event,
    runId: line.runId,
    verified: line.verified ?? false,
    restored: line.restored ?? false,
    failedStage: line.failedStage,
    failureReason: line.failureReason ?? line.message,
    rowCountMismatches: line.rowCountMismatches?.length ?? 0,
    missingArtifacts: line.missingArtifacts?.length ?? 0,
    mismatchedArtifacts: line.mismatchedArtifacts?.length ?? 0,
    restoreDurationMs: line.restoreDurationMs,
    capturedAt: manifest.capturedAt,
    artifactCount: manifest.artifactCount,
    tables: Object.keys(rowCounts).length,
    rows: Object.values(rowCounts).reduce((sum, count) => sum + count, 0),
    manifestCounts: manifest.counts,
    missingObjectsInBackup: manifest.missingObjects?.length ?? 0,
    sweptObjectsPerBucket: perBucket,
    exclusions: manifest.exclusions,
  };
}

export async function main(argv: readonly string[]): Promise<void> {
  const [command, ...args] = argv;
  switch (command) {
    case 'buckets':
      for (const bucket of args) await createBucket(bucket);
      return;
    case 'put': {
      const [bucket = '', key = '', file = ''] = args;
      if (!bucket || !key || !file) break;
      await new S3ArchiveWriter(drillStorage(bucket)).putObject(key, await readFile(file));
      return;
    }
    case 'summary':
      for (const bucket of args) console.info(JSON.stringify(await summarizeBucket(bucket)));
      return;
    case 'latest-run':
      console.info(await latestRun());
      return;
    case 'verify-files': {
      const reader = new S3ArchiveReader(drillStorage(args[0] ?? 'documents'), fetch, 120_000);
      const result = await verifyFiles(await readStdin(), (key) => reader.getObject(key));
      console.info(JSON.stringify(result));
      // The counts are printed either way; the exit code is what fails the drill.
      if (!filesAllMatched(result)) process.exitCode = 1;
      return;
    }
    case 'summarize-report': {
      const line = (await readStdin())
        .split(/\r?\n/)
        .find((text) => /"event":"restore_(report|failed)"/.test(text));
      if (!line) throw new Error('drill_no_restore_report');
      console.info(
        JSON.stringify(summarizeReport(reportLineSchema.parse(JSON.parse(line))), null, 2),
      );
      return;
    }
    default:
      break;
  }
  throw new Error(
    'usage: drill buckets|put|summary|latest-run|verify-files|summarize-report [args]',
  );
}

const entry = process.argv[1];
if (entry && import.meta.url === pathToFileURL(resolve(entry)).href) {
  main(process.argv.slice(2)).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : 'drill_failed');
    process.exitCode = 1;
  });
}

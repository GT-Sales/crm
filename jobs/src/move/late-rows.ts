import { createHash, createHmac, pbkdf2Sync, randomBytes } from 'node:crypto';

import type { RunCommand } from '../archive/command.js';
import { parseConnectionUrl, pgConnectionEnv } from '../backup/pg-dump.js';
import { psqlErrorLines } from '../restore/target.js';

/**
 * What CanadaWide's outage path writes while the CRM is stopped
 * (docs/RUNBOOKS/intake-fallback.md): the lead, its ID step and its receipt.
 */
export const LATE_TABLES = [
  'public.internet_leads',
  'public.mobility_leads',
  'public.mobility_id_uploads',
  'app.idempotency_keys',
] as const;

const WINDOW = "interval '2 days'";

async function psql(
  run: RunCommand,
  url: string,
  baseEnv: NodeJS.ProcessEnv,
  args: readonly string[],
  input?: Uint8Array,
): Promise<Uint8Array> {
  const result = await run(
    'psql',
    ['--no-psqlrc', '--quiet', '--tuples-only', '--no-align', '--set', 'ON_ERROR_STOP=1', ...args],
    { env: pgConnectionEnv(parseConnectionUrl(url), baseEnv), ...(input ? { input } : {}) },
  );
  // Only psql's error lines: its DETAIL and CONTEXT lines quote customer rows.
  if (result.exitCode !== 0) throw new Error(`move_psql_failed:${psqlErrorLines(result.stderr)}`);
  return result.stdout;
}

/**
 * Adds the rows the old project received after the copy. A row the target
 * already holds is left alone. Triggers stay off, so the lead alert that the
 * old project already sent is not queued a second time.
 */
export async function copyLateRows(
  sourceUrl: string,
  targetUrl: string,
  run: RunCommand,
  baseEnv: NodeJS.ProcessEnv,
): Promise<Record<string, number>> {
  const script: Buffer[] = [Buffer.from('set session_replication_role = replica;\n')];
  for (const [index, table] of LATE_TABLES.entries()) {
    const rows = await psql(run, sourceUrl, baseEnv, [
      '--command',
      `copy (select * from ${table} where created_at > now() - ${WINDOW}) to stdout`,
    ]);
    script.push(
      Buffer.from(
        `create temp table late_${index} (like ${table}) on commit drop;\ncopy late_${index} from stdin;\n`,
      ),
      Buffer.from(rows),
      Buffer.from(
        `\\.\nwith added as (insert into ${table} select * from late_${index} on conflict do nothing returning 1)
select '${table}=' || count(*) from added;\n`,
      ),
    );
  }
  const output = await psql(
    run,
    targetUrl,
    baseEnv,
    ['--single-transaction', '--file', '-'],
    Buffer.concat(script),
  );
  const added = Object.fromEntries(
    new TextDecoder()
      .decode(output)
      .split('\n')
      .filter((line) => line.includes('='))
      .map((line) => {
        const [table = '', count] = line.trim().split('=');
        return [table, Number(count)];
      }),
  );
  if (LATE_TABLES.some((table) => !Number.isInteger(added[table]))) {
    throw new Error('move_late_rows_not_counted');
  }
  return added;
}

/** Postgres's stored form of a password, so the password never reaches a server log. */
export function scramVerifier(password: string, salt = randomBytes(16)): string {
  const iterations = 4096;
  const salted = pbkdf2Sync(password, salt, iterations, 32, 'sha256');
  const hmac = (text: string) => createHmac('sha256', salted).update(text).digest();
  const storedKey = createHash('sha256').update(hmac('Client Key')).digest('base64');
  return `SCRAM-SHA-256$${iterations}:${salt.toString('base64')}$${storedKey}:${hmac('Server Key').toString('base64')}`;
}

/** Lets the nightly backup sign in to the new project with the password it already has. */
export async function setBackupLogin(
  sourceUrl: string,
  targetUrl: string,
  run: RunCommand,
  baseEnv: NodeJS.ProcessEnv,
): Promise<void> {
  const { user, password } = parseConnectionUrl(sourceUrl);
  if (user.split('.')[0] !== 'backup_reader') throw new Error('move_source_is_not_backup_reader');
  await psql(
    run,
    targetUrl,
    baseEnv,
    ['--file', '-'],
    Buffer.from(`alter role backup_reader login password '${scramVerifier(password)}';\n`),
  );
}

import { describe, expect, it } from 'vitest';

import type { RunCommand } from '../src/archive/command.js';
import { moveStep } from '../src/move/cli.js';
import { copyLateRows, LATE_TABLES, scramVerifier, setBackupLogin } from '../src/move/late-rows.js';

const source = 'postgresql://backup_reader.old:s3cret@old:5432/postgres';
const target = 'postgresql://postgres.new:other@new:5432/postgres';
const bytes = (text: string) => new TextEncoder().encode(text);

describe('late rows', () => {
  it('writes only to the target, with triggers off and existing rows kept', async () => {
    const calls: { host?: string; args: readonly string[]; input: string }[] = [];
    const run: RunCommand = async (_command, args, options) => {
      const host = options?.env?.['PGHOST'];
      calls.push({ host, args, input: new TextDecoder().decode(options?.input) });
      const stdout = host === 'new' ? LATE_TABLES.map((t) => `${t}=1`).join('\n') : 'row\n';
      return { stdout: bytes(stdout), stderr: '', exitCode: 0 };
    };
    const added = await copyLateRows(source, target, run, {});
    expect(added).toEqual(Object.fromEntries(LATE_TABLES.map((t) => [t, 1])));

    const reads = calls.filter(({ host }) => host === 'old');
    expect(reads).toHaveLength(LATE_TABLES.length);
    expect(
      reads.every(({ args, input }) => /^copy \(select/.test(args.at(-1) ?? '') && !input),
    ).toBe(true);
    const [write, ...more] = calls.filter(({ host }) => host === 'new');
    expect(more).toEqual([]);
    expect(write?.args).toContain('--single-transaction');
    expect(write?.input.startsWith('set session_replication_role = replica;')).toBe(true);
    expect(write?.input.match(/on conflict do nothing/g)).toHaveLength(LATE_TABLES.length);
  });

  it('never repeats a customer row in an error', async () => {
    const run: RunCommand = async () => ({
      stdout: bytes(''),
      stderr: 'psql:<stdin>:3: ERROR:  bad row\nCONTEXT:  COPY late_0, line 1: "jane@example.com"',
      exitCode: 3,
    });
    const failure = copyLateRows(source, target, run, {});
    await expect(failure).rejects.toThrow('bad row');
    await expect(failure).rejects.not.toThrow('jane@example.com');
  });

  it('sends the backup password only in its stored form', async () => {
    let input = '';
    const run: RunCommand = async (_command, _args, options) => {
      input = new TextDecoder().decode(options?.input);
      return { stdout: bytes(''), stderr: '', exitCode: 0 };
    };
    await setBackupLogin(source, target, run, {});
    expect(input).toContain("alter role backup_reader login password 'SCRAM-SHA-256$4096:");
    expect(input).not.toContain('s3cret');
    await expect(setBackupLogin(target, target, run, {})).rejects.toThrow('not_backup_reader');
  });

  it('builds the verifier of RFC 7677', () => {
    expect(scramVerifier('pencil', Buffer.from('W22ZaJ0SNY7soEsUEjb6gQ==', 'base64'))).toBe(
      'SCRAM-SHA-256$4096:W22ZaJ0SNY7soEsUEjb6gQ==$WG5d8oPm3OtcPnkdi4Uo7BkeZkBFzpcXkuLmtbsT4qY=:wfPLwcE6nTWhTAmQ7tl2KeoiWGPlZqQxSrmfPwDl2dU=',
    );
  });

  it('refuses an unknown step', () => {
    expect(moveStep({})).toBe('copy');
    expect(() => moveStep({ MOVE_STEP: 'switch' })).toThrow('MOVE_STEP');
  });
});

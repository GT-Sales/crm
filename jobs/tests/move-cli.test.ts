import { describe, expect, it } from 'vitest';

import { filesToCopy, moveTarget, targetDatabaseUrl } from '../src/move/cli.js';

const env = {
  SOURCE_DATABASE_URL: 'postgresql://backup_reader.xykrphbgpwisqacpyeiv:p@source:5432/postgres',
  TARGET_PROJECT_REF: 'abcdefghijklmnopqrst',
  TARGET_REGION: 'us-east-1',
  TARGET_DATABASE_PASSWORD: 'p@ss/word',
};

describe('database move', () => {
  it('never takes the live project as the target', () => {
    expect(() => moveTarget({ ...env, TARGET_PROJECT_REF: 'xykrphbgpwisqacpyeiv' })).toThrow(
      'move_target_is_the_source',
    );
  });

  it('names a missing password without a value', () => {
    expect(() => moveTarget({ ...env, TARGET_DATABASE_PASSWORD: ' ' })).toThrow(
      'TARGET_DATABASE_PASSWORD is required',
    );
  });

  it('encodes the password in the connection URL', () => {
    const url = new URL(targetDatabaseUrl(moveTarget(env), 'aws-1'));
    expect(url.hostname).toBe('aws-1-us-east-1.pooler.supabase.com');
    expect(decodeURIComponent(url.password)).toBe('p@ss/word');
  });

  it('copies only files that are missing or different', () => {
    const file = (key: string, sizeBytes: number, etag: string) => ({ key, sizeBytes, etag });
    const source = [file('same', 1, 'a'), file('new', 1, 'b'), file('changed', 2, 'c')];
    const target = [file('same', 1, 'a'), file('changed', 2, 'old')];
    expect(filesToCopy(source, target).map(({ key }) => key)).toEqual(['new', 'changed']);
  });
});

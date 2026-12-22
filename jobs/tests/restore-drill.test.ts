import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import { filesAllMatched, summarizeReport, verifyFiles } from '../src/restore/drill.js';

const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const encode = (text: string) => new TextEncoder().encode(text);

describe('verifyFiles', () => {
  it('counts matched, missing and mismatched documents under their workspace keys', async () => {
    const good = encode('%PDF good');
    const store = new Map<string, Uint8Array>([
      ['workspaces/ws-1/a.pdf', good],
      ['workspaces/ws-1/b.pdf', encode('changed')],
    ]);
    const requested: string[] = [];
    const rows = [
      ['ws-1', 'a.pdf', sha(good), String(good.byteLength)],
      ['ws-1', 'b.pdf', sha(encode('original')), '8'],
      ['ws-2', 'c.pdf', sha(good), String(good.byteLength)],
    ]
      .map((row) => row.join('\t'))
      .join('\n');

    const result = await verifyFiles(`${rows}\n`, async (key) => {
      requested.push(key);
      return store.get(key);
    });

    expect(result).toEqual({ checked: 3, matched: 1, missing: 1, mismatched: 1 });
    expect(requested).toEqual([
      'workspaces/ws-1/a.pdf',
      'workspaces/ws-1/b.pdf',
      'workspaces/ws-2/c.pdf',
    ]);
  });

  it('treats a size difference as a mismatch even when nothing else is wrong', async () => {
    const body = encode('abc');
    const result = await verifyFiles(`ws\tk\t${sha(body)}\t4`, async () => body);
    expect(result).toEqual({ checked: 1, matched: 0, missing: 0, mismatched: 1 });
  });
});

describe('filesAllMatched', () => {
  it('fails on any missing or mismatched document', () => {
    expect(filesAllMatched({ checked: 2, matched: 2, missing: 0, mismatched: 0 })).toBe(true);
    expect(filesAllMatched({ checked: 2, matched: 1, missing: 1, mismatched: 0 })).toBe(false);
    expect(filesAllMatched({ checked: 2, matched: 1, missing: 0, mismatched: 1 })).toBe(false);
  });
});

describe('summarizeReport', () => {
  it('keeps counts and drops every object key the manifest names', () => {
    const summary = summarizeReport({
      event: 'restore_report',
      runId: 'run-1',
      verified: true,
      restored: true,
      rowCountMismatches: [],
      restoreDurationMs: 1200,
      manifest: {
        capturedAt: '2026-12-20T17:19:41.796Z',
        rowCounts: { 'app.leads': 10, 'app.files': 4 },
        bucketObjects: [
          { bucket: 'mobility-ids', key: 'secret-name.jpg' },
          { bucket: 'mobility-ids', key: 'other.jpg' },
          { bucket: 'blog-images', key: 'cover.png' },
        ],
        missingObjects: [{ key: 'lost.pdf' }],
        artifactCount: 12,
      },
    });

    expect(summary).toMatchObject({
      verified: true,
      restored: true,
      rowCountMismatches: 0,
      tables: 2,
      rows: 14,
      missingObjectsInBackup: 1,
      sweptObjectsPerBucket: { 'mobility-ids': 2, 'blog-images': 1 },
    });
    expect(JSON.stringify(summary)).not.toMatch(/secret-name|other\.jpg|cover\.png|lost\.pdf/);
  });

  it('carries the failure of a restore that stopped', () => {
    expect(
      summarizeReport({
        event: 'restore_failed',
        runId: 'run-2',
        message: 'RECOVERY_PRIVATE_KEY_PATH is not a readable file',
      }),
    ).toMatchObject({
      verified: false,
      restored: false,
      failureReason: 'RECOVERY_PRIVATE_KEY_PATH is not a readable file',
    });
  });
});

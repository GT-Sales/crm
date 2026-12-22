import { sha256Hex } from '@gt-sales/adapters';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import { InMemoryArchiveBackend } from '../src/archive/archive-store.js';
import {
  generateTestRecipientKeyPair,
  TestEnvelopeDecryptor,
  TestEnvelopeEncryptor,
} from '../src/archive/encryptor.js';
import { backupManifestSchema } from '../src/archive/manifest.js';
import {
  bucketArtifactName,
  FakeStorageBucketSource,
  type StorageBucketSource,
} from '../src/backup/buckets.js';
import {
  blobKey,
  FILE_STORE_PREFIX,
  formatFilesList,
  markerKey,
  parseFileStoreListing,
  parseFilesList,
} from '../src/backup/file-store.js';
import { BackupIncompleteError, runBackup, type BackupRunDependencies } from '../src/backup/run.js';
import { FakeSourceCompletenessGuard } from '../src/backup/sources.js';
import { runRestore, type RestoreTarget } from '../src/restore/run.js';
import { runRetention } from '../src/retention/run.js';

const encode = (text: string) => new TextEncoder().encode(text);
const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const DAY = 24 * 60 * 60_000;

const DOCUMENT = encode('crm-document');
const ID_PHOTO = encode('canadawide-licence-photo');
const COVER = encode('blog-cover');
const DOCUMENT_KEY = 'workspaces/w1/candidate/w1/token';
const ID_KEY = 'lead-1/file-1.jpg';
const COVER_KEY = 'covers/post-1/cover.jpg';

function dataSql(documentSha = sha256Hex(DOCUMENT), documentSize = DOCUMENT.byteLength): string {
  return [
    'COPY "app"."files" ("id", "workspace_id", "bucket", "object_key", "size_bytes", "checksum_sha256", "status") FROM stdin;',
    [
      'f1',
      'w1',
      'documents',
      'candidate/w1/token',
      String(documentSize),
      documentSha,
      'available',
    ].join('\t'),
    '\\.',
    'COPY "public"."mobility_id_uploads" ("id", "lead_id", "id_file_path") FROM stdin;',
    `u1\tlead-1\t${ID_KEY}`,
    '\\.',
    'COPY "public"."posts" ("id", "cover_path") FROM stdin;',
    `p1\t${COVER_KEY}`,
    '\\.',
    '',
  ].join('\n');
}

function storage(): Map<string, Map<string, Uint8Array>> {
  return new Map([
    ['documents', new Map([[DOCUMENT_KEY, DOCUMENT]])],
    ['mobility-ids', new Map([[ID_KEY, ID_PHOTO]])],
    ['blog-images', new Map([[COVER_KEY, COVER]])],
  ]);
}

/** Counts every download, as Supabase counts its egress. */
function countingSource(buckets: Map<string, Map<string, Uint8Array>>) {
  const inner = new FakeStorageBucketSource(buckets);
  const downloads: string[] = [];
  const source: StorageBucketSource = {
    listBuckets: () => inner.listBuckets(),
    listObjects: (bucket) => inner.listObjects(bucket),
    getObject: async (bucket, key) => {
      downloads.push(`${bucket}/${key}`);
      return inner.getObject(bucket, key);
    },
  };
  return { source, downloads };
}

function harness() {
  let clock = new Date('2026-12-21T06:17:00.000Z');
  const backend = new InMemoryArchiveBackend(() => clock);
  const { publicKeyBase64, privateKeyBase64 } = generateTestRecipientKeyPair();
  const buckets = storage();
  const counted = countingSource(buckets);
  let runs = 0;
  const deps = (sql = dataSql()): BackupRunDependencies => ({
    deployment: 'gt-sales',
    runId: `run-${(runs += 1)}`,
    now: () => clock,
    encryptor: new TestEnvelopeEncryptor(publicKeyBase64),
    archiveWriter: backend.asWriter(),
    database: {
      exportAll: async () => ({
        roles: encode('roles'),
        schema: encode('schema'),
        data: encode(sql),
      }),
    },
    storageSource: { getObject: (bucket, key) => counted.source.getObject(bucket, key) },
    guard: new FakeSourceCompletenessGuard([]),
    sourceIds: {},
    toolVersions: {},
    bucketSweep: {
      source: counted.source,
      documentsBucket: 'documents',
      requiredBuckets: ['documents', 'mobility-ids', 'blog-images'],
    },
    fileStore: { archiveReader: backend.asReader() },
  });
  return {
    backend,
    buckets,
    downloads: counted.downloads,
    now: () => clock,
    deps,
    decryptor: new TestEnvelopeDecryptor(privateKeyBase64),
    advance: (ms: number) => {
      clock = new Date(clock.getTime() + ms);
    },
  };
}

async function manifestOf(h: ReturnType<typeof harness>, runId: string) {
  const ciphertext = await h.backend.asReader().getObject(`${runId}/manifest.json.enc`);
  if (!ciphertext) throw new Error('manifest missing');
  return backupManifestSchema.parse(JSON.parse(decode(await h.decryptor.decrypt(ciphertext))));
}

describe('the shared file store', () => {
  it('downloads every file once, then nothing on the next night', async () => {
    const h = harness();
    const first = await runBackup(h.deps());
    expect(first.downloadedObjectCount).toBe(3);
    expect(first.downloadedBytes).toBe(
      DOCUMENT.byteLength + ID_PHOTO.byteLength + COVER.byteLength,
    );

    const stored = parseFileStoreListing(await h.backend.asReader().listObjects(FILE_STORE_PREFIX));
    expect([...stored.blobs.keys()].sort()).toEqual(
      [sha256Hex(DOCUMENT), sha256Hex(ID_PHOTO), sha256Hex(COVER)].sort(),
    );
    // No run folder holds a file payload; the run lists the blobs it needs.
    const runKeys = (await h.backend.asReader().listObjects('run-1/')).map((o) => o.key).sort();
    expect(runKeys).toEqual([
      'run-1/data.sql.enc',
      'run-1/files.txt',
      'run-1/manifest.json.enc',
      'run-1/roles.sql.enc',
      'run-1/schema.sql.enc',
    ]);
    const list = await h.backend.asReader().getObject('run-1/files.txt');
    expect(parseFilesList(list ?? new Uint8Array()).sort()).toEqual(
      [...stored.blobs.keys()].sort(),
    );

    h.downloads.length = 0;
    h.advance(DAY);
    const second = await runBackup(h.deps());
    expect(h.downloads).toEqual([]);
    expect(second.downloadedObjectCount).toBe(0);
    expect(second.bucketObjectCount).toBe(3);
    expect(second.requiredObjectCount).toBe(2);
    const manifest = await manifestOf(h, 'run-2');
    expect(manifest.counts).toMatchObject({
      storedFilesReused: 3,
      storedFilesWritten: 0,
      downloadedBytes: 0,
    });
    expect(
      manifest.artifacts.find((a) => a.name === bucketArtifactName('mobility-ids', ID_KEY)),
    ).toEqual({
      name: bucketArtifactName('mobility-ids', ID_KEY),
      sha256: sha256Hex(ID_PHOTO),
      bytes: ID_PHOTO.byteLength,
      stored: `files/${sha256Hex(ID_PHOTO)}`,
    });
  });

  it('downloads a file again when it changes, and keeps the coverage check', async () => {
    const h = harness();
    await runBackup(h.deps());
    h.downloads.length = 0;
    const newPhoto = encode('replaced-licence-photo');
    h.buckets.get('mobility-ids')?.set(ID_KEY, newPhoto);
    h.buckets.get('blog-images')?.delete(COVER_KEY);
    await expect(runBackup(h.deps())).rejects.toMatchObject({
      problems: [expect.stringMatching(/:required_by:public\.posts\.cover_path$/)],
    });
    expect(h.downloads).toEqual([`mobility-ids/${ID_KEY}`]);
  });

  it('still checks a referenced document against its row: a stored blob of other content is not reused', async () => {
    const h = harness();
    await runBackup(h.deps());
    const other = encode('crm-documenX');
    await expect(runBackup(h.deps(dataSql(sha256Hex(other))))).rejects.toBeInstanceOf(
      BackupIncompleteError,
    );
  });

  it('writes a blob again, from the archive, once its newest copy is 20 days old', async () => {
    const h = harness();
    await runBackup(h.deps());
    h.advance(21 * DAY);
    h.downloads.length = 0;
    const summary = await runBackup(h.deps());
    expect(summary.refreshedFileCount).toBe(3);
    expect(h.downloads).toEqual([]);
    h.advance(DAY);
    expect((await runBackup(h.deps())).refreshedFileCount).toBe(0);
  });

  it('restores a run whose files are in the store, each back in its bucket', async () => {
    const h = harness();
    await runBackup(h.deps());
    h.advance(DAY);
    await runBackup(h.deps());
    const documents: string[] = [];
    const others: string[] = [];
    const target: RestoreTarget = {
      preflight: async () => undefined,
      applyDatabase: async () => undefined,
      applyObjects: async (objects) => {
        for (const [name, bytes] of objects) documents.push(`${name}=${decode(bytes)}`);
      },
      applyBucketObjects: async (objects) => {
        for (const o of objects) others.push(`${o.bucket}/${o.key}=${decode(o.bytes)}`);
      },
      countRows: async (tables) =>
        Object.fromEntries(tables.map((t) => [t, t === 'app.files' ? 1 : 1])),
    };
    const report = await runRestore({
      runId: 'run-2',
      reader: h.backend.asReader(),
      decryptor: h.decryptor,
      target,
    });
    expect(report.verified).toBe(true);
    expect(documents).toEqual(['objects/w1/candidate/w1/token=crm-document']);
    expect(others.sort()).toEqual([
      `blog-images/${COVER_KEY}=blog-cover`,
      `mobility-ids/${ID_KEY}=canadawide-licence-photo`,
    ]);
  });
});

describe('retention and the file store', () => {
  it('keeps every blob a retained run lists and deletes the others past the grace period', async () => {
    const h = harness();
    await runBackup(h.deps());
    // An orphan blob and its marker, as a failed attempt could leave behind.
    const orphan = encode('orphan');
    const sha = sha256Hex(orphan);
    const writer = h.backend.asWriter();
    await writer.putObject(blobKey(sha), orphan);
    await writer.putObject(
      markerKey(createHash('md5').update(orphan).digest('hex'), orphan.byteLength, sha),
      new Uint8Array(),
    );
    h.advance(3 * DAY);

    const report = await runRetention({
      admin: h.backend.asRetentionAdmin(),
      dryRun: false,
      now: h.now,
    });
    expect(report.fileStoreSkipped).toBeUndefined();
    expect(report.deleted.sort()).toEqual(
      [
        blobKey(sha),
        markerKey(createHash('md5').update(orphan).digest('hex'), orphan.byteLength, sha),
      ].sort(),
    );
    const left = parseFileStoreListing(await h.backend.asReader().listObjects(FILE_STORE_PREFIX));
    expect(left.blobs.size).toBe(3);
  });

  it('leaves the store alone while an attempt may still be uploading', async () => {
    const h = harness();
    await runBackup(h.deps());
    await h.backend.asWriter().putObject(blobKey(sha256Hex(encode('x'))), encode('x'));
    await h.backend.asWriter().putObject('run-9/data.sql.enc', encode('partial'));
    const report = await runRetention({
      admin: h.backend.asRetentionAdmin(),
      dryRun: true,
      now: h.now,
    });
    expect(report.fileStoreSkipped).toBe('run_in_progress');
    expect(report.candidateDeletions.some((key) => key.startsWith(FILE_STORE_PREFIX))).toBe(false);
  });

  it('never takes the store for a run of its own', async () => {
    const h = harness();
    await runBackup(h.deps());
    h.advance(30 * DAY);
    const report = await runRetention({
      admin: h.backend.asRetentionAdmin(),
      dryRun: true,
      now: h.now,
    });
    expect(report.abandonedRunIds).not.toContain('files');
  });
});

describe('the files list', () => {
  it('round-trips and refuses anything but hashes', () => {
    const sha = sha256Hex(encode('a'));
    expect(parseFilesList(formatFilesList([sha, sha]))).toEqual([sha]);
    expect(() => parseFilesList(encode('not-a-hash\n'))).toThrow('files_list_malformed');
  });
});

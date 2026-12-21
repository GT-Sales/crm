import { sha256Hex } from '@gt-sales/adapters';
import { describe, expect, it } from 'vitest';

import { InMemoryArchiveBackend } from '../src/archive/archive-store.js';
import {
  generateTestRecipientKeyPair,
  TestEnvelopeDecryptor,
  TestEnvelopeEncryptor,
} from '../src/archive/encryptor.js';
import { HEARTBEAT_KEY } from '../src/archive/heartbeat.js';
import { backupManifestSchema, verifyManifestArtifacts } from '../src/archive/manifest.js';
import {
  bucketArtifactName,
  bucketObjectLabel,
  FakeStorageBucketSource,
  parseBucketList,
  parseObjectList,
  requiredObjectsFromDump,
} from '../src/backup/buckets.js';
import { BackupCoverageError, runBackup, type BackupRunDependencies } from '../src/backup/run.js';
import { FakeSourceCompletenessGuard, FakeStorageSourceReader } from '../src/backup/sources.js';

const RUN_ID = 'run-2026-12-20T06-17-00-000Z-test';
const encode = (text: string) => new TextEncoder().encode(text);
const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

const DOCUMENT = encode('crm-document');
const ID_PHOTO = encode('canadawide-licence-photo');
const PASSPORT = encode('old-gcs-order-passport');
const COVER = encode('blog-cover');
const STRAY = encode('file-no-row-points-at');

const ID_KEY = 'lead-1/file-1.jpg';
const PASSPORT_KEY = 'orders/order-1/passport.jpg';
const COVER_KEY = 'covers/post-1/cover.jpg';
const DOCUMENT_KEY = 'workspaces/w1/candidate/w1/token';

function dataSql(rows: { idPath?: string | null; passportPath?: string | null } = {}): string {
  const idPath = rows.idPath === undefined ? ID_KEY : rows.idPath;
  const passportPath = rows.passportPath === undefined ? PASSPORT_KEY : rows.passportPath;
  return [
    'COPY "app"."files" ("id", "workspace_id", "bucket", "object_key", "size_bytes", "checksum_sha256", "status") FROM stdin;',
    [
      'f1',
      'w1',
      'documents',
      'candidate/w1/token',
      String(DOCUMENT.byteLength),
      sha256Hex(DOCUMENT),
      'available',
    ].join('\t'),
    '\\.',
    'COPY "app"."file_revisions" ("id", "workspace_id", "file_id", "object_key", "size_bytes", "checksum_sha256") FROM stdin;',
    '\\.',
    'COPY "public"."mobility_id_uploads" ("id", "lead_id", "id_file_path") FROM stdin;',
    `u1\tlead-1\t${idPath ?? '\\N'}`,
    '\\.',
    'COPY "public"."orders" ("id", "passport_path", "permit_path", "billing_contract_path", "sim_photo_path") FROM stdin;',
    `o1\t${passportPath ?? '\\N'}\t\\N\t\\N\t\\N`,
    '\\.',
    'COPY "public"."posts" ("id", "cover_path") FROM stdin;',
    `p1\t${COVER_KEY}`,
    '\\.',
    '',
  ].join('\n');
}

function buckets(): Map<string, Map<string, Uint8Array>> {
  return new Map([
    [
      'documents',
      new Map([
        [DOCUMENT_KEY, DOCUMENT],
        [PASSPORT_KEY, PASSPORT],
      ]),
    ],
    ['mobility-ids', new Map([[ID_KEY, ID_PHOTO]])],
    [
      'blog-images',
      new Map([
        [COVER_KEY, COVER],
        ['covers/stray.jpg', STRAY],
      ]),
    ],
  ]);
}

function setup(
  options: {
    sql?: string;
    storage?: Map<string, Map<string, Uint8Array>>;
    listBuckets?: boolean;
    requiredBuckets?: string[];
  } = {},
) {
  const backend = new InMemoryArchiveBackend();
  const { publicKeyBase64, privateKeyBase64 } = generateTestRecipientKeyPair();
  const storage = options.storage ?? buckets();
  const source = new FakeStorageBucketSource(storage, {
    ...(options.listBuckets === undefined ? {} : { listBuckets: options.listBuckets }),
  });
  const deps: BackupRunDependencies = {
    deployment: 'gt-sales',
    runId: RUN_ID,
    now: () => new Date('2026-12-20T06:17:00.000Z'),
    encryptor: new TestEnvelopeEncryptor(publicKeyBase64),
    archiveWriter: backend.asWriter(),
    database: {
      exportAll: async () => ({
        roles: encode('roles'),
        schema: encode('schema'),
        data: encode(options.sql ?? dataSql()),
      }),
    },
    storageSource: new FakeStorageSourceReader(new Map([[`documents/${DOCUMENT_KEY}`, DOCUMENT]])),
    guard: new FakeSourceCompletenessGuard([]),
    sourceIds: { supabaseProjectRef: 'proj' },
    toolVersions: {},
    bucketSweep: {
      source,
      documentsBucket: 'documents',
      requiredBuckets: options.requiredBuckets ?? ['documents', 'mobility-ids', 'blog-images'],
    },
  };
  return { backend, deps, storage, decryptor: new TestEnvelopeDecryptor(privateKeyBase64) };
}

async function manifestOf(backend: InMemoryArchiveBackend, decryptor: TestEnvelopeDecryptor) {
  const ciphertext = await backend.asReader().getObject(`${RUN_ID}/manifest.json.enc`);
  if (!ciphertext) throw new Error('manifest missing');
  return backupManifestSchema.parse(JSON.parse(decode(await decryptor.decrypt(ciphertext))));
}

describe('the bucket sweep (GCS-138)', () => {
  it('archives every object of every bucket once, under opaque names, and maps each back', async () => {
    const { backend, deps, decryptor } = setup();
    const summary = await runBackup(deps);

    expect(summary.bucketCount).toBe(3);
    expect(summary.bucketObjectCount).toBe(5);
    expect(summary.requiredObjectCount).toBe(3);

    const keys = (await backend.asReader().listObjects(`${RUN_ID}/`)).map((o) => o.key);
    // The referenced document is archived once, as before; never a second copy.
    expect(keys).toContain(`${RUN_ID}/objects/w1/candidate/w1/token.enc`);
    expect(keys.filter((key) => key.includes('candidate'))).toHaveLength(1);
    for (const [bucket, key] of [
      ['documents', PASSPORT_KEY],
      ['mobility-ids', ID_KEY],
      ['blog-images', COVER_KEY],
      ['blog-images', 'covers/stray.jpg'],
    ] as const) {
      expect(keys).toContain(`${RUN_ID}/${bucketArtifactName(bucket, key)}.enc`);
    }
    // No archive name carries an object key from a legacy bucket.
    for (const key of keys) {
      expect(key).not.toContain('lead-1');
      expect(key).not.toContain('order-1');
      expect(key).not.toContain('passport');
    }

    const manifest = await manifestOf(backend, decryptor);
    expect(manifest.buckets).toEqual([
      { name: 'blog-images', objects: 2, bytes: COVER.byteLength + STRAY.byteLength },
      { name: 'documents', objects: 2, bytes: DOCUMENT.byteLength + PASSPORT.byteLength },
      { name: 'mobility-ids', objects: 1, bytes: ID_PHOTO.byteLength },
    ]);
    expect(manifest.counts).toMatchObject({
      buckets: 3,
      bucketObjects: 5,
      requiredObjects: 3,
      vanishedBucketObjects: 0,
    });
    const idRecord = manifest.bucketObjects?.find((o) => o.key === ID_KEY);
    expect(idRecord).toEqual({
      bucket: 'mobility-ids',
      key: ID_KEY,
      artifact: bucketArtifactName('mobility-ids', ID_KEY),
      bytes: ID_PHOTO.byteLength,
      sha256: sha256Hex(ID_PHOTO),
    });
    expect(manifest.bucketObjects?.find((o) => o.key === DOCUMENT_KEY)?.artifact).toBe(
      'objects/w1/candidate/w1/token',
    );

    // Every artifact decrypts and matches the manifest.
    const decrypted = new Map<string, Uint8Array>();
    for (const artifact of manifest.artifacts) {
      const ciphertext = await backend.asReader().getObject(`${RUN_ID}/${artifact.name}.enc`);
      if (ciphertext) decrypted.set(artifact.name, await decryptor.decrypt(ciphertext));
    }
    expect(verifyManifestArtifacts(manifest, decrypted)).toEqual({ ok: true });
    expect(decrypted.get(bucketArtifactName('mobility-ids', ID_KEY))).toEqual(ID_PHOTO);
  });

  it('fails the coverage check when a file a row points at has been removed', async () => {
    const storage = buckets();
    storage.get('mobility-ids')?.delete(ID_KEY);
    const { backend, deps } = setup({ storage });

    const failure = runBackup(deps);
    await expect(failure).rejects.toBeInstanceOf(BackupCoverageError);
    await expect(failure).rejects.toMatchObject({
      problems: [
        `${bucketObjectLabel('mobility-ids', ID_KEY)}:required_by:public.mobility_id_uploads.id_file_path`,
      ],
    });
    // Nothing published: the monitor sees the previous heartbeat age.
    expect(await backend.asReader().getObject(HEARTBEAT_KEY)).toBeUndefined();
    // The failure never names the key itself.
    const error: unknown = await failure.catch((e: unknown) => e);
    expect(error instanceof BackupCoverageError && JSON.stringify(error.problems)).not.toContain(
      'lead-1',
    );
    expect(error).toBeInstanceOf(BackupCoverageError);
  });

  it('fails when a required bucket is gone', async () => {
    const storage = buckets();
    storage.delete('blog-images');
    const { deps } = setup({ storage, sql: dataSql() });
    await expect(runBackup(deps)).rejects.toMatchObject({
      problems: expect.arrayContaining(['blog-images:bucket_missing']),
    });
  });

  it('fails when an object differs from its listing', async () => {
    const { deps, storage } = setup();
    const source = deps.bucketSweep?.source;
    if (!source) throw new Error('no sweep');
    deps.bucketSweep = {
      ...deps.bucketSweep!,
      source: {
        listBuckets: () => source.listBuckets(),
        listObjects: async (bucket) =>
          (await source.listObjects(bucket))?.map((o) =>
            o.key === COVER_KEY ? { ...o, sizeBytes: o.sizeBytes + 1 } : o,
          ),
        getObject: (bucket, key) => source.getObject(bucket, key),
      },
    };
    expect(storage.size).toBe(3);
    await expect(runBackup(deps)).rejects.toMatchObject({
      problems: [
        `${bucketObjectLabel('blog-images', COVER_KEY)}:changed_while_copied`,
        `${bucketObjectLabel('blog-images', COVER_KEY)}:required_by:public.posts.cover_path`,
      ],
    });
  });

  it('counts an object deleted between listing and reading, unless a row needs it', async () => {
    const { backend, deps, decryptor } = setup();
    const source = deps.bucketSweep!.source;
    deps.bucketSweep = {
      ...deps.bucketSweep!,
      source: {
        listBuckets: () => source.listBuckets(),
        listObjects: (bucket) => source.listObjects(bucket),
        getObject: async (bucket, key) =>
          key === 'covers/stray.jpg' ? undefined : source.getObject(bucket, key),
      },
    };
    const summary = await runBackup(deps);
    expect(summary.bucketObjectCount).toBe(4);
    expect((await manifestOf(backend, decryptor)).counts['vanishedBucketObjects']).toBe(1);
  });

  it('falls back to the required buckets when the provider will not list buckets', async () => {
    const { backend, deps, decryptor } = setup({ listBuckets: false });
    await runBackup(deps);
    const manifest = await manifestOf(backend, decryptor);
    expect(manifest.buckets?.map((b) => b.name)).toEqual([
      'blog-images',
      'documents',
      'mobility-ids',
    ]);
    expect(manifest.exclusions).toContain('storage_bucket_listing_unavailable');
  });

  it('copies a bucket nobody listed as required, so a new upload folder is never left out', async () => {
    const storage = buckets();
    storage.set('careers-extra', new Map([['cv/1.pdf', encode('cv')]]));
    const { backend, deps, decryptor } = setup({ storage });
    await runBackup(deps);
    const manifest = await manifestOf(backend, decryptor);
    expect(manifest.buckets?.map((b) => b.name)).toContain('careers-extra');
  });
});

describe('requiredObjectsFromDump', () => {
  it('reads the legacy columns, skips empty values and absent tables, and reduces Storage URLs', () => {
    const sql = dataSql({
      idPath: 'https://proj.supabase.co/storage/v1/object/public/mobility-ids/lead-2/x.jpg',
      passportPath: null,
    });
    expect(requiredObjectsFromDump(sql)).toEqual([
      {
        bucket: 'mobility-ids',
        key: 'lead-2/x.jpg',
        source: 'public.mobility_id_uploads.id_file_path',
      },
      { bucket: 'blog-images', key: COVER_KEY, source: 'public.posts.cover_path' },
    ]);
  });
});

describe('S3 listing parsers', () => {
  it('reads bucket names and object entries, unescaping XML', () => {
    expect(
      parseBucketList(
        '<ListAllMyBucketsResult><Buckets><Bucket><Name>documents</Name></Bucket><Bucket><Name>blog-images</Name></Bucket></Buckets></ListAllMyBucketsResult>',
      ),
    ).toEqual(['documents', 'blog-images']);
    expect(
      parseObjectList(
        '<ListBucketResult><Contents><Key>a &amp; b.jpg</Key><Size>12</Size><ETag>&quot;0123456789abcdef0123456789abcdef&quot;</ETag></Contents></ListBucketResult>',
      ),
    ).toEqual([{ key: 'a & b.jpg', sizeBytes: 12, etag: '0123456789abcdef0123456789abcdef' }]);
  });

  it('refuses an entry it cannot read rather than skipping it', () => {
    expect(() => parseObjectList('<Contents><Key>x</Key></Contents>')).toThrow(
      'storage_list_entry_malformed',
    );
  });
});

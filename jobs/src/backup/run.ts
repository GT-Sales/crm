import { documentObjectKey, sha256Hex } from '@gt-sales/adapters';
import { createHash, randomUUID } from 'node:crypto';

import type { ArchiveReader, ArchiveWriter } from '../archive/archive-store.js';
import type { Encryptor } from '../archive/encryptor.js';
import { publishHeartbeat, type Heartbeat } from '../archive/heartbeat.js';
import {
  buildManifest,
  manifestArtifact,
  type BackupManifest,
  type ManifestArtifact,
} from '../archive/manifest.js';
import { countCopyRows } from './copy-rows.js';
import {
  bucketArtifactName,
  bucketObjectLabel,
  requiredObjectsFromDump,
  type RequiredReference,
  type BucketObjectMeta,
  type StorageBucketSource,
} from './buckets.js';
import {
  FILE_STORE_PREFIX,
  FILES_LIST_NAME,
  blobKey,
  formatFilesList,
  markerKey,
  md5SizeId,
  parseFileStoreListing,
  storedName,
  type FileStoreIndex,
} from './file-store.js';
import type { DatabaseExporter } from './pg-dump.js';
import {
  referencedObjectsFromDump,
  type ReferencedObject,
  type SourceCompletenessGuard,
  type StorageSourceReader,
} from './sources.js';

/**
 * The nightly backup of one deployment: prove the dump role can read every
 * table, dump the database as `backup_reader`, copy every document the dumped
 * rows reference from the deployment's Storage bucket (checksum and size
 * verified; a document gone from storage is a warning, not a failure, #86), encrypt each artifact and then the manifest, upload them under
 * `<runId>/` in the deployment's own archive bucket, verify the upload by
 * listing it, and only then publish the heartbeat the monitor watches. Any
 * failure stops the run before the heartbeat, so a broken backup is silence
 * the monitor alerts on, never a false success (docs/RUNBOOKS/backup.md).
 */

export class BackupSourceUnreadableError extends Error {
  constructor(readonly tables: readonly string[]) {
    super(`backup_source_unreadable:${tables.length}_tables`);
    this.name = 'BackupSourceUnreadableError';
  }
}

export class BackupIncompleteError extends Error {
  constructor(readonly missingOrMismatchedObjects: readonly string[]) {
    super(`backup_incomplete:${missingOrMismatchedObjects.length}_objects`);
    this.name = 'BackupIncompleteError';
  }
}

/**
 * The bucket sweep (GCS-138) could not prove every file is in the archive: a
 * required bucket is gone, a listed object arrived different from its
 * listing, or a file a dumped legacy row points at is not in Storage. Labels
 * are `<bucket>/<opaque id>` or a bucket name with a reason, never an object
 * key.
 */
export class BackupCoverageError extends Error {
  constructor(readonly problems: readonly string[]) {
    super(`backup_coverage_failed:${problems.length}_problems`);
    this.name = 'BackupCoverageError';
  }
}

export class BackupUploadVerificationError extends Error {
  constructor(readonly missingKeys: readonly string[]) {
    super(`backup_upload_incomplete:${missingKeys.length}_keys`);
    this.name = 'BackupUploadVerificationError';
  }
}

/**
 * The runner holds the whole snapshot, plus each artifact's ciphertext, in
 * memory. Above this size it stops with a clear error before copying any
 * document instead of running out of memory part-way. A streaming runner
 * replaces this guard when the data nears it.
 */
export const DEFAULT_MAX_SNAPSHOT_BYTES = 2 * 1024 ** 3;

/**
 * How many missing documents the run's log line, summary and owner alert name;
 * the count is always whole, and the encrypted manifest lists every one.
 */
export const MAX_LISTED_MISSING_OBJECTS = 20;

export class BackupTooLargeError extends Error {
  constructor(
    readonly snapshotBytes: number,
    readonly maxSnapshotBytes: number,
  ) {
    super(
      `backup_snapshot_too_large_for_runner:${Math.ceil(snapshotBytes / 1024 ** 2)}MiB>${Math.floor(maxSnapshotBytes / 1024 ** 2)}MiB`,
    );
    this.name = 'BackupTooLargeError';
  }
}

/** Always recorded: what a restore from this archive does not bring back. */
const BASE_EXCLUSIONS = [
  'storage_objects_metadata',
  'supabase_project_settings',
  'jwt_and_api_keys',
  'database_and_role_passwords',
  'smtp_oauth_secrets',
  'provider_account_mfa',
] as const;

export interface BackupRunDependencies {
  /** Whose database this is; recorded in the manifest and the heartbeat. */
  deployment: string;
  runId: string;
  now?: () => Date;
  encryptor: Encryptor;
  archiveWriter: ArchiveWriter;
  database: DatabaseExporter;
  storageSource: StorageSourceReader;
  guard: SourceCompletenessGuard;
  sourceIds: Record<string, string>;
  toolVersions: Record<string, string>;
  /** Operator-chosen omissions (for example `auth_data_skipped_by_operator`). */
  exclusions?: string[];
  /** Largest snapshot this runner may hold in memory; default 2 GiB. */
  maxSnapshotBytes?: number;
  /**
   * Copy every object of every Storage bucket, not only the referenced
   * documents (GCS-138). Absent: only the referenced documents, as before.
   */
  bucketSweep?: BucketSweepOptions;
  /**
   * Keep each file once in the archive's shared file store and download only
   * what is new or changed (file-store.ts). Needs `bucketSweep`, whose
   * listing says what is unchanged. Absent: every file is downloaded and
   * written under the run, as before.
   */
  fileStore?: FileStoreOptions;
}

/** Twenty days: well inside the archive's 30-day Object Lock. */
export const DEFAULT_FILE_REFRESH_AFTER_MS = 20 * 24 * 60 * 60_000;

export interface FileStoreOptions {
  /**
   * Reads a blob back so it can be written again before its Object Lock
   * lapses: every file a run needs then has a locked copy under 30 days
   * old, as when each run wrote its own. Absent: blobs are never refreshed.
   */
  archiveReader?: ArchiveReader;
  refreshAfterMs?: number;
}

export interface BucketSweepOptions {
  source: StorageBucketSource;
  /**
   * The bucket the referenced documents are read from. Its objects already
   * copied as `objects/<workspace>/<key>` are recorded, not copied twice.
   */
  documentsBucket: string;
  /** Buckets that must exist; one missing fails the run. */
  requiredBuckets: readonly string[];
  /** Legacy columns that point at Storage keys (default `LEGACY_FILE_REFERENCES`). */
  references?: readonly RequiredReference[];
}

/** One archived Storage object, as the encrypted manifest lists it. */
export interface BucketObjectRecord {
  bucket: string;
  key: string;
  /** The archive artifact holding it: `buckets/…`, or `objects/…` for a referenced document. */
  artifact: string;
  bytes: number;
  sha256: string;
}

export interface BackupRunSummary {
  runId: string;
  manifestKey: string;
  artifactCount: number;
  referencedObjectCount: number;
  /** Referenced by a tombstoned file whose object was deliberately deleted. */
  purgedObjectCount: number;
  /**
   * Documents the snapshot holds as available whose object storage no longer
   * had (#86): the run still succeeds, with this warning. The labels are
   * `<bucket>/<workspace id>/<object key>`, opaque server-generated ids with
   * no personal data, at most `MAX_LISTED_MISSING_OBJECTS` of them.
   */
  missingObjectCount: number;
  missingObjects: string[];
  /** Buckets swept (GCS-138); 0 when the sweep is off. */
  bucketCount: number;
  /** Objects found in those buckets, each archived once. */
  bucketObjectCount: number;
  /** Files dumped legacy rows point at, every one found and archived. */
  requiredObjectCount: number;
  /** With the file store: files actually downloaded from Storage, and their bytes. */
  downloadedObjectCount?: number;
  downloadedBytes?: number;
  /** With the file store: blobs written again before their lock lapsed. */
  refreshedFileCount?: number;
  rowCountTables: number;
  durationMs: number;
  heartbeatPublished: true;
}

function runPrefix(runId: string): string {
  return `${runId}/`;
}

/** Each attempt is its own restore point, including a retry on the same day. */
export function createBackupRunId(now: Date): string {
  return `run-${now.toISOString().replace(/[:.]/g, '-')}-${randomUUID()}`;
}

export async function runBackup(deps: BackupRunDependencies): Promise<BackupRunSummary> {
  const now = deps.now ?? (() => new Date());
  const startedAt = now();
  const prefix = runPrefix(deps.runId);

  // 1. Prove the dump role reads every table in full. Under
  // --enable-row-security a table it cannot read dumps silently empty, and
  // the dump's own row counts would agree; nothing is exported or uploaded.
  const unreadable = await deps.guard.unreadableTables();
  if (unreadable.length > 0) throw new BackupSourceUnreadableError(unreadable);

  // 2. Never write into any part of an earlier attempt, complete or not.
  if ((await deps.archiveWriter.listObjects(prefix)).length > 0) {
    throw new Error('backup_run_id_already_exists');
  }

  // 3–4. The export, and the row count of every table it holds.
  const db = await deps.database.exportAll();
  const dataSql = new TextDecoder().decode(db.data);
  const rowCounts = countCopyRows(dataSql);

  // 5. Every document object a dumped file row or retained revision points at,
  // read from the dump itself: the list and its deleted flags are the same
  // snapshot as the database in the archive (#86). A second read of the live
  // database would see a file deleted meanwhile as tombstoned and hide its
  // missing object as a purge.
  const referenced = referencedObjectsFromDump(dataSql);

  // 6. Stop before fetching anything if the snapshot cannot fit in memory.
  const maxSnapshotBytes = deps.maxSnapshotBytes ?? DEFAULT_MAX_SNAPSHOT_BYTES;
  const databaseBytes = [db.roles, db.schema, db.data, db.historySchema, db.historyData].reduce(
    (total, bytes) => total + (bytes?.byteLength ?? 0),
    0,
  );
  const declaredBytes =
    databaseBytes + referenced.reduce((total, object) => total + object.sizeBytes, 0);
  if (declaredBytes > maxSnapshotBytes) {
    throw new BackupTooLargeError(declaredBytes, maxSnapshotBytes);
  }

  // 7. Copy every referenced object, checked against its recorded checksum
  // and size; an object present but different fails the run. An object that
  // is missing while its dumped file row is tombstoned is a purge: some
  // deletes remove the object on purpose and keep the key on the row (a
  // replaced change-request upload, abandoned-lead erasure), so it is counted
  // as purged. An object missing while the snapshot holds its file as
  // available (deleted after the dump, or lost) does not stop the run (owner
  // decision, #86): the backup completes with a warning that names it in the
  // manifest, the log line, the heartbeat's count and the owner alert, so the
  // gap is known. The running total uses the bytes actually fetched, so a
  // stale recorded size cannot carry the runner past its memory limit.
  // With the file store, step 7 and 7b only download what is new or changed
  // (copyIntoFileStore).
  const copied = deps.fileStore
    ? await copyIntoFileStore(deps, deps.fileStore, dataSql, referenced, now)
    : await copyIntoRun(deps, dataSql, referenced, databaseBytes, maxSnapshotBytes);
  const { missing, purgedObjects, sweep } = copied;

  // 8. The artifact set: what this run writes under its own prefix.
  const artifacts = new Map<string, Uint8Array>([
    ['roles.sql', db.roles],
    ['schema.sql', db.schema],
    ['data.sql', db.data],
    ...(db.historySchema ? ([['history_schema.sql', db.historySchema]] as const) : []),
    ...(db.historyData ? ([['history_data.sql', db.historyData]] as const) : []),
    ...copied.runArtifacts,
  ]);
  const artifactCount = artifacts.size + copied.storedArtifacts.length;

  // 9. The manifest.
  const manifest: BackupManifest = buildManifest({
    deployment: deps.deployment,
    runId: deps.runId,
    capturedAt: startedAt,
    sourceIds: deps.sourceIds,
    toolVersions: deps.toolVersions,
    artifacts: [
      ...[...artifacts.entries()].map(([name, bytes]) => manifestArtifact(name, bytes)),
      ...copied.storedArtifacts,
    ],
    rowCounts,
    counts: {
      referencedObjects: referenced.length,
      purgedObjects,
      missingObjects: missing.length,
      ...(sweep
        ? {
            buckets: sweep.buckets.length,
            bucketObjects: sweep.records.length,
            requiredObjects: sweep.requiredCount,
            vanishedBucketObjects: sweep.vanished,
          }
        : {}),
      ...(copied.stats
        ? {
            downloadedObjects: copied.stats.downloadedObjects,
            downloadedBytes: copied.stats.downloadedBytes,
            storedFilesWritten: copied.stats.blobsWritten,
            storedFilesReused: copied.stats.reused,
            storedFilesRefreshed: copied.stats.refreshed,
          }
        : {}),
    },
    ...(missing.length > 0 ? { missingObjects: missing } : {}),
    ...(sweep ? { buckets: sweep.buckets, bucketObjects: sweep.records } : {}),
    exclusions: [
      ...BASE_EXCLUSIONS,
      ...(sweep?.bucketListing === false ? ['storage_bucket_listing_unavailable'] : []),
      ...(copied.stats && !deps.fileStore?.archiveReader ? ['stored_files_not_refreshed'] : []),
      ...(deps.exclusions ?? []),
    ],
  });

  // 10. Encrypt and upload every artifact, then the list of stored files the
  // run needs (plaintext hashes, for the retention job), then the manifest
  // last: a listing that shows the manifest shows a run whose payloads were
  // all written.
  const expectedKeys: string[] = [];
  for (const [name, bytes] of artifacts) {
    const key = `${prefix}${name}.enc`;
    await deps.archiveWriter.putObject(key, await deps.encryptor.encrypt(bytes));
    expectedKeys.push(key);
  }
  if (copied.stats) {
    const key = `${prefix}${FILES_LIST_NAME}`;
    await deps.archiveWriter.putObject(
      key,
      formatFilesList(copied.storedArtifacts.map((artifact) => artifact.sha256)),
    );
    expectedKeys.push(key);
  }
  const manifestKey = `${prefix}manifest.json.enc`;
  await deps.archiveWriter.putObject(
    manifestKey,
    await deps.encryptor.encrypt(new TextEncoder().encode(JSON.stringify(manifest))),
  );
  expectedKeys.push(manifestKey);

  // 11. Verify the upload: the run's own objects, and every stored file it names.
  const uploaded = new Set((await deps.archiveWriter.listObjects(prefix)).map((o) => o.key));
  const missingKeys = expectedKeys.filter((key) => !uploaded.has(key));
  if (copied.storedArtifacts.length > 0) {
    const stored = new Set(
      (await deps.archiveWriter.listObjects(FILE_STORE_PREFIX)).map((o) => o.key),
    );
    for (const sha of new Set(copied.storedArtifacts.map((artifact) => artifact.sha256))) {
      if (!stored.has(blobKey(sha))) missingKeys.push(blobKey(sha));
    }
  }
  if (missingKeys.length > 0) throw new BackupUploadVerificationError(missingKeys);

  // 12. The heartbeat, only after everything above succeeded.
  const completedAt = now();
  const heartbeat: Heartbeat = {
    schemaVersion: 1,
    deployment: deps.deployment,
    runId: deps.runId,
    completedAt: completedAt.toISOString(),
    verified: true,
    manifestKey,
    artifactCount,
    missingObjectCount: missing.length,
  };
  await publishHeartbeat(deps.archiveWriter, heartbeat);

  return {
    runId: deps.runId,
    manifestKey,
    artifactCount,
    referencedObjectCount: referenced.length,
    purgedObjectCount: purgedObjects,
    missingObjectCount: missing.length,
    missingObjects: missing.slice(0, MAX_LISTED_MISSING_OBJECTS),
    bucketCount: sweep?.buckets.length ?? 0,
    bucketObjectCount: sweep?.records.length ?? 0,
    requiredObjectCount: sweep?.requiredCount ?? 0,
    ...(copied.stats
      ? {
          downloadedObjectCount: copied.stats.downloadedObjects,
          downloadedBytes: copied.stats.downloadedBytes,
          refreshedFileCount: copied.stats.refreshed,
        }
      : {}),
    rowCountTables: Object.keys(rowCounts).length,
    durationMs: completedAt.getTime() - startedAt.getTime(),
    heartbeatPublished: true,
  };
}

interface SweepResult {
  records: BucketObjectRecord[];
  buckets: { name: string; objects: number; bytes: number }[];
  requiredCount: number;
  /** Listed, then gone before it could be read (deleted while the run copied). */
  vanished: number;
  /** False when the provider would not list buckets; the required list was used. */
  bucketListing: boolean;
}

interface CopyResult {
  /** Payloads written under the run's own prefix (no file store). */
  runArtifacts: Map<string, Uint8Array>;
  /** Manifest entries whose payload is a blob in the file store. */
  storedArtifacts: ManifestArtifact[];
  missing: string[];
  purgedObjects: number;
  sweep?: SweepResult;
  stats?: {
    downloadedObjects: number;
    downloadedBytes: number;
    blobsWritten: number;
    reused: number;
    refreshed: number;
  };
}

/** What became of one listed object: archived (as `artifact`), gone, or changed mid-copy. */
type Captured =
  | { kind: 'archived'; artifact: string; bytes: number; sha256: string }
  | { kind: 'vanished' }
  | { kind: 'changed' };

const PLAIN_MD5 = /^[0-9a-f]{32}$/;

function md5Hex(bytes: Uint8Array): string {
  return createHash('md5').update(bytes).digest('hex');
}

/** Steps 7 and 7b as before the file store: every file downloaded and held for this run. */
async function copyIntoRun(
  deps: BackupRunDependencies,
  dataSql: string,
  referenced: readonly ReferencedObject[],
  databaseBytes: number,
  maxSnapshotBytes: number,
): Promise<CopyResult> {
  const objectArtifacts = new Map<string, Uint8Array>();
  const problems: string[] = [];
  const missing: string[] = [];
  let purgedObjects = 0;
  let heldBytes = databaseBytes;
  const hold = (bytes: number) => {
    heldBytes += bytes;
    if (heldBytes > maxSnapshotBytes) throw new BackupTooLargeError(heldBytes, maxSnapshotBytes);
  };
  for (const object of referenced) {
    const bytes = await deps.storageSource.getObject(
      object.bucket,
      documentObjectKey(object.workspaceId, object.objectKey),
    );
    const label = `${object.bucket}/${object.objectKey}`;
    if (!bytes) {
      if (object.fileDeleted === true) purgedObjects += 1;
      else missing.push(`${object.bucket}/${object.workspaceId}/${object.objectKey}`);
      continue;
    }
    hold(bytes.byteLength);
    if (bytes.byteLength !== object.sizeBytes || sha256Hex(bytes) !== object.checksumSha256) {
      problems.push(label);
      continue;
    }
    objectArtifacts.set(`objects/${object.workspaceId}/${object.objectKey}`, bytes);
  }
  if (problems.length > 0) throw new BackupIncompleteError(problems);
  if (!deps.bucketSweep) {
    return { runArtifacts: objectArtifacts, storedArtifacts: [], missing, purgedObjects };
  }

  // 7b. Every object of every bucket (GCS-138), with the coverage check.
  const covered = new Map<string, { artifact: string; bytes: number; sha256: string }>();
  for (const [artifact, bytes] of objectArtifacts) {
    const match = /^objects\/([^/]+)\/(.+)$/.exec(artifact);
    if (match?.[1] && match[2]) {
      covered.set(documentObjectKey(match[1], match[2]), {
        artifact,
        bytes: bytes.byteLength,
        sha256: sha256Hex(bytes),
      });
    }
  }
  const bucketArtifacts = new Map<string, Uint8Array>();
  const source = deps.bucketSweep.source;
  const sweep = await sweepBuckets(deps.bucketSweep, dataSql, covered, async (bucket, object) => {
    const bytes = await source.getObject(bucket, object.key);
    if (!bytes) return { kind: 'vanished' };
    hold(bytes.byteLength);
    const md5 = object.etag && PLAIN_MD5.test(object.etag) ? object.etag : undefined;
    if (bytes.byteLength !== object.sizeBytes || (md5 !== undefined && md5Hex(bytes) !== md5)) {
      return { kind: 'changed' };
    }
    const artifact = bucketArtifactName(bucket, object.key);
    bucketArtifacts.set(artifact, bytes);
    return { kind: 'archived', artifact, bytes: bytes.byteLength, sha256: sha256Hex(bytes) };
  });
  return {
    runArtifacts: new Map([...objectArtifacts, ...bucketArtifacts]),
    storedArtifacts: [],
    missing,
    purgedObjects,
    sweep,
  };
}

/**
 * Steps 7 and 7b with the file store: the same checks, but a file whose
 * listing (MD5 and size) matches a blob already stored is not downloaded.
 * A referenced document must also match its dumped checksum: the marker
 * maps the listing to the blob's sha-256, which must be the row's. Anything
 * new, changed or not provably stored is downloaded, checked exactly as
 * before, and written once. Each file is encrypted and uploaded as soon as
 * it is read, so the runner no longer holds every file in memory.
 */
async function copyIntoFileStore(
  deps: BackupRunDependencies,
  options: FileStoreOptions,
  dataSql: string,
  referenced: readonly ReferencedObject[],
  now: () => Date,
): Promise<CopyResult> {
  const sweepOptions = deps.bucketSweep;
  if (!sweepOptions) throw new Error('file_store_requires_bucket_sweep');
  const source = sweepOptions.source;
  const index: FileStoreIndex = parseFileStoreListing(
    await deps.archiveWriter.listObjects(FILE_STORE_PREFIX),
  );
  const stats = {
    downloadedObjects: 0,
    downloadedBytes: 0,
    blobsWritten: 0,
    reused: 0,
    refreshed: 0,
  };
  const needed = new Set<string>();

  const knownSha = (object: BucketObjectMeta): string | undefined => {
    const id = object.etag ? md5SizeId(object.etag, object.sizeBytes) : undefined;
    const sha = id ? index.markers.get(id) : undefined;
    return sha && index.blobs.has(sha) ? sha : undefined;
  };
  const store = async (bytes: Uint8Array): Promise<string> => {
    const sha = sha256Hex(bytes);
    if (!index.blobs.has(sha)) {
      await deps.archiveWriter.putObject(blobKey(sha), await deps.encryptor.encrypt(bytes));
      index.blobs.set(sha, now());
      stats.blobsWritten += 1;
    }
    const md5 = md5Hex(bytes);
    const id = md5SizeId(md5, bytes.byteLength);
    if (id && index.markers.get(id) !== sha) {
      await deps.archiveWriter.putObject(markerKey(md5, bytes.byteLength, sha), new Uint8Array());
      index.markers.set(id, sha);
    }
    return sha;
  };
  const download = async (bucket: string, key: string): Promise<Uint8Array | undefined> => {
    const bytes = await source.getObject(bucket, key);
    if (bytes) {
      stats.downloadedObjects += 1;
      stats.downloadedBytes += bytes.byteLength;
    }
    return bytes;
  };

  // 7. Referenced documents, judged against the documents bucket's listing.
  const documents = await source.listObjects(sweepOptions.documentsBucket);
  if (!documents) throw new BackupCoverageError([`${sweepOptions.documentsBucket}:bucket_missing`]);
  const listedDocuments = new Map(documents.map((object) => [object.key, object]));
  const storedArtifacts: ManifestArtifact[] = [];
  const covered = new Map<string, { artifact: string; bytes: number; sha256: string }>();
  const problems: string[] = [];
  const missing: string[] = [];
  let purgedObjects = 0;
  for (const object of referenced) {
    const physical = documentObjectKey(object.workspaceId, object.objectKey);
    const listed = listedDocuments.get(physical);
    const gone = () => {
      if (object.fileDeleted === true) purgedObjects += 1;
      else missing.push(`${object.bucket}/${object.workspaceId}/${object.objectKey}`);
    };
    if (!listed) {
      gone();
      continue;
    }
    let sha = listed.sizeBytes === object.sizeBytes ? knownSha(listed) : undefined;
    if (sha !== undefined && sha === object.checksumSha256) {
      stats.reused += 1;
    } else {
      const bytes = await download(object.bucket, physical);
      if (!bytes) {
        gone();
        continue;
      }
      if (bytes.byteLength !== object.sizeBytes || sha256Hex(bytes) !== object.checksumSha256) {
        problems.push(`${object.bucket}/${object.objectKey}`);
        continue;
      }
      sha = await store(bytes);
    }
    const artifact = `objects/${object.workspaceId}/${object.objectKey}`;
    needed.add(sha);
    storedArtifacts.push({
      name: artifact,
      sha256: sha,
      bytes: object.sizeBytes,
      stored: storedName(sha),
    });
    covered.set(physical, { artifact, bytes: object.sizeBytes, sha256: sha });
  }
  if (problems.length > 0) throw new BackupIncompleteError(problems);

  // 7b. Every other object of every bucket.
  const sweep = await sweepBuckets(sweepOptions, dataSql, covered, async (bucket, object) => {
    let sha = knownSha(object);
    if (sha !== undefined) {
      stats.reused += 1;
    } else {
      const bytes = await download(bucket, object.key);
      if (!bytes) return { kind: 'vanished' };
      const md5 = object.etag && PLAIN_MD5.test(object.etag) ? object.etag : undefined;
      if (bytes.byteLength !== object.sizeBytes || (md5 !== undefined && md5Hex(bytes) !== md5)) {
        return { kind: 'changed' };
      }
      sha = await store(bytes);
    }
    const artifact = bucketArtifactName(bucket, object.key);
    needed.add(sha);
    storedArtifacts.push({
      name: artifact,
      sha256: sha,
      bytes: object.sizeBytes,
      stored: storedName(sha),
    });
    return { kind: 'archived', artifact, bytes: object.sizeBytes, sha256: sha };
  });

  // 7c. Keep a locked copy of every needed file younger than the lock: write
  // again any blob whose newest copy is older than the refresh age. It is
  // read back from the archive, never downloaded from Storage again.
  const reader = options.archiveReader;
  if (reader) {
    const refreshBefore =
      now().getTime() - (options.refreshAfterMs ?? DEFAULT_FILE_REFRESH_AFTER_MS);
    for (const sha of needed) {
      const uploadedAt = index.blobs.get(sha);
      if (uploadedAt !== undefined && uploadedAt.getTime() >= refreshBefore) continue;
      const ciphertext = await reader.getObject(blobKey(sha));
      if (!ciphertext) throw new BackupUploadVerificationError([blobKey(sha)]);
      await deps.archiveWriter.putObject(blobKey(sha), ciphertext);
      index.blobs.set(sha, now());
      stats.refreshed += 1;
    }
  }

  return { runArtifacts: new Map(), storedArtifacts, missing, purgedObjects, sweep, stats };
}

/**
 * Lists every bucket and archives every object in it through `capture`, then
 * proves coverage. A required bucket that is missing, an object whose bytes
 * differ from its listing (size, or MD5 when the ETag is one), or a file a
 * dumped legacy row points at that Storage does not hold, fails the run:
 * unlike a CRM document (#86), nothing else records these files, so a gap
 * here is silent loss. An object listed and then gone before its read was
 * deleted meanwhile and is only counted, unless a dumped row still needs it.
 * An object in `covered` (a referenced document already archived) is only
 * recorded.
 */
async function sweepBuckets(
  options: BucketSweepOptions,
  dataSql: string,
  covered: ReadonlyMap<string, { artifact: string; bytes: number; sha256: string }>,
  capture: (bucket: string, object: BucketObjectMeta) => Promise<Captured>,
): Promise<SweepResult> {
  const problems: string[] = [];
  const listed = await options.source.listBuckets();
  const names = [...new Set([...(listed ?? []), ...options.requiredBuckets])].sort();
  if (listed) {
    for (const name of options.requiredBuckets) {
      if (!listed.includes(name)) problems.push(`${name}:bucket_missing`);
    }
  }

  const records: BucketObjectRecord[] = [];
  const buckets: SweepResult['buckets'] = [];
  const present = new Set<string>();
  let vanished = 0;
  for (const bucket of names) {
    const objects = await options.source.listObjects(bucket);
    if (!objects) {
      if (!problems.includes(`${bucket}:bucket_missing`)) problems.push(`${bucket}:bucket_missing`);
      continue;
    }
    let bucketBytes = 0;
    for (const object of objects) {
      const already = bucket === options.documentsBucket ? covered.get(object.key) : undefined;
      const result: Captured = already
        ? { kind: 'archived', ...already }
        : await capture(bucket, object);
      if (result.kind === 'vanished') {
        vanished += 1;
        continue;
      }
      if (result.kind === 'changed') {
        problems.push(`${bucketObjectLabel(bucket, object.key)}:changed_while_copied`);
        continue;
      }
      present.add(`${bucket}\u0000${object.key}`);
      bucketBytes += result.bytes;
      records.push({
        bucket,
        key: object.key,
        artifact: result.artifact,
        bytes: result.bytes,
        sha256: result.sha256,
      });
    }
    buckets.push({ name: bucket, objects: objects.length, bytes: bucketBytes });
  }

  // The coverage check: every file a dumped legacy row points at is archived.
  const required = requiredObjectsFromDump(dataSql, options.references);
  for (const object of required) {
    if (!present.has(`${object.bucket}\u0000${object.key}`)) {
      problems.push(`${bucketObjectLabel(object.bucket, object.key)}:required_by:${object.source}`);
    }
  }

  if (problems.length > 0) throw new BackupCoverageError(problems);
  return {
    records,
    buckets,
    requiredCount: required.length,
    vanished,
    bucketListing: listed !== undefined,
  };
}

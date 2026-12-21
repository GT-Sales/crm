import { documentObjectKey, sha256Hex } from '@gt-sales/adapters';
import { createHash, randomUUID } from 'node:crypto';

import type { ArchiveWriter } from '../archive/archive-store.js';
import type { Encryptor } from '../archive/encryptor.js';
import { publishHeartbeat, type Heartbeat } from '../archive/heartbeat.js';
import { buildManifest, manifestArtifact, type BackupManifest } from '../archive/manifest.js';
import { countCopyRows } from './copy-rows.js';
import {
  bucketArtifactName,
  bucketObjectLabel,
  requiredObjectsFromDump,
  type RequiredReference,
  type StorageBucketSource,
} from './buckets.js';
import type { DatabaseExporter } from './pg-dump.js';
import {
  referencedObjectsFromDump,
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
  const objectArtifacts = new Map<string, Uint8Array>();
  const problems: string[] = [];
  const missing: string[] = [];
  let purgedObjects = 0;
  let heldBytes = databaseBytes;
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
    heldBytes += bytes.byteLength;
    if (heldBytes > maxSnapshotBytes) throw new BackupTooLargeError(heldBytes, maxSnapshotBytes);
    if (bytes.byteLength !== object.sizeBytes || sha256Hex(bytes) !== object.checksumSha256) {
      problems.push(label);
      continue;
    }
    objectArtifacts.set(`objects/${object.workspaceId}/${object.objectKey}`, bytes);
  }
  if (problems.length > 0) throw new BackupIncompleteError(problems);

  // 7b. Every object of every bucket (GCS-138), with the coverage check.
  const sweep = deps.bucketSweep
    ? await sweepBuckets(deps.bucketSweep, dataSql, objectArtifacts, (bytes) => {
        heldBytes += bytes;
        if (heldBytes > maxSnapshotBytes) {
          throw new BackupTooLargeError(heldBytes, maxSnapshotBytes);
        }
      })
    : undefined;

  // 8. The artifact set.
  const artifacts = new Map<string, Uint8Array>([
    ['roles.sql', db.roles],
    ['schema.sql', db.schema],
    ['data.sql', db.data],
    ...(db.historySchema ? ([['history_schema.sql', db.historySchema]] as const) : []),
    ...(db.historyData ? ([['history_data.sql', db.historyData]] as const) : []),
    ...objectArtifacts,
    ...(sweep?.artifacts ?? []),
  ]);

  // 9. The manifest.
  const manifest: BackupManifest = buildManifest({
    deployment: deps.deployment,
    runId: deps.runId,
    capturedAt: startedAt,
    sourceIds: deps.sourceIds,
    toolVersions: deps.toolVersions,
    artifacts: [...artifacts.entries()].map(([name, bytes]) => manifestArtifact(name, bytes)),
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
    },
    ...(missing.length > 0 ? { missingObjects: missing } : {}),
    ...(sweep ? { buckets: sweep.buckets, bucketObjects: sweep.records } : {}),
    exclusions: [
      ...BASE_EXCLUSIONS,
      ...(sweep?.bucketListing === false ? ['storage_bucket_listing_unavailable'] : []),
      ...(deps.exclusions ?? []),
    ],
  });

  // 10. Encrypt and upload every artifact, then the manifest last: a listing
  // that shows the manifest shows a run whose payloads were all written.
  const expectedKeys: string[] = [];
  for (const [name, bytes] of artifacts) {
    const key = `${prefix}${name}.enc`;
    await deps.archiveWriter.putObject(key, await deps.encryptor.encrypt(bytes));
    expectedKeys.push(key);
  }
  const manifestKey = `${prefix}manifest.json.enc`;
  await deps.archiveWriter.putObject(
    manifestKey,
    await deps.encryptor.encrypt(new TextEncoder().encode(JSON.stringify(manifest))),
  );
  expectedKeys.push(manifestKey);

  // 11. Verify the upload (the writer can list, never read or delete).
  const uploaded = new Set((await deps.archiveWriter.listObjects(prefix)).map((o) => o.key));
  const missingKeys = expectedKeys.filter((key) => !uploaded.has(key));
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
    artifactCount: artifacts.size,
    missingObjectCount: missing.length,
  };
  await publishHeartbeat(deps.archiveWriter, heartbeat);

  return {
    runId: deps.runId,
    manifestKey,
    artifactCount: artifacts.size,
    referencedObjectCount: referenced.length,
    purgedObjectCount: purgedObjects,
    missingObjectCount: missing.length,
    missingObjects: missing.slice(0, MAX_LISTED_MISSING_OBJECTS),
    bucketCount: sweep?.buckets.length ?? 0,
    bucketObjectCount: sweep?.records.length ?? 0,
    requiredObjectCount: sweep?.requiredCount ?? 0,
    rowCountTables: Object.keys(rowCounts).length,
    durationMs: completedAt.getTime() - startedAt.getTime(),
    heartbeatPublished: true,
  };
}

interface SweepResult {
  artifacts: Map<string, Uint8Array>;
  records: BucketObjectRecord[];
  buckets: { name: string; objects: number; bytes: number }[];
  requiredCount: number;
  /** Listed, then gone before it could be read (deleted while the run copied). */
  vanished: number;
  /** False when the provider would not list buckets; the required list was used. */
  bucketListing: boolean;
}

const PLAIN_MD5 = /^[0-9a-f]{32}$/;

/**
 * Lists every bucket and copies every object in it, then proves coverage. A
 * required bucket that is missing, an object whose bytes differ from its
 * listing (size, or MD5 when the ETag is one), or a file a dumped legacy row
 * points at that Storage does not hold, fails the run: unlike a CRM document
 * (#86), nothing else records these files, so a gap here is silent loss. An
 * object listed and then gone before its read was deleted meanwhile and is
 * only counted, unless a dumped row still needs it.
 */
async function sweepBuckets(
  options: BucketSweepOptions,
  dataSql: string,
  referencedArtifacts: ReadonlyMap<string, Uint8Array>,
  hold: (bytes: number) => void,
): Promise<SweepResult> {
  const problems: string[] = [];
  const listed = await options.source.listBuckets();
  const names = [...new Set([...(listed ?? []), ...options.requiredBuckets])].sort();
  if (listed) {
    for (const name of options.requiredBuckets) {
      if (!listed.includes(name)) problems.push(`${name}:bucket_missing`);
    }
  }

  // Referenced documents already copied, by their physical key in the documents bucket.
  const referencedByKey = new Map<string, string>();
  for (const artifact of referencedArtifacts.keys()) {
    const match = /^objects\/([^/]+)\/(.+)$/.exec(artifact);
    if (match?.[1] && match[2])
      referencedByKey.set(documentObjectKey(match[1], match[2]), artifact);
  }

  const artifacts = new Map<string, Uint8Array>();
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
      const covered =
        bucket === options.documentsBucket ? referencedByKey.get(object.key) : undefined;
      const coveredBytes = covered ? referencedArtifacts.get(covered) : undefined;
      if (covered && coveredBytes) {
        present.add(`${bucket}\u0000${object.key}`);
        bucketBytes += coveredBytes.byteLength;
        records.push({
          bucket,
          key: object.key,
          artifact: covered,
          bytes: coveredBytes.byteLength,
          sha256: sha256Hex(coveredBytes),
        });
        continue;
      }
      const bytes = await options.source.getObject(bucket, object.key);
      if (!bytes) {
        vanished += 1;
        continue;
      }
      hold(bytes.byteLength);
      const md5 = object.etag && PLAIN_MD5.test(object.etag) ? object.etag : undefined;
      if (
        bytes.byteLength !== object.sizeBytes ||
        (md5 !== undefined && createHash('md5').update(bytes).digest('hex') !== md5)
      ) {
        problems.push(`${bucketObjectLabel(bucket, object.key)}:changed_while_copied`);
        continue;
      }
      const artifact = bucketArtifactName(bucket, object.key);
      artifacts.set(artifact, bytes);
      present.add(`${bucket}\u0000${object.key}`);
      bucketBytes += bytes.byteLength;
      records.push({
        bucket,
        key: object.key,
        artifact,
        bytes: bytes.byteLength,
        sha256: sha256Hex(bytes),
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
    artifacts,
    records,
    buckets,
    requiredCount: required.length,
    vanished,
    bucketListing: listed !== undefined,
  };
}

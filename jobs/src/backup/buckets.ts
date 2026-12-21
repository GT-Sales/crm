import { signS3Request, type S3SigningConfig } from '@gt-sales/adapters';
import { createHash } from 'node:crypto';

import { readCopyTable } from './copy-rows.js';

/**
 * Every file in the project's Storage, not only the documents `app.files`
 * points at (GCS-138). The nightly run lists every bucket, copies every object
 * in it, and checks coverage: each required bucket must exist, each listed
 * object must arrive whole, and each file a dumped legacy row still points at
 * (a CanadaWide ID photo, an old Get Canada Sim order upload, a partner's
 * licence, a blog cover) must be among them. Those rows live in tables the CRM
 * does not own, so until they move into `app.files` this is the only copy of
 * their files.
 *
 * Object keys of the legacy buckets embed lead and order ids, so nothing here
 * ever logs or names a key outside the encrypted manifest: an archived object
 * is stored as `buckets/<bucket>/<sha-256 of bucket and key>` and every label
 * in an error or log line uses that id.
 */

export interface BucketObjectMeta {
  key: string;
  sizeBytes: number;
  /** The provider's ETag without quotes; a plain MD5 for a single-part upload. */
  etag?: string;
}

export interface StorageBucketSource {
  /**
   * Every bucket in the project; `undefined` when the provider does not
   * answer a bucket listing (the required list is then the whole list, and
   * the manifest says so).
   */
  listBuckets(): Promise<string[] | undefined>;
  /** Every object in the bucket; `undefined` when the bucket does not exist. */
  listObjects(bucket: string): Promise<BucketObjectMeta[] | undefined>;
  getObject(bucket: string, key: string): Promise<Uint8Array | undefined>;
}

/** The archive id of a bucket object: opaque, stable across runs, never the key. */
export function bucketObjectId(bucket: string, key: string): string {
  return createHash('sha256').update(`${bucket}\u0000${key}`, 'utf8').digest('hex').slice(0, 40);
}

export function bucketArtifactName(bucket: string, key: string): string {
  return `buckets/${bucket}/${bucketObjectId(bucket, key)}`;
}

/** A log-safe label: the bucket and the opaque id, never the key. */
export function bucketObjectLabel(bucket: string, key: string): string {
  return `${bucket}/${bucketObjectId(bucket, key)}`;
}

// --- Required files: what the dumped rows still point at ---------------------

/**
 * Columns of the legacy tables (Get Canada Sim's and CanadaWide's own, in the
 * `public` schema) that hold a Storage key, and the bucket it is in. A table
 * or column the dump does not hold is skipped, so another deployment without
 * these tables is unaffected. Values are bare object keys (checked on
 * 2026-12-20: every non-empty value matched an object exactly).
 */
export interface RequiredReference {
  table: string;
  column: string;
  bucket: string;
}

export const LEGACY_FILE_REFERENCES: readonly RequiredReference[] = [
  { table: 'public.mobility_id_uploads', column: 'id_file_path', bucket: 'mobility-ids' },
  { table: 'public.mobility_leads_status', column: 'id_file_path', bucket: 'mobility-ids' },
  { table: 'public.orders', column: 'passport_path', bucket: 'documents' },
  { table: 'public.orders', column: 'permit_path', bucket: 'documents' },
  { table: 'public.orders', column: 'billing_contract_path', bucket: 'documents' },
  { table: 'public.orders', column: 'sim_photo_path', bucket: 'documents' },
  { table: 'public.partners', column: 'license_path', bucket: 'documents' },
  { table: 'public.posts', column: 'cover_path', bucket: 'blog-images' },
];

export interface RequiredObject {
  bucket: string;
  key: string;
  /** `schema.table.column`, for the failure message (never the key). */
  source: string;
}

/**
 * Every Storage object a dumped legacy row points at. A full URL (an older
 * row may hold one) is reduced to its key when it is a Supabase Storage
 * object URL; anything else is not a Storage key and is left out.
 */
export function requiredObjectsFromDump(
  dataSql: string,
  references: readonly RequiredReference[] = LEGACY_FILE_REFERENCES,
): RequiredObject[] {
  const required = new Map<string, RequiredObject>();
  const tables = new Map<string, Record<string, string | null>[] | undefined>();
  for (const reference of references) {
    if (!tables.has(reference.table)) {
      tables.set(reference.table, readCopyTable(dataSql, reference.table));
    }
    const rows = tables.get(reference.table);
    if (!rows) continue;
    for (const row of rows) {
      const key = storageKey(row[reference.column], reference.bucket);
      if (!key) continue;
      const id = `${reference.bucket}\u0000${key}`;
      if (!required.has(id)) {
        required.set(id, {
          bucket: reference.bucket,
          key,
          source: `${reference.table}.${reference.column}`,
        });
      }
    }
  }
  return [...required.values()];
}

function storageKey(value: string | null | undefined, bucket: string): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  if (!/^https?:\/\//i.test(trimmed)) return trimmed.replace(/^\/+/, '');
  try {
    const path = decodeURIComponent(new URL(trimmed).pathname);
    const marker = `/storage/v1/object/public/${bucket}/`;
    const signed = `/storage/v1/object/sign/${bucket}/`;
    const at = path.indexOf(marker) >= 0 ? path.indexOf(marker) + marker.length : -1;
    const atSigned = path.indexOf(signed) >= 0 ? path.indexOf(signed) + signed.length : -1;
    const start = at >= 0 ? at : atSigned;
    return start >= 0 ? path.slice(start) : undefined;
  } catch {
    return undefined;
  }
}

// --- S3 implementation --------------------------------------------------------

function xmlUnescape(value: string): string {
  return value.replace(/&(amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);/g, (_match, entity: string) => {
    if (entity.startsWith('#x')) return String.fromCodePoint(parseInt(entity.slice(2), 16));
    if (entity.startsWith('#')) return String.fromCodePoint(parseInt(entity.slice(1), 10));
    const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
    return entities[entity] ?? '';
  });
}

function tagValue(xml: string, tag: string): string | undefined {
  const value = new RegExp(`<${tag}>([\\s\\S]*?)<\\/${tag}>`).exec(xml)?.[1];
  return value === undefined ? undefined : xmlUnescape(value);
}

export function parseBucketList(xml: string): string[] {
  const names: string[] = [];
  for (const match of xml.matchAll(/<Bucket>([\s\S]*?)<\/Bucket>/g)) {
    const name = tagValue(match[1] ?? '', 'Name');
    if (name) names.push(name);
  }
  return names;
}

export function parseObjectList(xml: string): BucketObjectMeta[] {
  const objects: BucketObjectMeta[] = [];
  for (const match of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
    const block = match[1] ?? '';
    const key = tagValue(block, 'Key');
    const size = tagValue(block, 'Size');
    const etag = tagValue(block, 'ETag')?.replace(/^"|"$/g, '');
    if (key === undefined || size === undefined || !/^\d+$/.test(size)) {
      throw new Error('storage_list_entry_malformed');
    }
    objects.push({ key, sizeBytes: Number(size), ...(etag ? { etag } : {}) });
  }
  return objects;
}

/**
 * Supabase Storage over its S3 protocol, with the backup's own S3 key (a
 * Supabase S3 key reads every bucket of its project; the job only lists and
 * gets). `config.bucket` is ignored: each call names its bucket.
 */
export class S3StorageBucketSource implements StorageBucketSource {
  constructor(
    private readonly config: S3SigningConfig,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly timeoutMs = 30_000,
  ) {}

  private async send(
    bucket: string,
    key: string,
    query: Record<string, string> = {},
  ): Promise<Response> {
    const { url, headers } = signS3Request(
      { ...this.config, bucket },
      { method: 'GET', key, headers: {}, query },
    );
    return this.fetchImpl(url, {
      method: 'GET',
      headers,
      redirect: 'error',
      signal: AbortSignal.timeout(this.timeoutMs),
    });
  }

  async listBuckets(): Promise<string[] | undefined> {
    const response = await this.send('', '');
    // Not supported by the provider (or not to this key): fall back to the
    // required list. Any other failure stops the run.
    if ([400, 403, 404, 405, 501].includes(response.status)) {
      await response.body?.cancel();
      return undefined;
    }
    if (!response.ok) throw new Error(`storage_bucket_list_failed:${response.status}`);
    return parseBucketList(await response.text());
  }

  async listObjects(bucket: string): Promise<BucketObjectMeta[] | undefined> {
    const objects: BucketObjectMeta[] = [];
    const seen = new Set<string>();
    let token: string | undefined;
    for (;;) {
      const response = await this.send(bucket, '', {
        'list-type': '2',
        'max-keys': '1000',
        ...(token ? { 'continuation-token': token } : {}),
      });
      if (response.status === 404) {
        await response.body?.cancel();
        return undefined;
      }
      if (!response.ok) throw new Error(`storage_object_list_failed:${bucket}:${response.status}`);
      const xml = await response.text();
      objects.push(...parseObjectList(xml));
      if (tagValue(xml, 'IsTruncated') !== 'true') return objects;
      token = tagValue(xml, 'NextContinuationToken');
      if (!token || seen.has(token)) throw new Error(`storage_list_invalid_continuation:${bucket}`);
      seen.add(token);
    }
  }

  async getObject(bucket: string, key: string): Promise<Uint8Array | undefined> {
    const response = await this.send(bucket, key);
    if (response.status === 404) {
      await response.body?.cancel();
      return undefined;
    }
    if (!response.ok) {
      throw new Error(
        `storage_source_get_failed:${bucketObjectLabel(bucket, key)}:${response.status}`,
      );
    }
    return new Uint8Array(await response.arrayBuffer());
  }
}

/** In-memory buckets for tests: `buckets` maps a bucket to its key → bytes. */
export class FakeStorageBucketSource implements StorageBucketSource {
  constructor(
    readonly buckets: Map<string, Map<string, Uint8Array>>,
    private readonly options: { listBuckets?: boolean } = {},
  ) {}

  async listBuckets(): Promise<string[] | undefined> {
    if (this.options.listBuckets === false) return undefined;
    return [...this.buckets.keys()];
  }

  async listObjects(bucket: string): Promise<BucketObjectMeta[] | undefined> {
    const objects = this.buckets.get(bucket);
    if (!objects) return undefined;
    return [...objects].map(([key, bytes]) => ({
      key,
      sizeBytes: bytes.byteLength,
      etag: createHash('md5').update(bytes).digest('hex'),
    }));
  }

  async getObject(bucket: string, key: string): Promise<Uint8Array | undefined> {
    return this.buckets.get(bucket)?.get(key);
  }
}

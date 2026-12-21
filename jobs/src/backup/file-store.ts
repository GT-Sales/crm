import type { ArchiveObjectMeta } from '../archive/archive-store.js';

/**
 * The archive's shared file store (GCS-138 follow-up, 2026-12-21). Every
 * stored document and Storage object is kept once, encrypted, at
 * `files/<sha-256 of its plaintext>.enc`, and each run's manifest points at
 * the blobs it needs. A night only downloads what is new or changed, because
 * Supabase counts every download against the free plan's 5 GB a month and
 * the full copy had grown past 400 MB a night.
 *
 * How a run knows a Storage object is already stored without reading it: the
 * object's listing gives its MD5 (the ETag of a single-part upload) and size,
 * and a zero-byte marker `files/md5/<md5>-<size>/<sha-256>` written when the
 * blob was stored maps that to the blob. Same MD5 and size, and the blob is
 * there: nothing is downloaded. Markers and blob names carry content hashes
 * only, never an object key.
 *
 * Each run also writes `<runId>/files.txt`, the plaintext list of the blobs
 * its manifest names, so the retention job (which never decrypts) can keep
 * every blob a retained run needs and delete the rest.
 */

export const FILE_STORE_PREFIX = 'files/';
export const FILES_LIST_NAME = 'files.txt';

const SHA256_HEX = /^[0-9a-f]{64}$/;
const MD5_HEX = /^[0-9a-f]{32}$/;
const BLOB_KEY = /^files\/([0-9a-f]{64})\.enc$/;
const MARKER_KEY = /^files\/md5\/([0-9a-f]{32}-\d+)\/([0-9a-f]{64})$/;

export function blobKey(sha256: string): string {
  if (!SHA256_HEX.test(sha256)) throw new Error('file_store_sha_invalid');
  return `${FILE_STORE_PREFIX}${sha256}.enc`;
}

/** The manifest's `stored` value for a blob: its key without `.enc`. */
export function storedName(sha256: string): string {
  if (!SHA256_HEX.test(sha256)) throw new Error('file_store_sha_invalid');
  return `${FILE_STORE_PREFIX}${sha256}`;
}

export function md5SizeId(md5: string, sizeBytes: number): string | undefined {
  return MD5_HEX.test(md5) ? `${md5}-${sizeBytes}` : undefined;
}

export function markerKey(md5: string, sizeBytes: number, sha256: string): string {
  const id = md5SizeId(md5, sizeBytes);
  if (!id || !SHA256_HEX.test(sha256)) throw new Error('file_store_marker_invalid');
  return `${FILE_STORE_PREFIX}md5/${id}/${sha256}`;
}

export interface FileStoreIndex {
  /** sha-256 → when its newest copy was uploaded (undefined when unknown). */
  blobs: Map<string, Date | undefined>;
  /** `<md5>-<size>` → sha-256. */
  markers: Map<string, string>;
}

export function parseFileStoreListing(objects: readonly ArchiveObjectMeta[]): FileStoreIndex {
  const blobs = new Map<string, Date | undefined>();
  const markers = new Map<string, string>();
  for (const object of objects) {
    const blob = BLOB_KEY.exec(object.key);
    if (blob?.[1]) {
      blobs.set(blob[1], object.lastModified);
      continue;
    }
    const marker = MARKER_KEY.exec(object.key);
    if (marker?.[1] && marker[2]) markers.set(marker[1], marker[2]);
  }
  return { blobs, markers };
}

/** What a key under `files/` is: a blob, a marker naming a blob, or neither. */
export function fileStoreKeySha(
  key: string,
): { kind: 'blob' | 'marker'; sha256: string } | undefined {
  const blob = BLOB_KEY.exec(key);
  if (blob?.[1]) return { kind: 'blob', sha256: blob[1] };
  const marker = MARKER_KEY.exec(key);
  if (marker?.[2]) return { kind: 'marker', sha256: marker[2] };
  return undefined;
}

export function formatFilesList(sha256s: Iterable<string>): Uint8Array {
  const sorted = [...new Set(sha256s)].sort();
  return new TextEncoder().encode(sorted.map((sha) => `${sha}\n`).join(''));
}

/** Refuses anything but lines of sha-256 hex, so a damaged list stops the cleanup. */
export function parseFilesList(bytes: Uint8Array): string[] {
  const lines = new TextDecoder()
    .decode(bytes)
    .split('\n')
    .filter((line) => line !== '');
  for (const line of lines) {
    if (!SHA256_HEX.test(line)) throw new Error('files_list_malformed');
  }
  return lines;
}

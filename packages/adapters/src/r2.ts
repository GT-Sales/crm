import { createHash } from 'node:crypto';

/**
 * Private-document storage behind the file-access interface: `createUpload`, `verifyUpload`, `issueDownload`,
 * `copyForExport`. Two implementations live in this package:
 *
 *  - `S3R2DocumentStore` (r2-s3.ts): the real Cloudflare R2 adapter. All
 *    credentials/config come from environment variables; nothing is hardcoded.
 *  - `InMemoryR2DocumentStore` (below): a deterministic fake with no network,
 *    used by every test and by non-production environments.
 *
 * The security-critical guarantee: the
 * uploader writes only to a *staging* object; `verifyUpload` first copies that
 * staging object to a private *candidate* object the uploader can no longer
 * reach, then verifies the candidate's bytes. The exact candidate object is
 * what the caller later attaches and serves, so bytes cannot be swapped between
 * the signature check and the file becoming available.
 */

/**
 * The only stored document media types: images and PDFs for a lead's
 * documents, plus Word files and audio for a job application's CV and voice
 * note (contracts `documentMediaTypesFor` says which record may keep which).
 */
export type DocumentMediaType =
  | 'application/pdf'
  | 'image/jpeg'
  | 'image/png'
  | 'image/webp'
  | 'application/msword'
  | 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  | 'audio/mpeg'
  | 'audio/mp4'
  | 'audio/wav'
  | 'audio/ogg';

/**
 * What an upload may be declared as: a document type, or one of the plain
 * text types an Ask AI attachment may be (which have no signature to detect).
 * A declaration only picks the upload's header; the bytes decide what is kept.
 */
export type UploadMediaType = DocumentMediaType | 'text/plain' | 'text/csv' | 'text/markdown';

/** Resolve the logical key stored in the database to its private R2 object. */
export function documentObjectKey(workspaceId: string, key: string): string {
  return `workspaces/${workspaceId}/${key}`;
}

/** MP4 brands an audio recording carries: iPhone voice memos (`M4A `), Android recorders. */
const MP4_AUDIO_BRANDS = new Set([
  'M4A ',
  'M4B ',
  'mp42',
  'mp41',
  'isom',
  'iso2',
  'iso5',
  'iso6',
  'dash',
  '3gp4',
  '3gp5',
]);

/**
 * Detects an allowed document type from a file's leading bytes. The declared
 * `Content-Type` is never trusted; only the magic bytes decide. Returns
 * `undefined` for anything else. A DOCX is a ZIP whose central directory lists
 * `word/document.xml`; any other ZIP (a spreadsheet, an archive) is refused. A
 * DOC is an OLE2 compound file with a `WordDocument` stream; an XLS or PPT is not.
 */
export function detectDocumentType(bytes: Uint8Array): DocumentMediaType | undefined {
  const image = detectImageOrPdf(bytes);
  if (image) return image;
  // OLE2 compound file (D0 CF 11 E0 A1 B1 1A E1): Excel and PowerPoint 97–2003
  // share the signature, so only a directory holding a WordDocument stream is a DOC.
  if (startsWith(bytes, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) {
    return compoundFileHasStream(bytes, 'WordDocument') ? 'application/msword' : undefined;
  }
  // ZIP "PK\x03\x04": a DOCX only when its central directory lists the Word
  // document part and the package's content types (an XLSX or a plain ZIP does not).
  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04])) {
    const names = zipEntryNames(bytes);
    return names?.has('word/document.xml') && names.has('[Content_Types].xml')
      ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      : undefined;
  }
  // WAV: "RIFF" <size> "WAVE"
  if (
    startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) &&
    matchesAt(bytes, 8, [0x57, 0x41, 0x56, 0x45])
  ) {
    return 'audio/wav';
  }
  // Ogg (Vorbis, Opus): "OggS"
  if (startsWith(bytes, [0x4f, 0x67, 0x67, 0x53])) return 'audio/ogg';
  // MP4 audio (M4A): <size> "ftyp" <major brand> <minor version> <compatible brands…>.
  // Phones and downloaders write other major brands (YouTube's audio is "dash"),
  // so a file counts when its major brand or any compatible brand is one we take.
  if (matchesAt(bytes, 4, [0x66, 0x74, 0x79, 0x70]) && bytes.length >= 12) {
    const brandAt = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4));
    if (MP4_AUDIO_BRANDS.has(brandAt(8))) return 'audio/mp4';
    const boxSize =
      ((bytes[0] ?? 0) << 24) | ((bytes[1] ?? 0) << 16) | ((bytes[2] ?? 0) << 8) | (bytes[3] ?? 0);
    const end = Math.min(bytes.length, boxSize > 0 && boxSize <= 256 ? boxSize : 0);
    for (let at = 16; at + 4 <= end; at += 4) {
      if (MP4_AUDIO_BRANDS.has(brandAt(at))) return 'audio/mp4';
    }
  }
  // MP3: an ID3v2 tag ("ID3"), or a bare MPEG layer III frame header.
  if (startsWith(bytes, [0x49, 0x44, 0x33])) return 'audio/mpeg';
  const [b0, b1] = [bytes[0], bytes[1]];
  if (b0 === 0xff && b1 !== undefined && (b1 & 0xe0) === 0xe0 && (b1 & 0x06) === 0x02) {
    return 'audio/mpeg';
  }
  return undefined;
}

const u16 = (bytes: Uint8Array, at: number): number | undefined =>
  at + 2 <= bytes.length ? (bytes[at] ?? 0) | ((bytes[at + 1] ?? 0) << 8) : undefined;
const u32 = (bytes: Uint8Array, at: number): number | undefined =>
  at + 4 <= bytes.length
    ? ((bytes[at] ?? 0) |
        ((bytes[at + 1] ?? 0) << 8) |
        ((bytes[at + 2] ?? 0) << 16) |
        ((bytes[at + 3] ?? 0) << 24)) >>>
      0
    : undefined;

/**
 * The entry names of a ZIP's central directory, or undefined when it cannot be
 * read (truncated, ZIP64, or damaged). Bounded by the entry count it declares.
 */
function zipEntryNames(bytes: Uint8Array): Set<string> | undefined {
  // The end-of-central-directory record sits in the last 22 + 65535 bytes.
  const floor = Math.max(0, bytes.length - 22 - 0xffff);
  let end = -1;
  for (let at = bytes.length - 22; at >= floor; at -= 1) {
    if (u32(bytes, at) === 0x06054b50) {
      end = at;
      break;
    }
  }
  if (end < 0) return undefined;
  const count = u16(bytes, end + 10);
  const offset = u32(bytes, end + 16);
  if (count === undefined || offset === undefined || count === 0xffff || offset === 0xffffffff) {
    return undefined;
  }
  const names = new Set<string>();
  let at = offset;
  for (let entry = 0; entry < count; entry += 1) {
    if (u32(bytes, at) !== 0x02014b50) return undefined;
    const nameLength = u16(bytes, at + 28);
    const extraLength = u16(bytes, at + 30);
    const commentLength = u16(bytes, at + 32);
    if (nameLength === undefined || extraLength === undefined || commentLength === undefined) {
      return undefined;
    }
    if (at + 46 + nameLength > bytes.length) return undefined;
    names.add(Buffer.from(bytes.subarray(at + 46, at + 46 + nameLength)).toString('latin1'));
    at += 46 + nameLength + extraLength + commentLength;
  }
  return names;
}

/**
 * Whether an OLE2 compound file's directory holds a stream of this name. Reads
 * the header's FAT sector list (and its DIFAT chain), then follows the
 * directory's sector chain; every walk is bounded by the file's size.
 */
function compoundFileHasStream(bytes: Uint8Array, name: string): boolean {
  const shift = u16(bytes, 0x1e);
  if (shift !== 9 && shift !== 12) return false;
  const size = 1 << shift;
  const sectors = Math.floor(bytes.length / size);
  const sectorAt = (sector: number) => (sector + 1) * size;
  const END = 0xfffffffe;
  // FAT sectors: 109 in the header, the rest along the DIFAT chain.
  const fatSectors: number[] = [];
  for (let n = 0; n < 109; n += 1) {
    const sector = u32(bytes, 0x4c + n * 4);
    if (sector === undefined || sector >= 0xfffffffa) break;
    fatSectors.push(sector);
  }
  let difat = u32(bytes, 0x44);
  for (let hops = 0; difat !== undefined && difat < 0xfffffffa && hops <= sectors; hops += 1) {
    const base = sectorAt(difat);
    for (let n = 0; n < size / 4 - 1; n += 1) {
      const sector = u32(bytes, base + n * 4);
      if (sector === undefined || sector >= 0xfffffffa) break;
      fatSectors.push(sector);
    }
    difat = u32(bytes, base + size - 4);
  }
  const next = (sector: number): number | undefined => {
    const perSector = size / 4;
    const fat = fatSectors[Math.floor(sector / perSector)];
    return fat === undefined ? undefined : u32(bytes, sectorAt(fat) + (sector % perSector) * 4);
  };
  const wanted = Buffer.from(name, 'utf16le');
  let sector = u32(bytes, 0x30);
  for (let hops = 0; sector !== undefined && sector !== END && hops <= sectors; hops += 1) {
    if (sector >= 0xfffffffa) return false;
    const base = sectorAt(sector);
    for (let entry = base; entry + 128 <= base + size; entry += 128) {
      const nameBytes = u16(bytes, entry + 0x40);
      if (
        bytes[entry + 0x42] === 2 &&
        nameBytes === wanted.length + 2 &&
        entry + nameBytes <= bytes.length &&
        Buffer.from(bytes.subarray(entry, entry + wanted.length)).equals(wanted)
      ) {
        return true;
      }
    }
    sector = next(sector);
  }
  return false;
}

/** The image and PDF signatures a lead's documents may carry. */
function detectImageOrPdf(bytes: Uint8Array): DocumentMediaType | undefined {
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (startsWith(bytes, png)) return 'image/png';
  // JPEG: FF D8 FF
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  // WebP: "RIFF" <size> "WEBP" (52 49 46 46 .. .. .. .. 57 45 42 50)
  if (
    startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) &&
    matchesAt(bytes, 8, [0x57, 0x45, 0x42, 0x50])
  ) {
    return 'image/webp';
  }
  // PDF: "%PDF-" (25 50 44 46 2D). Allow a small leading offset: some PDFs
  // carry a few bytes of whitespace/BOM before the header, which real readers
  // tolerate. Bound the scan so a huge non-PDF cannot force a long search.
  const pdfHeader = [0x25, 0x50, 0x44, 0x46, 0x2d];
  const scanLimit = Math.min(bytes.length, 1024);
  for (let offset = 0; offset + pdfHeader.length <= scanLimit; offset += 1) {
    if (matchesAt(bytes, offset, pdfHeader)) return 'application/pdf';
    // Only skip leading whitespace/control bytes; stop at the first real byte.
    if (bytes[offset] !== 0x20 && bytes[offset] !== 0x0a && bytes[offset] !== 0x0d) break;
  }
  return undefined;
}

/** A key of plain segments: no empty, `.` or `..` segment and no backslash. */
export function isPlainKey(key: string): boolean {
  return (
    !key.includes('\\') && key.split('/').every((part) => part && part !== '.' && part !== '..')
  );
}

/**
 * An object a website wrote to the shared bucket itself (Get Canada Sim's
 * `orders/<id>/passport.pdf`): plain segments, outside every workspace's
 * prefix, so an import can never read another workspace's private copy.
 */
export function isWebsiteObjectKey(key: string): boolean {
  return isPlainKey(key) && key.split('/')[0] !== 'workspaces';
}

function startsWith(bytes: Uint8Array, prefix: number[]): boolean {
  return matchesAt(bytes, 0, prefix);
}

function matchesAt(bytes: Uint8Array, offset: number, prefix: number[]): boolean {
  if (bytes.length < offset + prefix.length) return false;
  for (let i = 0; i < prefix.length; i += 1) {
    if (bytes[offset + i] !== prefix[i]) return false;
  }
  return true;
}

/** Lower-case hex SHA-256 of the given bytes. */
export function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

export interface CreateUploadInput {
  workspaceId: string;
  /** Backend-generated random staging key the uploader may write to. */
  stagingKey: string;
  /** Declared type — validated up front but never trusted for storage. */
  declaredContentType: UploadMediaType;
  /** Exact body length bound into the upload signature, never greater than maxBytes. */
  declaredSizeBytes: number;
  /** Hard byte ceiling advertised to the client (10 MB). */
  maxBytes: number;
  expiresInSeconds: number;
}

export interface PresignedUpload {
  stagingKey: string;
  url: string;
  method: 'PUT';
  headers: Record<string, string>;
  expiresAt: Date;
}

export interface VerifyUploadInput {
  workspaceId: string;
  stagingKey: string;
  /** Backend-generated random key the uploader cannot write to. */
  candidateKey: string;
  /** The checksum the client claims for the bytes it uploaded. */
  expectedChecksumSha256: string;
  maxBytes: number;
}

export type VerifyUploadRejection =
  'staging_missing' | 'too_large' | 'unsupported_signature' | 'checksum_mismatch';

export type VerifyUploadResult =
  | {
      status: 'verified';
      candidateKey: string;
      detectedMediaType: DocumentMediaType;
      sizeBytes: number;
      checksumSha256: string;
    }
  | { status: 'rejected'; reason: VerifyUploadRejection };

/**
 * `verifyAttachmentUpload`'s answer: like `verifyUpload`'s, except that bytes
 * no signature matches are not refused here. `detectedMediaType` is the
 * signature found, or undefined (a text file has none); the caller decides
 * whether that is acceptable for what was declared.
 */
export type VerifyAttachmentUploadResult =
  | {
      status: 'verified';
      candidateKey: string;
      detectedMediaType: DocumentMediaType | undefined;
      sizeBytes: number;
      checksumSha256: string;
    }
  | { status: 'rejected'; reason: 'staging_missing' | 'too_large' | 'checksum_mismatch' };

export interface ReadObjectInput {
  workspaceId: string;
  objectKey: string;
  /** The most bytes the caller accepts; a larger object is refused, never buffered. */
  maxBytes: number;
}

export type ReadObjectResult =
  { status: 'read'; bytes: Uint8Array } | { status: 'missing' } | { status: 'too_large' };

export interface ImportObjectInput {
  workspaceId: string;
  /** A website's own object in the bucket (`isWebsiteObjectKey`); only ever read. */
  sourceKey: string;
  /** Another bucket the source is in (the old admin's ID photos); unset is the store's own. */
  sourceBucket?: string;
  /** Backend-generated key for the workspace's private copy. */
  candidateKey: string;
  maxBytes: number;
}

export type ImportObjectRejection = 'source_missing' | 'too_large' | 'unsupported_signature';

export type ImportObjectResult =
  | {
      status: 'verified';
      candidateKey: string;
      detectedMediaType: DocumentMediaType;
      sizeBytes: number;
      checksumSha256: string;
    }
  | { status: 'rejected'; reason: ImportObjectRejection };

export interface IssueDownloadInput {
  workspaceId: string;
  objectKey: string;
  /** Sanitized filename for the disposition. */
  fileName: string;
  /** The verified type, served only for an `inline` link (an attachment is an octet-stream). */
  contentType: UploadMediaType;
  expiresInSeconds: number;
  /**
   * `inline` is staff viewing a verified file in a tab of its own: served as
   * its verified type, from the storage origin (never the admin's). The
   * default, `attachment`, is an opaque octet-stream download.
   */
  disposition?: 'attachment' | 'inline';
}

export interface PresignedDownload {
  url: string;
  expiresAt: Date;
}

export interface CopyForExportInput {
  workspaceId: string;
  objectKey: string;
  destinationKey: string;
}

export interface CopyToBucketInput {
  workspaceId: string;
  objectKey: string;
  destinationBucket: string;
  destinationKey: string;
}

/** An object `copyToBucket` wrote, by its exact key in that other bucket. */
export interface DeleteFromBucketInput {
  bucket: string;
  key: string;
}

/**
 * Every method is workspace-scoped so an implementation can enforce a
 * per-workspace key prefix. Verification always runs against the immutable
 * candidate copy, never the mutable staging object.
 */
export interface R2DocumentStore {
  /** Idempotent private deletion; the caller supplies the persisted bucket. */
  deleteObject(input: { workspaceId: string; bucket: string; objectKey: string }): Promise<void>;
  /** Presigned PUT to the staging object (short expiry). */
  createUpload(input: CreateUploadInput): Promise<PresignedUpload>;
  /**
   * Copies staging → candidate FIRST, then verifies the candidate: existence,
   * size ≤ maxBytes, PDF/JPEG/PNG signature, and checksum. The declared
   * Content-Type is ignored. On success the returned `candidateKey` is the
   * exact object the caller must attach and later serve.
   */
  verifyUpload(input: VerifyUploadInput): Promise<VerifyUploadResult>;
  /**
   * `verifyUpload` for an Ask AI attachment: the same copy-first check of
   * existence, size and checksum on the candidate, with the signature
   * reported rather than required, since a text file has none. The caller
   * compares it with what was declared. The candidate is the object to serve.
   */
  verifyAttachmentUpload(input: VerifyUploadInput): Promise<VerifyAttachmentUploadResult>;
  /**
   * One object's bytes, refused (`too_large`) when it holds more than
   * `maxBytes`: the body is read with a hard cap, never buffered unbounded.
   */
  readObject(input: ReadObjectInput): Promise<ReadObjectResult>;
  /**
   * Copies a website's own object into the workspace's private candidate,
   * then verifies the candidate as `verifyUpload` does: size and signature,
   * with the copy's own SHA-256 recorded (no client claims one). The source
   * is only read.
   */
  importObject(input: ImportObjectInput): Promise<ImportObjectResult>;
  /** Presigned GET for an attached object: an attachment unless `disposition` says inline. */
  issueDownload(input: IssueDownloadInput): Promise<PresignedDownload>;
  /** Server-side copy of an attached object into an export location (Phase B boundary). */
  copyForExport(input: CopyForExportInput): Promise<void>;
  /**
   * Server-side copy of an attached object into another bucket at an exact,
   * unscoped key: the transitional copy of an ID photo into the old admin's
   * bucket (migrations 0005–0006). The source stays where it is.
   */
  copyToBucket(input: CopyToBucketInput): Promise<void>;
  /** Removes such a copy again (a best-effort undo); never touches the documents bucket. */
  deleteFromBucket(input: DeleteFromBucketInput): Promise<void>;
}

/**
 * Deterministic, network-free store for tests and non-production environments.
 * Objects are held in memory keyed by their object key. Staging and candidate
 * objects are distinct keys, so `overwriteStaging` (a simulated swap-after-check
 * attack) after `verifyUpload` has copied to the candidate has no effect on the
 * verified/served bytes — exactly the production guarantee.
 */
export class InMemoryR2DocumentStore implements R2DocumentStore {
  private readonly objects = new Map<string, Uint8Array>();

  async deleteObject(input: {
    workspaceId: string;
    bucket: string;
    objectKey: string;
  }): Promise<void> {
    this.objects.delete(input.objectKey);
  }

  /** Test seam: simulate the client's direct PUT to the staging object. */
  putStagingObject(stagingKey: string, bytes: Uint8Array): void {
    this.objects.set(stagingKey, Uint8Array.from(bytes));
  }

  /** Test seam: an object a website wrote to the bucket itself, outside the workspaces. */
  putObject(key: string, bytes: Uint8Array): void {
    this.objects.set(key, Uint8Array.from(bytes));
  }

  /** Test seam: simulate an attacker swapping the staging bytes after the check. */
  overwriteStaging(stagingKey: string, bytes: Uint8Array): void {
    this.putStagingObject(stagingKey, bytes);
  }

  /** Test seam: read the exact stored bytes for any key (what staff would receive). */
  getObject(key: string): Uint8Array | undefined {
    const stored = this.objects.get(key);
    return stored ? Uint8Array.from(stored) : undefined;
  }

  has(key: string): boolean {
    return this.objects.has(key);
  }

  /** Test seam: every key held, so a test can assert nothing was left behind. */
  keys(): string[] {
    return [...this.objects.keys()];
  }

  async createUpload(input: CreateUploadInput): Promise<PresignedUpload> {
    return {
      stagingKey: input.stagingKey,
      url: `memory://${input.workspaceId}/${input.stagingKey}`,
      method: 'PUT',
      headers: { 'content-type': input.declaredContentType },
      expiresAt: new Date(Date.now() + input.expiresInSeconds * 1000),
    };
  }

  async verifyUpload(input: VerifyUploadInput): Promise<VerifyUploadResult> {
    const staging = this.objects.get(input.stagingKey);
    if (!staging) return { status: 'rejected', reason: 'staging_missing' };

    // Copy FIRST. From here on we only read the candidate; the staging object
    // may be overwritten by the uploader without affecting the outcome.
    const candidate = Uint8Array.from(staging);
    this.objects.set(input.candidateKey, candidate);

    if (candidate.byteLength > input.maxBytes) {
      return { status: 'rejected', reason: 'too_large' };
    }
    const detectedMediaType = detectDocumentType(candidate);
    if (!detectedMediaType) return { status: 'rejected', reason: 'unsupported_signature' };
    const checksumSha256 = sha256Hex(candidate);
    if (checksumSha256 !== input.expectedChecksumSha256) {
      return { status: 'rejected', reason: 'checksum_mismatch' };
    }
    return {
      status: 'verified',
      candidateKey: input.candidateKey,
      detectedMediaType,
      sizeBytes: candidate.byteLength,
      checksumSha256,
    };
  }

  async verifyAttachmentUpload(input: VerifyUploadInput): Promise<VerifyAttachmentUploadResult> {
    const staging = this.objects.get(input.stagingKey);
    if (!staging) return { status: 'rejected', reason: 'staging_missing' };
    // Copy first, as `verifyUpload` does; only the candidate is inspected.
    const candidate = Uint8Array.from(staging);
    this.objects.set(input.candidateKey, candidate);
    if (candidate.byteLength > input.maxBytes) return { status: 'rejected', reason: 'too_large' };
    const checksumSha256 = sha256Hex(candidate);
    if (checksumSha256 !== input.expectedChecksumSha256) {
      return { status: 'rejected', reason: 'checksum_mismatch' };
    }
    return {
      status: 'verified',
      candidateKey: input.candidateKey,
      detectedMediaType: detectDocumentType(candidate),
      sizeBytes: candidate.byteLength,
      checksumSha256,
    };
  }

  /** Every `readObject` call, so a test can assert what was read and its bound. */
  readonly reads: ReadObjectInput[] = [];

  async readObject(input: ReadObjectInput): Promise<ReadObjectResult> {
    this.reads.push({ ...input });
    const stored = this.objects.get(input.objectKey);
    if (!stored) return { status: 'missing' };
    if (stored.byteLength > input.maxBytes) return { status: 'too_large' };
    return { status: 'read', bytes: Uint8Array.from(stored) };
  }

  async importObject(input: ImportObjectInput): Promise<ImportObjectResult> {
    if (!isWebsiteObjectKey(input.sourceKey)) throw new Error('r2_import_key_invalid');
    const source = this.objects.get(
      input.sourceBucket ? `${input.sourceBucket}:${input.sourceKey}` : input.sourceKey,
    );
    if (!source) return { status: 'rejected', reason: 'source_missing' };

    // Copy first, as `verifyUpload` does; only the candidate is inspected.
    const candidate = Uint8Array.from(source);
    this.objects.set(input.candidateKey, candidate);
    if (candidate.byteLength > input.maxBytes) return { status: 'rejected', reason: 'too_large' };
    const detectedMediaType = detectDocumentType(candidate);
    if (!detectedMediaType) return { status: 'rejected', reason: 'unsupported_signature' };
    return {
      status: 'verified',
      candidateKey: input.candidateKey,
      detectedMediaType,
      sizeBytes: candidate.byteLength,
      checksumSha256: sha256Hex(candidate),
    };
  }

  async issueDownload(input: IssueDownloadInput): Promise<PresignedDownload> {
    if (!this.objects.has(input.objectKey)) {
      throw new Error(`object not found: ${input.objectKey}`);
    }
    return {
      url: `memory://${input.workspaceId}/${input.objectKey}?disposition=${input.disposition ?? 'attachment'}`,
      expiresAt: new Date(Date.now() + input.expiresInSeconds * 1000),
    };
  }

  async copyForExport(input: CopyForExportInput): Promise<void> {
    const source = this.objects.get(input.objectKey);
    if (!source) throw new Error(`object not found: ${input.objectKey}`);
    this.objects.set(input.destinationKey, Uint8Array.from(source));
  }

  /** Copies live under `<bucket>:<key>`, so a test can tell them from this store's own objects. */
  async copyToBucket(input: CopyToBucketInput): Promise<void> {
    const source = this.objects.get(input.objectKey);
    if (!source) throw new Error(`object not found: ${input.objectKey}`);
    this.objects.set(`${input.destinationBucket}:${input.destinationKey}`, Uint8Array.from(source));
  }

  async deleteFromBucket(input: DeleteFromBucketInput): Promise<void> {
    this.objects.delete(`${input.bucket}:${input.key}`);
  }

  /** Test seam: the bytes at a key, if any. */
  objectAt(key: string): Uint8Array | undefined {
    return this.objects.get(key);
  }
}

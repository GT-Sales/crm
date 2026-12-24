import { createHash, createHmac } from 'node:crypto';

import {
  detectDocumentType,
  documentObjectKey,
  isPlainKey,
  isWebsiteObjectKey,
  sha256Hex,
  type CopyForExportInput,
  type CopyToBucketInput,
  type CreateUploadInput,
  type DeleteFromBucketInput,
  type DocumentMediaType,
  type ImportObjectInput,
  type ImportObjectResult,
  type IssueDownloadInput,
  type PresignedDownload,
  type PresignedUpload,
  type R2DocumentStore,
  type ReadObjectInput,
  type ReadObjectResult,
  type VerifyAttachmentUploadResult,
  type VerifyUploadInput,
  type VerifyUploadResult,
} from './r2.js';

/**
 * Real Cloudflare R2 adapter over R2's S3-compatible API, signed with AWS
 * Signature V4 using `node:crypto` (no AWS SDK — matching the fetch-based
 * Sanity adapter in this package). Every value comes from the environment;
 * nothing is hardcoded (see `configFromEnv`).
 *
 * Store objects are written with `Content-Type: application/octet-stream` and
 * `Content-Disposition: attachment`, and downloads additionally override the
 * response disposition with a sanitized filename, so an original is never
 * inline-rendered on its own. The one
 * inline link is staff viewing a verified PDF/JPEG/PNG in a tab of its own,
 * served as that verified type from the storage origin. See the README for
 * the `X-Content-Type-Options: nosniff` limitation of presigned GETs.
 */

const SERVICE = 's3';
const UNSIGNED_PAYLOAD = 'UNSIGNED-PAYLOAD';
const ALGORITHM = 'AWS4-HMAC-SHA256';

export interface R2Config {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
  /** S3 endpoint, e.g. https://<account>.r2.cloudflarestorage.com */
  endpoint: string;
  /** R2 ignores region but SigV4 requires one; R2 uses "auto". */
  region: string;
}

/**
 * Reads R2 configuration from the environment. The scoped R2 API token and CORS
 * are provisioned by the owner in the Cloudflare dashboard (see BLOCKERS in the
 * task report); this adapter only consumes the resulting values.
 */
export function configFromEnv(env: NodeJS.ProcessEnv = process.env): R2Config {
  const accountId = required(env, 'R2_ACCOUNT_ID');
  const endpoint = env.R2_ENDPOINT ?? `https://${accountId}.r2.cloudflarestorage.com`;
  return {
    accountId,
    accessKeyId: required(env, 'R2_ACCESS_KEY_ID'),
    secretAccessKey: required(env, 'R2_SECRET_ACCESS_KEY'),
    bucket: required(env, 'R2_BUCKET'),
    endpoint,
    region: env.R2_REGION ?? 'auto',
  };
}

function required(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name];
  if (!value) throw new Error(`${name} is required for the R2 document store`);
  return value;
}

function hmac(key: Buffer | string, data: string): Buffer {
  return createHmac('sha256', key).update(data, 'utf8').digest();
}

function hashHex(data: string): string {
  return createHash('sha256').update(data, 'utf8').digest('hex');
}

/** RFC 3986 encoding used by SigV4 (encodeURIComponent plus `!*'()`). */
function encodeRfc3986(value: string): string {
  return encodeURIComponent(value).replace(
    /[!*'()]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

/** Encodes an object key for the path, keeping `/` separators. */
function encodeKey(key: string): string {
  return key
    .split('/')
    .map((segment) => encodeRfc3986(segment))
    .join('/');
}

function amzTimestamp(now: Date): { amzDate: string; dateStamp: string } {
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  return { amzDate, dateStamp: amzDate.slice(0, 8) };
}

function signingKey(config: R2Config, dateStamp: string): Buffer {
  const kDate = hmac(`AWS4${config.secretAccessKey}`, dateStamp);
  const kRegion = hmac(kDate, config.region);
  const kService = hmac(kRegion, SERVICE);
  return hmac(kService, 'aws4_request');
}

interface PresignParams {
  method: 'GET' | 'PUT';
  key: string;
  expiresInSeconds: number;
  now?: Date;
  /** Extra query params (e.g. response-content-disposition) folded into the signature. */
  query?: Record<string, string>;
  /** Exact browser-generated body length; omitted for downloads. */
  contentLength?: number;
}

/**
 * Where an object lives: the endpoint's host, and the path SigV4 signs and the
 * request goes to. An endpoint can carry a path of its own (Supabase Storage
 * serves S3 under `/storage/v1/s3`; R2 under none), and the signature must
 * cover the whole path the server sees, prefix included.
 */
function objectLocation(
  config: R2Config,
  key: string,
  bucket: string = config.bucket,
): { host: string; canonicalUri: string; url: string } {
  const endpoint = new URL(config.endpoint);
  const prefix = endpoint.pathname.replace(/\/+$/, '');
  const canonicalUri = `${prefix}/${encodeRfc3986(bucket)}/${encodeKey(key)}`;
  return { host: endpoint.host, canonicalUri, url: `${endpoint.origin}${canonicalUri}` };
}

/**
 * Builds a SigV4 query-signed URL for a single object operation. Exported for
 * deterministic offline unit tests of the canonicalisation and signature.
 */
export function presignUrl(config: R2Config, params: PresignParams): string {
  const now = params.now ?? new Date();
  const { amzDate, dateStamp } = amzTimestamp(now);
  const { host, canonicalUri, url } = objectLocation(config, params.key);
  const credentialScope = `${dateStamp}/${config.region}/${SERVICE}/aws4_request`;

  const signedHeaders = params.contentLength === undefined ? 'host' : 'content-length;host';
  const queryParams: Record<string, string> = {
    'X-Amz-Algorithm': ALGORITHM,
    'X-Amz-Credential': `${config.accessKeyId}/${credentialScope}`,
    'X-Amz-Date': amzDate,
    'X-Amz-Expires': String(params.expiresInSeconds),
    'X-Amz-SignedHeaders': signedHeaders,
    ...(params.query ?? {}),
  };
  const canonicalQuery = Object.keys(queryParams)
    .sort()
    .map((k) => `${encodeRfc3986(k)}=${encodeRfc3986(queryParams[k] ?? '')}`)
    .join('&');

  const canonicalHeaders =
    (params.contentLength === undefined ? '' : `content-length:${params.contentLength}\n`) +
    `host:${host}\n`;
  const canonicalRequest = [
    params.method,
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    UNSIGNED_PAYLOAD,
  ].join('\n');

  const stringToSign = [ALGORITHM, amzDate, credentialScope, hashHex(canonicalRequest)].join('\n');
  const signature = hmac(signingKey(config, dateStamp), stringToSign).toString('hex');
  return `${url}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}

interface SignedRequest {
  method: 'GET' | 'PUT' | 'HEAD' | 'DELETE';
  key: string;
  /** Another bucket than the configured one (the transitional legacy copy only). */
  bucket?: string;
  headers: Record<string, string>;
  body?: Uint8Array;
  now?: Date;
}

/** Header-signed (not presigned) request for server-to-server copy/head/get. */
function signRequest(
  config: R2Config,
  req: SignedRequest,
): { url: string; headers: Record<string, string> } {
  const now = req.now ?? new Date();
  const { amzDate, dateStamp } = amzTimestamp(now);
  const { host, canonicalUri, url } = objectLocation(config, req.key, req.bucket);
  const payloadHash = req.body ? createHash('sha256').update(req.body).digest('hex') : hashHex('');

  const baseHeaders: Record<string, string> = {
    host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
    ...req.headers,
  };
  const sortedHeaderNames = Object.keys(baseHeaders)
    .map((name) => name.toLowerCase())
    .sort();
  const canonicalHeaders = sortedHeaderNames
    .map((name) => `${name}:${String(baseHeaders[headerKey(baseHeaders, name)]).trim()}\n`)
    .join('');
  const signedHeaders = sortedHeaderNames.join(';');

  const canonicalRequest = [
    req.method,
    canonicalUri,
    '',
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');
  const credentialScope = `${dateStamp}/${config.region}/${SERVICE}/aws4_request`;
  const stringToSign = [ALGORITHM, amzDate, credentialScope, hashHex(canonicalRequest)].join('\n');
  const signature = hmac(signingKey(config, dateStamp), stringToSign).toString('hex');

  return {
    url,
    headers: {
      ...baseHeaders,
      authorization: `${ALGORITHM} Credential=${config.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    },
  };
}

function headerKey(headers: Record<string, string>, lower: string): string {
  const match = Object.keys(headers).find((name) => name.toLowerCase() === lower);
  return match ?? lower;
}

export class S3R2DocumentStore implements R2DocumentStore {
  constructor(
    private readonly config: R2Config,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly timeoutMs = 10_000,
  ) {}

  async createUpload(input: CreateUploadInput): Promise<PresignedUpload> {
    if (
      !Number.isSafeInteger(input.declaredSizeBytes) ||
      input.declaredSizeBytes < 1 ||
      input.declaredSizeBytes > input.maxBytes
    ) {
      throw new Error('invalid upload size');
    }
    const url = presignUrl(this.config, {
      method: 'PUT',
      key: this.scopedKey(input.workspaceId, input.stagingKey),
      expiresInSeconds: input.expiresInSeconds,
      contentLength: input.declaredSizeBytes,
    });
    return {
      stagingKey: input.stagingKey,
      url,
      method: 'PUT',
      headers: { 'content-type': input.declaredContentType },
      expiresAt: new Date(Date.now() + input.expiresInSeconds * 1000),
    };
  }

  async verifyUpload(input: VerifyUploadInput): Promise<VerifyUploadResult> {
    // The uploader can write to staging, never to the candidate.
    const inspected = await this.copyAndInspect(
      this.scopedKey(input.workspaceId, input.stagingKey),
      this.scopedKey(input.workspaceId, input.candidateKey),
      input.maxBytes,
    );
    if (inspected.status === 'missing') return { status: 'rejected', reason: 'staging_missing' };
    if (inspected.status !== 'read') return { status: 'rejected', reason: inspected.status };
    const checksumSha256 = sha256Hex(inspected.bytes);
    if (checksumSha256 !== input.expectedChecksumSha256) {
      return { status: 'rejected', reason: 'checksum_mismatch' };
    }
    return {
      status: 'verified',
      candidateKey: input.candidateKey,
      detectedMediaType: inspected.detectedMediaType,
      sizeBytes: inspected.bytes.byteLength,
      checksumSha256,
    };
  }

  async verifyAttachmentUpload(input: VerifyUploadInput): Promise<VerifyAttachmentUploadResult> {
    // The same copy-first inspection; only the signature is reported, not required.
    const inspected = await this.copyAndInspect(
      this.scopedKey(input.workspaceId, input.stagingKey),
      this.scopedKey(input.workspaceId, input.candidateKey),
      input.maxBytes,
      { requireSignature: false },
    );
    if (inspected.status === 'missing') return { status: 'rejected', reason: 'staging_missing' };
    if (inspected.status !== 'read') return { status: 'rejected', reason: 'too_large' };
    const checksumSha256 = sha256Hex(inspected.bytes);
    if (checksumSha256 !== input.expectedChecksumSha256) {
      return { status: 'rejected', reason: 'checksum_mismatch' };
    }
    return {
      status: 'verified',
      candidateKey: input.candidateKey,
      detectedMediaType: detectDocumentType(inspected.bytes),
      sizeBytes: inspected.bytes.byteLength,
      checksumSha256,
    };
  }

  async readObject(input: ReadObjectInput): Promise<ReadObjectResult> {
    if (!isPlainKey(input.objectKey)) throw new Error('r2_read_key_invalid');
    const get = signRequest(this.config, {
      method: 'GET',
      key: this.scopedKey(input.workspaceId, input.objectKey),
      headers: {},
    });
    const response = await this.send(get.url, { method: 'GET', headers: get.headers });
    if (response.status === 404) {
      await response.body?.cancel();
      return { status: 'missing' };
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`r2 read failed: ${response.status}`);
    }
    // A declared length over the cap is refused before a byte is read; the
    // stream is capped as well, since the header is not a byte limit.
    if (Number(response.headers.get('content-length')) > input.maxBytes) {
      await response.body?.cancel();
      return { status: 'too_large' };
    }
    const bytes = await readBoundedBody(response, input.maxBytes);
    return bytes === undefined ? { status: 'too_large' } : { status: 'read', bytes };
  }

  async importObject(input: ImportObjectInput): Promise<ImportObjectResult> {
    if (!isWebsiteObjectKey(input.sourceKey)) throw new Error('r2_import_key_invalid');
    const inspected = await this.copyAndInspect(
      input.sourceKey,
      this.scopedKey(input.workspaceId, input.candidateKey),
      input.maxBytes,
      { requireSignature: true, sourceBucket: input.sourceBucket },
    );
    if (inspected.status === 'missing') return { status: 'rejected', reason: 'source_missing' };
    if (inspected.status !== 'read') return { status: 'rejected', reason: inspected.status };
    return {
      status: 'verified',
      candidateKey: input.candidateKey,
      detectedMediaType: inspected.detectedMediaType,
      sizeBytes: inspected.bytes.byteLength,
      checksumSha256: sha256Hex(inspected.bytes),
    };
  }

  async issueDownload(input: IssueDownloadInput): Promise<PresignedDownload> {
    const inline = input.disposition === 'inline';
    const url = presignUrl(this.config, {
      method: 'GET',
      key: this.scopedKey(input.workspaceId, input.objectKey),
      expiresInSeconds: input.expiresInSeconds,
      query: {
        'response-content-disposition': `${inline ? 'inline' : 'attachment'}; filename="${input.fileName}"`,
        'response-content-type': inline ? input.contentType : 'application/octet-stream',
      },
    });
    return { url, expiresAt: new Date(Date.now() + input.expiresInSeconds * 1000) };
  }

  async copyForExport(input: CopyForExportInput): Promise<void> {
    const copy = signRequest(this.config, {
      method: 'PUT',
      key: this.scopedKey(input.workspaceId, input.destinationKey),
      headers: {
        'x-amz-copy-source': `/${this.config.bucket}/${encodeKey(
          this.scopedKey(input.workspaceId, input.objectKey),
        )}`,
      },
    });
    const response = await this.send(copy.url, { method: 'PUT', headers: copy.headers });
    if (!response.ok) throw new Error(`r2 export copy failed: ${response.status}`);
  }

  async copyToBucket(input: CopyToBucketInput): Promise<void> {
    if (input.destinationBucket === this.config.bucket) throw new Error('r2_copy_same_bucket');
    if (!isPlainKey(input.destinationKey)) throw new Error('r2_copy_key_invalid');
    const copy = signRequest(this.config, {
      method: 'PUT',
      bucket: input.destinationBucket,
      key: input.destinationKey,
      headers: {
        'x-amz-copy-source': `/${this.config.bucket}/${encodeKey(
          this.scopedKey(input.workspaceId, input.objectKey),
        )}`,
      },
    });
    const response = await this.send(copy.url, { method: 'PUT', headers: copy.headers });
    if (!response.ok) throw new Error(`r2 bucket copy failed: ${response.status}`);
  }

  async deleteFromBucket(input: DeleteFromBucketInput): Promise<void> {
    if (input.bucket === this.config.bucket) throw new Error('r2_copy_same_bucket');
    if (!isPlainKey(input.key)) throw new Error('r2_copy_key_invalid');
    const request = signRequest(this.config, {
      method: 'DELETE',
      bucket: input.bucket,
      key: input.key,
      headers: {},
    });
    const response = await this.send(request.url, { method: 'DELETE', headers: request.headers });
    if (!response.ok && response.status !== 404) throw new Error('r2_bucket_delete_failed');
  }

  /** Per-workspace key prefix so a bug cannot address another tenant's object. */
  async deleteObject(input: {
    workspaceId: string;
    bucket: string;
    objectKey: string;
  }): Promise<void> {
    if (input.bucket !== this.config.bucket) throw new Error('r2_cleanup_bucket_mismatch');
    if (
      input.objectKey.includes('\\') ||
      input.objectKey.split('/').some((part) => !part || part === '.' || part === '..')
    )
      throw new Error('r2_cleanup_key_invalid');
    const request = signRequest(this.config, {
      method: 'DELETE',
      key: this.scopedKey(input.workspaceId, input.objectKey),
      headers: {},
    });
    const response = await this.send(request.url, { method: 'DELETE', headers: request.headers });
    if (!response.ok && response.status !== 404) throw new Error('r2_cleanup_failed');
  }

  /** Per-workspace key prefix so a bug cannot address another tenant's object. */
  private scopedKey(workspaceId: string, key: string): string {
    return documentObjectKey(workspaceId, key);
  }

  /**
   * Copies `sourceKey` to the private candidate FIRST, then inspects only the
   * candidate (the source may change meanwhile): its size, bounded on the
   * stream too, and its signature. The candidate is stored as an attachment
   * octet-stream so a plain GET never renders it.
   */
  private async copyAndInspect(
    sourceKey: string,
    candidateKey: string,
    maxBytes: number,
    options?: { requireSignature: true; sourceBucket?: string },
  ): Promise<
    | { status: 'missing' | 'too_large' | 'unsupported_signature' }
    | { status: 'read'; bytes: Uint8Array; detectedMediaType: DocumentMediaType }
  >;
  private async copyAndInspect(
    sourceKey: string,
    candidateKey: string,
    maxBytes: number,
    options: { requireSignature: false },
  ): Promise<{ status: 'missing' | 'too_large' } | { status: 'read'; bytes: Uint8Array }>;
  private async copyAndInspect(
    sourceKey: string,
    candidateKey: string,
    maxBytes: number,
    options: { requireSignature: boolean; sourceBucket?: string } = { requireSignature: true },
  ): Promise<
    | { status: 'missing' | 'too_large' | 'unsupported_signature' }
    | { status: 'read'; bytes: Uint8Array; detectedMediaType?: DocumentMediaType }
  > {
    const copy = signRequest(this.config, {
      method: 'PUT',
      key: candidateKey,
      headers: {
        'x-amz-copy-source': `/${options.sourceBucket ?? this.config.bucket}/${encodeKey(sourceKey)}`,
        'content-type': 'application/octet-stream',
        'content-disposition': 'attachment',
        'x-amz-metadata-directive': 'REPLACE',
      },
    });
    const copyResponse = await this.send(copy.url, { method: 'PUT', headers: copy.headers });
    if (copyResponse.status === 404) return { status: 'missing' };
    if (!copyResponse.ok) throw new Error(`r2 copy failed: ${copyResponse.status}`);

    const head = signRequest(this.config, { method: 'HEAD', key: candidateKey, headers: {} });
    const metadata = await this.send(head.url, { method: 'HEAD', headers: head.headers });
    if (metadata.status === 404) return { status: 'missing' };
    if (!metadata.ok) throw new Error(`r2 head failed: ${metadata.status}`);
    if (Number(metadata.headers.get('content-length')) > maxBytes) return { status: 'too_large' };

    // Bound the actual stream too: metadata is not a substitute for a byte limit.
    const get = signRequest(this.config, { method: 'GET', key: candidateKey, headers: {} });
    const candidateResponse = await this.send(get.url, { method: 'GET', headers: get.headers });
    if (candidateResponse.status === 404) return { status: 'missing' };
    if (!candidateResponse.ok) throw new Error(`r2 get failed: ${candidateResponse.status}`);
    const bytes = await readBoundedBody(candidateResponse, maxBytes);
    if (bytes === undefined) return { status: 'too_large' };
    if (!options.requireSignature) return { status: 'read', bytes };
    const detectedMediaType = detectDocumentType(bytes);
    if (!detectedMediaType) return { status: 'unsupported_signature' };
    return { status: 'read', bytes, detectedMediaType };
  }

  private send(url: string, init: RequestInit): Promise<Response> {
    return this.fetchImpl(url, {
      ...init,
      redirect: 'error',
      signal: AbortSignal.timeout(this.timeoutMs),
    });
  }
}

async function readBoundedBody(
  response: Response,
  maxBytes: number,
): Promise<Uint8Array | undefined> {
  const reader = response.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value.byteLength > maxBytes - size) {
        await reader.cancel();
        return undefined;
      }
      chunks.push(value);
      size += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

/** Constructs the real R2 store from environment configuration. */
export function createR2DocumentStoreFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): S3R2DocumentStore {
  return new S3R2DocumentStore(configFromEnv(env));
}

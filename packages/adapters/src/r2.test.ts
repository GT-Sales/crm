import { createHash, createHmac } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';

import { InMemoryR2DocumentStore, detectDocumentType, sha256Hex } from './r2.js';
import { presignUrl, S3R2DocumentStore, type R2Config } from './r2-s3.js';

const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
const HTML = new Uint8Array([0x3c, 0x21, 0x44, 0x4f, 0x43, 0x54, 0x59, 0x50, 0x45]);
const config: R2Config = {
  accountId: 'acct',
  accessKeyId: 'AKIDEXAMPLE',
  secretAccessKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY',
  bucket: 'docs',
  endpoint: 'https://acct.r2.cloudflarestorage.com',
  region: 'auto',
};

describe('S3R2DocumentStore customer erasure', () => {
  it.each([204, 404])('signs a workspace-scoped DELETE and accepts status %s', async (status) => {
    const request = vi.fn<typeof fetch>(async () => new Response(null, { status }));
    await new S3R2DocumentStore(config, request).deleteObject({
      workspaceId: 'w1',
      bucket: 'docs',
      objectKey: 'original/a b.pdf',
    });
    const [url, init] = request.mock.calls[0]!;
    expect(String(url)).toBe(
      'https://acct.r2.cloudflarestorage.com/docs/workspaces/w1/original/a%20b.pdf',
    );
    expect(init?.method).toBe('DELETE');
    expect(new Headers(init?.headers).get('authorization')).toMatch(
      /^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\//,
    );
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it('keeps provider failure retryable without exposing the response body', async () => {
    const request: typeof fetch = async () =>
      new Response('private provider details', { status: 503 });
    await expect(
      new S3R2DocumentStore(config, request).deleteObject({
        workspaceId: 'w1',
        bucket: 'docs',
        objectKey: 'original/a',
      }),
    ).rejects.toThrow('r2_cleanup_failed');
  });

  it.each(['../other', 'a/../b', '/other', 'a//b', 'a\\b', ''])(
    'rejects unsafe object key %s without a provider request',
    async (objectKey) => {
      const request = vi.fn<typeof fetch>();
      await expect(
        new S3R2DocumentStore(config, request).deleteObject({
          workspaceId: 'w1',
          bucket: 'docs',
          objectKey,
        }),
      ).rejects.toThrow('r2_cleanup_key_invalid');
      expect(request).not.toHaveBeenCalled();
    },
  );

  it('refuses a different bucket', async () => {
    const request = vi.fn<typeof fetch>();
    await expect(
      new S3R2DocumentStore(config, request).deleteObject({
        workspaceId: 'w1',
        bucket: 'other',
        objectKey: 'a',
      }),
    ).rejects.toThrow('r2_cleanup_bucket_mismatch');
    expect(request).not.toHaveBeenCalled();
  });
});

describe('S3R2DocumentStore upload bounds', () => {
  const input = {
    workspaceId: 'w1',
    stagingKey: 'staging/abc',
    candidateKey: 'candidate/xyz',
    maxBytes: PDF.byteLength,
    expectedChecksumSha256: sha256Hex(PDF),
  };

  it('binds the exact body size into the PUT signature without setting forbidden browser headers', async () => {
    const store = new S3R2DocumentStore(config);
    const upload = await store.createUpload({
      ...input,
      declaredContentType: 'application/pdf',
      declaredSizeBytes: PDF.byteLength,
      expiresInSeconds: 60,
    });
    expect(new URL(upload.url).searchParams.get('X-Amz-SignedHeaders')).toBe('content-length;host');
    expect(upload.headers).toEqual({ 'content-type': 'application/pdf' });
    const signing = { method: 'PUT', key: 'key', expiresInSeconds: 60, now: new Date(0) } as const;
    expect(presignUrl(config, { ...signing, contentLength: 8 })).not.toBe(
      presignUrl(config, { ...signing, contentLength: 9 }),
    );
    await expect(
      store.createUpload({
        ...input,
        declaredContentType: 'application/pdf',
        declaredSizeBytes: PDF.byteLength + 1,
        expiresInSeconds: 60,
      }),
    ).rejects.toThrow('invalid upload size');
  });

  it('rejects an oversized private candidate before downloading its body', async () => {
    const methods: (string | undefined)[] = [];
    const fetchImpl: typeof fetch = async (_url, init) => {
      methods.push(init?.method);
      if (init?.method === 'PUT') return new Response(null);
      if (init?.method === 'HEAD')
        return new Response(null, { headers: { 'content-length': '9' } });
      throw new Error('oversized body must not be requested');
    };
    expect(await new S3R2DocumentStore(config, fetchImpl).verifyUpload(input)).toEqual({
      status: 'rejected',
      reason: 'too_large',
    });
    expect(methods).toEqual(['PUT', 'HEAD']);
  });

  it.each([undefined, '1'])(
    'cancels on stream overflow with metadata length %s',
    async (length) => {
      let reads = 0;
      let cancelled = false;
      const body = new ReadableStream<Uint8Array>(
        {
          pull(controller) {
            reads += 1;
            controller.enqueue(reads === 1 ? PDF : new Uint8Array([0]));
          },
          cancel() {
            cancelled = true;
          },
        },
        { highWaterMark: 0 },
      );
      const fetchImpl: typeof fetch = async (_url, init) => {
        if (init?.method === 'PUT') return new Response(null);
        if (init?.method === 'HEAD')
          return new Response(null, { headers: length ? { 'content-length': length } : {} });
        return new Response(body);
      };
      expect(await new S3R2DocumentStore(config, fetchImpl).verifyUpload(input)).toEqual({
        status: 'rejected',
        reason: 'too_large',
      });
      expect(reads).toBe(2);
      expect(cancelled).toBe(true);
    },
  );

  it('verifies a valid candidate at the exact limit and retains checksum/signature rejection', async () => {
    let bytes = PDF;
    const paths: string[] = [];
    const fetchImpl: typeof fetch = async (url, init) => {
      paths.push(String(url));
      if (init?.method === 'PUT') return new Response(null);
      if (init?.method === 'HEAD')
        return new Response(null, { headers: { 'content-length': String(bytes.byteLength) } });
      return new Response(bytes);
    };
    const store = new S3R2DocumentStore(config, fetchImpl);
    expect(await store.verifyUpload(input)).toMatchObject({
      status: 'verified',
      candidateKey: input.candidateKey,
      sizeBytes: PDF.byteLength,
    });
    expect(paths.every((path) => path.endsWith('/workspaces/w1/candidate/xyz'))).toBe(true);
    expect(await store.verifyUpload({ ...input, expectedChecksumSha256: sha256Hex(PNG) })).toEqual({
      status: 'rejected',
      reason: 'checksum_mismatch',
    });
    bytes = HTML;
    expect(await store.verifyUpload({ ...input, maxBytes: HTML.byteLength })).toEqual({
      status: 'rejected',
      reason: 'unsupported_signature',
    });
  });
});

describe('S3R2DocumentStore imports a website object', () => {
  const input = {
    workspaceId: 'w1',
    sourceKey: 'orders/o1/passport.pdf',
    candidateKey: 'candidate/w1/legacy-f1',
    maxBytes: 1024,
  };

  it('copies the source into the workspace candidate and verifies only the copy', async () => {
    const calls: { method?: string; url: string; copySource: string | null }[] = [];
    const fetchImpl: typeof fetch = async (url, init) => {
      calls.push({
        method: init?.method,
        url: String(url),
        copySource: new Headers(init?.headers).get('x-amz-copy-source'),
      });
      if (init?.method === 'PUT') return new Response(null);
      if (init?.method === 'HEAD')
        return new Response(null, { headers: { 'content-length': String(PDF.byteLength) } });
      return new Response(PDF);
    };
    expect(await new S3R2DocumentStore(config, fetchImpl).importObject(input)).toEqual({
      status: 'verified',
      candidateKey: input.candidateKey,
      detectedMediaType: 'application/pdf',
      sizeBytes: PDF.byteLength,
      checksumSha256: sha256Hex(PDF),
    });
    expect(calls.map((call) => call.method)).toEqual(['PUT', 'HEAD', 'GET']);
    // The source is only named as the copy source; every request goes to the copy.
    expect(calls[0]?.copySource).toBe('/docs/orders/o1/passport.pdf');
    expect(
      calls.every((call) => call.url.endsWith('/docs/workspaces/w1/candidate/w1/legacy-f1')),
    ).toBe(true);
  });

  it('reads a source in another bucket, writing only to its own', async () => {
    const calls: { url: string; copySource: string | null }[] = [];
    const fetchImpl: typeof fetch = async (url, init) => {
      calls.push({
        url: String(url),
        copySource: new Headers(init?.headers).get('x-amz-copy-source'),
      });
      if (init?.method === 'PUT') return new Response(null);
      if (init?.method === 'HEAD')
        return new Response(null, { headers: { 'content-length': String(PDF.byteLength) } });
      return new Response(PDF);
    };
    expect(
      await new S3R2DocumentStore(config, fetchImpl).importObject({
        ...input,
        sourceKey: 'lead-1/photo.jpg',
        sourceBucket: 'mobility-ids',
      }),
    ).toMatchObject({ status: 'verified' });
    expect(calls[0]?.copySource).toBe('/mobility-ids/lead-1/photo.jpg');
    expect(calls.every((call) => call.url.includes('/docs/workspaces/w1/'))).toBe(true);
  });

  it('reports a missing source, an oversized copy and a foreign signature', async () => {
    const missing: typeof fetch = async () => new Response(null, { status: 404 });
    expect(await new S3R2DocumentStore(config, missing).importObject(input)).toEqual({
      status: 'rejected',
      reason: 'source_missing',
    });
    const serving =
      (bytes: Uint8Array): typeof fetch =>
      async (_url, init) => {
        if (init?.method === 'PUT') return new Response(null);
        if (init?.method === 'HEAD')
          return new Response(null, { headers: { 'content-length': String(bytes.byteLength) } });
        return new Response(bytes);
      };
    expect(
      await new S3R2DocumentStore(config, serving(PDF)).importObject({ ...input, maxBytes: 4 }),
    ).toEqual({ status: 'rejected', reason: 'too_large' });
    expect(await new S3R2DocumentStore(config, serving(HTML)).importObject(input)).toEqual({
      status: 'rejected',
      reason: 'unsupported_signature',
    });
  });

  it.each([
    'workspaces/w2/candidate/x',
    '../orders/o1/a.pdf',
    'orders//a.pdf',
    'orders\\a.pdf',
    '',
  ])('never reads %s', async (sourceKey) => {
    const request = vi.fn<typeof fetch>();
    await expect(
      new S3R2DocumentStore(config, request).importObject({ ...input, sourceKey }),
    ).rejects.toThrow('r2_import_key_invalid');
    expect(request).not.toHaveBeenCalled();
  });
});

describe('S3R2DocumentStore download links', () => {
  const link = {
    workspaceId: 'w1',
    objectKey: 'candidate/c1',
    fileName: 'passport-abc.pdf',
    contentType: 'application/pdf' as const,
    expiresInSeconds: 120,
  };

  it('downloads as an opaque attachment by default', async () => {
    const { url } = await new S3R2DocumentStore(config).issueDownload(link);
    const query = new URL(url).searchParams;
    expect(query.get('response-content-disposition')).toBe(
      'attachment; filename="passport-abc.pdf"',
    );
    expect(query.get('response-content-type')).toBe('application/octet-stream');
  });

  it('views inline as the verified type', async () => {
    const { url } = await new S3R2DocumentStore(config).issueDownload({
      ...link,
      disposition: 'inline',
    });
    const query = new URL(url).searchParams;
    expect(query.get('response-content-disposition')).toBe('inline; filename="passport-abc.pdf"');
    expect(query.get('response-content-type')).toBe('application/pdf');
  });
});

describe('InMemoryR2DocumentStore.importObject', () => {
  it('copies and verifies, leaving the source untouched', async () => {
    const store = new InMemoryR2DocumentStore();
    store.putObject('orders/o1/sim-photo.jpg', JPEG);
    const result = await store.importObject({
      workspaceId: 'w1',
      sourceKey: 'orders/o1/sim-photo.jpg',
      candidateKey: 'candidate/w1/legacy-f1',
      maxBytes: 1024,
    });
    expect(result).toEqual({
      status: 'verified',
      candidateKey: 'candidate/w1/legacy-f1',
      detectedMediaType: 'image/jpeg',
      sizeBytes: JPEG.byteLength,
      checksumSha256: sha256Hex(JPEG),
    });
    expect(store.getObject('candidate/w1/legacy-f1')).toEqual(JPEG);
    expect(store.getObject('orders/o1/sim-photo.jpg')).toEqual(JPEG);
    await expect(
      store.importObject({
        workspaceId: 'w1',
        sourceKey: 'workspaces/w2/candidate/x',
        candidateKey: 'candidate/w1/legacy-f2',
        maxBytes: 1024,
      }),
    ).rejects.toThrow('r2_import_key_invalid');
  });
});

describe('detectDocumentType', () => {
  it('recognises PDF/JPEG/PNG by signature, ignoring declared type', () => {
    expect(detectDocumentType(PDF)).toBe('application/pdf');
    expect(detectDocumentType(JPEG)).toBe('image/jpeg');
    expect(detectDocumentType(PNG)).toBe('image/png');
  });

  it('rejects anything else', () => {
    expect(detectDocumentType(HTML)).toBeUndefined();
    expect(detectDocumentType(new Uint8Array())).toBeUndefined();
  });

  const ascii = (text: string) => Uint8Array.from(text, (char) => char.charCodeAt(0));
  const bytes = (...parts: (number[] | Uint8Array)[]) =>
    Uint8Array.from(parts.flatMap((part) => Array.from(part)));

  /** A stored (uncompressed) ZIP with these entry names, as Office writes them. */
  const zip = (names: string[]) => {
    const locals: number[] = [];
    const central: number[] = [];
    const le = (value: number, size: number) =>
      Array.from({ length: size }, (_, n) => (value >>> (8 * n)) & 0xff);
    for (const name of names) {
      const offset = locals.length;
      const nameBytes = Array.from(ascii(name));
      const body = Array.from(ascii('<x/>'));
      locals.push(...le(0x04034b50, 4), ...le(20, 2), 0, 0, 0, 0, ...le(0, 8));
      locals.push(...le(body.length, 4), ...le(body.length, 4), ...le(nameBytes.length, 2));
      locals.push(0, 0, ...nameBytes, ...body);
      central.push(...le(0x02014b50, 4), ...le(20, 2), ...le(20, 2), ...le(0, 12));
      central.push(...le(body.length, 4), ...le(body.length, 4), ...le(nameBytes.length, 2));
      central.push(...le(0, 8), ...le(0, 4), ...le(offset, 4), ...nameBytes);
    }
    const end = [
      ...le(0x06054b50, 4),
      ...le(0, 4),
      ...le(names.length, 2),
      ...le(names.length, 2),
      ...le(central.length, 4),
      ...le(locals.length, 4),
      0,
      0,
    ];
    return Uint8Array.from([...locals, ...central, ...end]);
  };

  /** A 512-byte-sector OLE2 compound file whose directory holds one stream. */
  const compoundFile = (stream: string) => {
    const file = new Uint8Array(512 * 3);
    const view = new DataView(file.buffer);
    file.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    view.setUint16(0x1a, 3, true);
    view.setUint16(0x1c, 0xfffe, true);
    view.setUint16(0x1e, 9, true);
    view.setUint32(0x2c, 1, true); // one FAT sector
    view.setUint32(0x30, 1, true); // the directory starts at sector 1
    view.setUint32(0x44, 0xfffffffe, true); // no DIFAT chain
    for (let n = 0; n < 109; n += 1) view.setUint32(0x4c + n * 4, 0xffffffff, true);
    view.setUint32(0x4c, 0, true); // the FAT is sector 0
    const fat = 512;
    for (let n = 0; n < 128; n += 1) view.setUint32(fat + n * 4, 0xffffffff, true);
    view.setUint32(fat, 0xfffffffd, true);
    view.setUint32(fat + 4, 0xfffffffe, true);
    const entry = (at: number, name: string, type: number) => {
      const encoded = new TextEncoder().encode(name);
      for (let n = 0; n < encoded.length; n += 1) view.setUint16(at + n * 2, encoded[n] ?? 0, true);
      view.setUint16(at + 0x40, (name.length + 1) * 2, true);
      file[at + 0x42] = type;
    };
    entry(1024, 'Root Entry', 5);
    entry(1024 + 128, stream, 2);
    return file;
  };

  it('recognises a CV: a DOCX by its package parts, a DOC by its WordDocument stream', () => {
    const docx = zip(['[Content_Types].xml', '_rels/.rels', 'word/document.xml']);
    expect(detectDocumentType(docx)).toBe(
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );
    expect(detectDocumentType(compoundFile('WordDocument'))).toBe('application/msword');
  });

  it("refuses other Office files and lookalikes that share Word's signatures", () => {
    // An XLSX and a PPTX are ZIPs too.
    expect(detectDocumentType(zip(['[Content_Types].xml', 'xl/workbook.xml']))).toBeUndefined();
    expect(
      detectDocumentType(zip(['[Content_Types].xml', 'ppt/presentation.xml'])),
    ).toBeUndefined();
    // A ZIP that only mentions the Word part in a file's contents or a comment.
    const mention = bytes(
      [0x50, 0x4b, 0x03, 0x04],
      ascii('....[Content_Types].xml....word/document.xml'),
    );
    expect(detectDocumentType(mention)).toBeUndefined();
    // A ZIP with the Word part but no package content types is not a DOCX.
    expect(detectDocumentType(zip(['word/document.xml']))).toBeUndefined();
    // XLS and PPT are OLE2 compound files without a WordDocument stream.
    expect(detectDocumentType(compoundFile('Workbook'))).toBeUndefined();
    expect(detectDocumentType(compoundFile('PowerPoint Document'))).toBeUndefined();
    // A bare OLE2 header with nothing behind it.
    expect(
      detectDocumentType(bytes([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], [0, 0, 0, 0])),
    ).toBeUndefined();
  });

  it('recognises a voice note: MP3, M4A, WAV and Ogg', () => {
    expect(detectDocumentType(bytes(ascii('ID3'), [4, 0, 0, 0]))).toBe('audio/mpeg');
    expect(detectDocumentType(bytes([0xff, 0xfb, 0x90, 0x64]))).toBe('audio/mpeg');
    expect(detectDocumentType(bytes([0, 0, 0, 0x20], ascii('ftypM4A '), [0, 0]))).toBe('audio/mp4');
    expect(detectDocumentType(bytes(ascii('RIFF'), [0, 0, 0, 0], ascii('WAVEfmt ')))).toBe(
      'audio/wav',
    );
    expect(detectDocumentType(bytes(ascii('OggS'), [0, 2]))).toBe('audio/ogg');
  });

  it('takes an M4A whose audio brand is only among the compatible brands', () => {
    // YouTube-style audio: major brand "dash", compatible "iso6" and "mp41".
    expect(
      detectDocumentType(
        bytes([0, 0, 0, 0x18], ascii('ftypdash'), [0, 0, 0, 0], ascii('iso6mp41')),
      ),
    ).toBe('audio/mp4');
    expect(
      detectDocumentType(
        bytes([0, 0, 0, 0x18], ascii('ftypXYZ1'), [0, 0, 0, 0], ascii('abcdM4A ')),
      ),
    ).toBe('audio/mp4');
    // A brand past the end of the ftyp box does not count.
    expect(
      detectDocumentType(
        bytes([0, 0, 0, 0x14], ascii('ftypqt  '), [0, 0, 0, 0], ascii('qt  M4A ')),
      ),
    ).toBeUndefined();
  });

  it('does not take AAC (ADTS) or an unknown MP4 brand for a voice note', () => {
    expect(detectDocumentType(bytes([0xff, 0xf1, 0x50, 0x80]))).toBeUndefined();
    expect(detectDocumentType(bytes([0, 0, 0, 0x20], ascii('ftypqt  '), [0, 0]))).toBeUndefined();
  });

  it('still tells WebP from WAV, both RIFF files', () => {
    expect(detectDocumentType(bytes(ascii('RIFF'), [0, 0, 0, 0], ascii('WEBPVP8 ')))).toBe(
      'image/webp',
    );
  });
});

describe('InMemoryR2DocumentStore.verifyUpload', () => {
  const base = {
    workspaceId: 'w1',
    stagingKey: 'staging/abc',
    candidateKey: 'candidate/xyz',
    maxBytes: 1024,
  };

  it('verifies a well-formed staged object against its checksum', async () => {
    const store = new InMemoryR2DocumentStore();
    store.putStagingObject(base.stagingKey, PDF);
    const result = await store.verifyUpload({ ...base, expectedChecksumSha256: sha256Hex(PDF) });
    expect(result.status).toBe('verified');
    if (result.status !== 'verified') throw new Error('unreachable');
    expect(result.detectedMediaType).toBe('application/pdf');
    expect(result.sizeBytes).toBe(PDF.byteLength);
    expect(result.checksumSha256).toBe(sha256Hex(PDF));
    // The verified candidate object exists and equals the staged bytes.
    expect(store.getObject(result.candidateKey)).toEqual(PDF);
  });

  it('rejects a mislabelled type by signature (declared PDF, bytes are HTML)', async () => {
    const store = new InMemoryR2DocumentStore();
    store.putStagingObject(base.stagingKey, HTML);
    const result = await store.verifyUpload({ ...base, expectedChecksumSha256: sha256Hex(HTML) });
    expect(result).toEqual({ status: 'rejected', reason: 'unsupported_signature' });
  });

  it('rejects an oversize object', async () => {
    const store = new InMemoryR2DocumentStore();
    const big = new Uint8Array(2048);
    big.set(PNG);
    store.putStagingObject(base.stagingKey, big);
    const result = await store.verifyUpload({ ...base, expectedChecksumSha256: sha256Hex(big) });
    expect(result).toEqual({ status: 'rejected', reason: 'too_large' });
  });

  it('rejects a checksum mismatch', async () => {
    const store = new InMemoryR2DocumentStore();
    store.putStagingObject(base.stagingKey, PNG);
    const result = await store.verifyUpload({ ...base, expectedChecksumSha256: sha256Hex(PDF) });
    expect(result).toEqual({ status: 'rejected', reason: 'checksum_mismatch' });
  });

  it('rejects when staging is missing', async () => {
    const store = new InMemoryR2DocumentStore();
    const result = await store.verifyUpload({ ...base, expectedChecksumSha256: sha256Hex(PDF) });
    expect(result).toEqual({ status: 'rejected', reason: 'staging_missing' });
  });

  it('freezes the verified bytes: swapping staging after the copy cannot change the candidate', async () => {
    const store = new InMemoryR2DocumentStore();
    store.putStagingObject(base.stagingKey, PDF);
    const result = await store.verifyUpload({ ...base, expectedChecksumSha256: sha256Hex(PDF) });
    expect(result.status).toBe('verified');
    if (result.status !== 'verified') throw new Error('unreachable');

    // Attacker overwrites the staging object with malicious bytes after the check.
    store.overwriteStaging(base.stagingKey, HTML);

    // The candidate — the object that becomes available and is served — is unchanged.
    const served = store.getObject(result.candidateKey);
    expect(served).toEqual(PDF);
    expect(sha256Hex(served ?? new Uint8Array())).toBe(result.checksumSha256);
  });
});

describe('presignUrl (SigV4 query signing)', () => {
  const now = new Date('2026-09-20T12:00:00.000Z');

  it('produces a deterministic, fully-signed URL with the expected structure', () => {
    const url = presignUrl(config, { method: 'GET', key: 'a/b.pdf', expiresInSeconds: 120, now });
    expect(url).toContain('https://acct.r2.cloudflarestorage.com/docs/a/b.pdf?');
    expect(url).toContain('X-Amz-Algorithm=AWS4-HMAC-SHA256');
    expect(url).toContain('X-Amz-Expires=120');
    expect(url).toContain('X-Amz-SignedHeaders=host');
    expect(url).toMatch(/X-Amz-Signature=[0-9a-f]{64}$/);
    // Same inputs → same signature (deterministic).
    expect(presignUrl(config, { method: 'GET', key: 'a/b.pdf', expiresInSeconds: 120, now })).toBe(
      url,
    );
    // A different key changes the signature.
    expect(
      presignUrl(config, { method: 'GET', key: 'a/c.pdf', expiresInSeconds: 120, now }),
    ).not.toBe(url);
  });

  // Supabase Storage serves S3 under a path; the signature must cover it.
  const supabase: R2Config = {
    ...config,
    endpoint: 'https://ref.storage.supabase.co/storage/v1/s3',
    region: 'ap-south-1',
  };

  it('signs an endpoint path as part of the request path (Supabase Storage)', () => {
    const url = presignUrl(supabase, { method: 'GET', key: 'a/b.pdf', expiresInSeconds: 120, now });
    expect(url.startsWith('https://ref.storage.supabase.co/storage/v1/s3/docs/a/b.pdf?')).toBe(
      true,
    );

    // Recompute SigV4 by hand over the full path, from the URL's own query.
    const parsed = new URL(url);
    const signature = parsed.searchParams.get('X-Amz-Signature');
    parsed.searchParams.delete('X-Amz-Signature');
    const query = [...parsed.searchParams.entries()]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
      .join('&');
    const canonicalRequest = [
      'GET',
      '/storage/v1/s3/docs/a/b.pdf',
      query,
      'host:ref.storage.supabase.co\n',
      'host',
      'UNSIGNED-PAYLOAD',
    ].join('\n');
    const sha = (data: string) => createHash('sha256').update(data).digest('hex');
    const mac = (key: Buffer | string, data: string) =>
      createHmac('sha256', key).update(data).digest();
    const scope = '20260920/ap-south-1/s3/aws4_request';
    const stringToSign = [
      'AWS4-HMAC-SHA256',
      '20260920T120000Z',
      scope,
      sha(canonicalRequest),
    ].join('\n');
    let key: Buffer = mac(`AWS4${supabase.secretAccessKey}`, '20260920');
    for (const part of ['ap-south-1', 's3', 'aws4_request']) key = mac(key, part);
    expect(signature).toBe(mac(key, stringToSign).toString('hex'));

    // A trailing slash on the endpoint is the same endpoint.
    expect(
      presignUrl(
        { ...supabase, endpoint: `${supabase.endpoint}/` },
        { method: 'GET', key: 'a/b.pdf', expiresInSeconds: 120, now },
      ),
    ).toBe(url);
  });

  it('sends header-signed requests to the endpoint path too', async () => {
    const request = vi.fn<typeof fetch>(async () => new Response(null, { status: 204 }));
    await new S3R2DocumentStore(supabase, request).deleteObject({
      workspaceId: 'w1',
      bucket: 'docs',
      objectKey: 'original/a.pdf',
    });
    const [url, init] = request.mock.calls[0] ?? [];
    expect(String(url)).toBe(
      'https://ref.storage.supabase.co/storage/v1/s3/docs/workspaces/w1/original/a.pdf',
    );
    expect(new Headers(init?.headers).get('host')).toBe('ref.storage.supabase.co');
  });
});

describe('S3R2DocumentStore copies into another bucket', () => {
  const storage: R2Config = {
    ...config,
    endpoint: 'https://ref.storage.supabase.co/storage/v1/s3',
    region: 'ap-south-1',
  };

  it('copies a scoped object to an exact key in the other bucket, server side', async () => {
    const request = vi.fn<typeof fetch>(async () => new Response(null, { status: 200 }));
    await new S3R2DocumentStore(storage, request).copyToBucket({
      workspaceId: 'w1',
      objectKey: 'candidate/c1',
      destinationBucket: 'mobility-ids',
      destinationKey: 'lead-1/file-1.jpg',
    });
    const [url, init] = request.mock.calls[0]!;
    expect(String(url)).toBe(
      'https://ref.storage.supabase.co/storage/v1/s3/mobility-ids/lead-1/file-1.jpg',
    );
    expect(init?.method).toBe('PUT');
    expect(new Headers(init?.headers).get('x-amz-copy-source')).toBe(
      '/docs/workspaces/w1/candidate/c1',
    );
  });

  it('deletes such a copy by its exact key, a missing one included', async () => {
    for (const status of [204, 404]) {
      const request = vi.fn<typeof fetch>(async () => new Response(null, { status }));
      await new S3R2DocumentStore(storage, request).deleteFromBucket({
        bucket: 'mobility-ids',
        key: 'lead-1/file-1.jpg',
      });
      const [url, init] = request.mock.calls[0]!;
      expect(String(url)).toBe(
        'https://ref.storage.supabase.co/storage/v1/s3/mobility-ids/lead-1/file-1.jpg',
      );
      expect(init?.method).toBe('DELETE');
    }
    const failing: typeof fetch = async () => new Response('boom', { status: 500 });
    await expect(
      new S3R2DocumentStore(storage, failing).deleteFromBucket({
        bucket: 'mobility-ids',
        key: 'lead-1/file-1.jpg',
      }),
    ).rejects.toThrow('r2_bucket_delete_failed');
  });

  it('never addresses the documents bucket or a key that climbs out', async () => {
    const request = vi.fn<typeof fetch>(async () => new Response(null, { status: 204 }));
    const store = new S3R2DocumentStore(storage, request);
    await expect(store.deleteFromBucket({ bucket: 'docs', key: 'a/b.jpg' })).rejects.toThrow(
      'r2_copy_same_bucket',
    );
    await expect(
      store.copyToBucket({
        workspaceId: 'w1',
        objectKey: 'candidate/c1',
        destinationBucket: 'docs',
        destinationKey: 'a/b.jpg',
      }),
    ).rejects.toThrow('r2_copy_same_bucket');
    for (const key of ['../b.jpg', 'a//b.jpg', 'a\\b.jpg', 'a/./b.jpg']) {
      await expect(store.deleteFromBucket({ bucket: 'mobility-ids', key })).rejects.toThrow(
        'r2_copy_key_invalid',
      );
    }
    expect(request).not.toHaveBeenCalled();
  });
});

describe('Ask AI attachments: WebP, unsigned text and bounded reads', () => {
  const WEBP = new Uint8Array([
    0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38,
  ]);
  const WAVE = new Uint8Array([
    0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x41, 0x56, 0x45, 0x66, 0x6d, 0x74,
  ]);
  const TEXT = new TextEncoder().encode('Order MS-101: please change the delivery address.');
  const base = {
    workspaceId: 'w1',
    stagingKey: 'ai-attachments/abc/upload',
    candidateKey: 'ai-attachments/abc/file',
    maxBytes: 1024,
  };

  it('recognises WebP by its RIFF container and WEBP form; a WAVE is audio, never an image', () => {
    expect(detectDocumentType(WEBP)).toBe('image/webp');
    // A voice note's type since hiring; Ask AI's kind check still refuses it.
    expect(detectDocumentType(WAVE)).toBe('audio/wav');
    expect(detectDocumentType(WEBP.slice(0, 11))).toBeUndefined();
    // The document checks are unchanged.
    expect(detectDocumentType(PDF)).toBe('application/pdf');
    expect(detectDocumentType(JPEG)).toBe('image/jpeg');
    expect(detectDocumentType(PNG)).toBe('image/png');
  });

  it('verifies an unsigned text upload by size and checksum, reporting no signature', async () => {
    const store = new InMemoryR2DocumentStore();
    store.putStagingObject(base.stagingKey, TEXT);
    expect(
      await store.verifyAttachmentUpload({ ...base, expectedChecksumSha256: sha256Hex(TEXT) }),
    ).toEqual({
      status: 'verified',
      candidateKey: base.candidateKey,
      detectedMediaType: undefined,
      sizeBytes: TEXT.byteLength,
      checksumSha256: sha256Hex(TEXT),
    });
    expect(
      await store.verifyAttachmentUpload({ ...base, expectedChecksumSha256: sha256Hex(PNG) }),
    ).toEqual({ status: 'rejected', reason: 'checksum_mismatch' });
    expect(
      await store.verifyAttachmentUpload({
        ...base,
        maxBytes: 4,
        expectedChecksumSha256: sha256Hex(TEXT),
      }),
    ).toEqual({ status: 'rejected', reason: 'too_large' });
    // verifyUpload still refuses the same bytes for a document.
    expect(await store.verifyUpload({ ...base, expectedChecksumSha256: sha256Hex(TEXT) })).toEqual({
      status: 'rejected',
      reason: 'unsupported_signature',
    });
  });

  it('reads an object only within the caller’s bound (in memory)', async () => {
    const store = new InMemoryR2DocumentStore();
    store.putObject('ai-attachments/abc/file', PNG);
    expect(
      await store.readObject({
        workspaceId: 'w1',
        objectKey: 'ai-attachments/abc/file',
        maxBytes: 9,
      }),
    ).toEqual({ status: 'read', bytes: PNG });
    expect(
      await store.readObject({
        workspaceId: 'w1',
        objectKey: 'ai-attachments/abc/file',
        maxBytes: 8,
      }),
    ).toEqual({ status: 'too_large' });
    expect(
      await store.readObject({
        workspaceId: 'w1',
        objectKey: 'ai-attachments/x/file',
        maxBytes: 8,
      }),
    ).toEqual({ status: 'missing' });
  });

  it('verifies an unsigned candidate over S3 and reports a WebP signature', async () => {
    let bytes: Uint8Array = TEXT;
    const fetchImpl: typeof fetch = async (_url, init) => {
      if (init?.method === 'PUT') return new Response(null);
      if (init?.method === 'HEAD')
        return new Response(null, { headers: { 'content-length': String(bytes.byteLength) } });
      return new Response(bytes);
    };
    const store = new S3R2DocumentStore(config, fetchImpl);
    expect(
      await store.verifyAttachmentUpload({ ...base, expectedChecksumSha256: sha256Hex(TEXT) }),
    ).toMatchObject({ status: 'verified', detectedMediaType: undefined, sizeBytes: TEXT.length });
    bytes = WEBP;
    expect(
      await store.verifyAttachmentUpload({ ...base, expectedChecksumSha256: sha256Hex(WEBP) }),
    ).toMatchObject({ status: 'verified', detectedMediaType: 'image/webp' });
    expect(
      await store.verifyAttachmentUpload({ ...base, expectedChecksumSha256: sha256Hex(PNG) }),
    ).toEqual({ status: 'rejected', reason: 'checksum_mismatch' });
  });

  it('reads a scoped object over S3, refusing a declared or streamed body over the bound', async () => {
    const urls: string[] = [];
    let response = (): Response => new Response(PNG, { headers: { 'content-length': '9' } });
    const fetchImpl: typeof fetch = async (url, init) => {
      urls.push(`${init?.method} ${String(url)}`);
      return response();
    };
    const store = new S3R2DocumentStore(config, fetchImpl);
    const input = { workspaceId: 'w1', objectKey: 'ai-attachments/abc/file', maxBytes: 9 };
    expect(await store.readObject(input)).toEqual({ status: 'read', bytes: PNG });
    expect(urls[0]).toBe(
      'GET https://acct.r2.cloudflarestorage.com/docs/workspaces/w1/ai-attachments/abc/file',
    );
    expect(await store.readObject({ ...input, maxBytes: 8 })).toEqual({ status: 'too_large' });

    let cancelled = false;
    response = () =>
      new Response(
        new ReadableStream<Uint8Array>({
          pull(controller) {
            controller.enqueue(new Uint8Array(6));
          },
          cancel() {
            cancelled = true;
          },
        }),
      );
    expect(await store.readObject({ ...input, maxBytes: 10 })).toEqual({ status: 'too_large' });
    expect(cancelled).toBe(true);

    response = () => new Response('missing', { status: 404 });
    expect(await store.readObject(input)).toEqual({ status: 'missing' });
    response = () => new Response('private provider details', { status: 500 });
    await expect(store.readObject(input)).rejects.toThrow('r2 read failed: 500');
    await expect(store.readObject({ ...input, objectKey: '../other' })).rejects.toThrow(
      'r2_read_key_invalid',
    );
  });
});

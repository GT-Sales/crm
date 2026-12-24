import { createServer, request as httpRequest, type Server } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';

import {
  OutgoingRequestError,
  isPublicAddress,
  postJson,
  type OutgoingRequestOptions,
} from './outgoing-request';

let server: Server | undefined;
afterEach(() => {
  server?.closeAllConnections();
  server?.close();
  server = undefined;
});

/** A local http server standing in for the app, reached through the real lookup hook. */
async function listen(handler: Parameters<typeof createServer>[1]): Promise<number> {
  server = createServer(handler!);
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('expected TCP server');
  return address.port;
}

const resolvesTo =
  (...addresses: string[]): NonNullable<OutgoingRequestOptions['lookup']> =>
  (_hostname, _options, callback) =>
    callback(
      null,
      addresses.map((address) => ({ address, family: address.includes(':') ? 6 : 4 })),
    );

const local: OutgoingRequestOptions = {
  request: httpRequest,
  lookup: resolvesTo('127.0.0.1'),
  addressAllowed: () => true,
};

const failureOf = (promise: Promise<unknown>) =>
  promise.then(
    () => undefined,
    (error: unknown) =>
      error instanceof OutgoingRequestError
        ? { code: error.code, mayHaveArrived: error.mayHaveArrived }
        : error,
  );

describe('isPublicAddress', () => {
  it.each(['8.8.8.8', '160.79.104.10', '2607:6bc0::10'])('allows %s', (address) => {
    expect(isPublicAddress(address)).toBe(true);
  });
  it.each([
    '0.0.0.0',
    '10.1.2.3',
    '100.100.0.1',
    '127.0.0.1',
    '169.254.169.254',
    '172.20.0.1',
    '192.168.1.1',
    '224.0.0.1',
    '255.255.255.255',
    '::',
    '::1',
    '::ffff:10.0.0.1',
    '::ffff:8.8.8.8',
    '64:ff9b::a00:1',
    'fd12::1',
    'fe80::1',
    '2001:db8::1',
    '2002:a00:1::',
    'not-an-address',
  ])('refuses %s', (address) => {
    expect(isPublicAddress(address)).toBe(false);
  });
});

describe('postJson', () => {
  it('posts the body with its headers and answers the status alone', async () => {
    let seen: { method?: string; headers: Record<string, unknown>; body: string } | undefined;
    const port = await listen((req, res) => {
      let body = '';
      req.on('data', (chunk: Buffer) => (body += chunk.toString()));
      req.on('end', () => {
        seen = { ...(req.method ? { method: req.method } : {}), headers: req.headers, body };
        res.writeHead(202).end('secret words of the app');
      });
    });
    const answer = await postJson(
      {
        url: `http://hooks.example.test:${port}/in`,
        headers: { Authorization: 'Bearer k' },
        body: '{"name":"Zoë"}',
      },
      local,
    );
    expect(answer).toEqual({ status: 202 });
    expect(seen).toMatchObject({
      method: 'POST',
      body: '{"name":"Zoë"}',
      headers: { authorization: 'Bearer k', 'content-type': 'application/json' },
    });
  });

  it('does not follow a redirect, and reads Retry-After', async () => {
    let hits = 0;
    const port = await listen((_req, res) => {
      hits += 1;
      res.writeHead(hits === 1 ? 302 : 429, { location: '/elsewhere', 'retry-after': '120' }).end();
    });
    const send = () =>
      postJson({ url: `http://hooks.example.test:${port}/`, headers: {}, body: '{}' }, local);
    expect(await send()).toEqual({ status: 302, retryAfterSeconds: 120 });
    expect(hits).toBe(1);
    expect(await send()).toEqual({ status: 429, retryAfterSeconds: 120 });
  });

  it('refuses plain http and private addresses, written or looked up, before connecting', async () => {
    const refused = { code: 'address_refused', mayHaveArrived: false };
    const post = (url: string, options?: OutgoingRequestOptions) =>
      failureOf(postJson({ url, headers: {}, body: '{}' }, options));
    expect(await post('http://example.com/')).toEqual(refused);
    expect(await post('https://127.0.0.1/')).toEqual(refused);
    // Other ways to write 127.0.0.1, which the URL parser turns into it.
    expect(await post('https://2130706433/')).toEqual(refused);
    expect(await post('https://0x7f.1/')).toEqual(refused);
    expect(await post('https://[::1]/')).toEqual(refused);
    expect(await post('https://[::ffff:169.254.169.254]/')).toEqual(refused);
    // One private answer among public ones refuses the name.
    expect(
      await post('https://sneaky.example.test/', { lookup: resolvesTo('8.8.8.8', '10.0.0.5') }),
    ).toEqual(refused);
  });

  it('says when a name does not exist, asking the real resolver', async () => {
    expect(
      await failureOf(postJson({ url: 'https://nowhere.invalid/', headers: {}, body: '{}' })),
    ).toEqual({ code: 'address_not_found', mayHaveArrived: false });
  });

  it('gives up on an app that does not answer, saying it may have arrived', async () => {
    const port = await listen(() => {});
    expect(
      await failureOf(
        postJson(
          { url: `http://hooks.example.test:${port}/`, headers: {}, body: '{}' },
          { ...local, timeoutMs: 100 },
        ),
      ),
    ).toEqual({ code: 'timeout', mayHaveArrived: true });
  });

  it('stops when the caller does', async () => {
    const port = await listen(() => {});
    const controller = new AbortController();
    const sent = failureOf(
      postJson(
        {
          url: `http://hooks.example.test:${port}/`,
          headers: {},
          body: '{}',
          signal: controller.signal,
        },
        local,
      ),
    );
    setTimeout(() => controller.abort(), 50);
    expect(await sent).toMatchObject({ code: 'timeout' });
  });
});

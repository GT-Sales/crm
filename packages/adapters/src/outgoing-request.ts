import { lookup as dnsLookup, type LookupAddress, type LookupAllOptions } from 'node:dns';
import { request as httpsRequest, type RequestOptions } from 'node:https';
import type { ClientRequest, IncomingMessage } from 'node:http';
import { BlockList, isIP, type LookupFunction } from 'node:net';

/**
 * A POST to a web address a member of the staff typed. Such an address may
 * point back at our own network (a private service, the host's metadata), so
 * the connection is made only to a public address, checked on the very lookup
 * the socket uses: a name that answers differently the second time gains
 * nothing. Only https, no redirect is followed, and the answer's body is
 * never read: the caller learns the status alone.
 */

const blocked = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  blocked.addSubnet(network, prefix, 'ipv4');
}
// Only 2000::/3 is public IPv6; inside it, the ranges that wrap an IPv4
// address or are reserved are refused too.
const publicV6 = new BlockList();
publicV6.addSubnet('2000::', 3, 'ipv6');
for (const [network, prefix] of [
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['3fff::', 20],
] as const) {
  blocked.addSubnet(network, prefix, 'ipv6');
}

/** Whether `address` is an IP address on the public internet. */
export function isPublicAddress(address: string): boolean {
  switch (isIP(address)) {
    case 4:
      return !blocked.check(address, 'ipv4');
    case 6:
      return publicV6.check(address, 'ipv6') && !blocked.check(address, 'ipv6');
    default:
      return false;
  }
}

export type OutgoingRequestFailure =
  'address_refused' | 'address_not_found' | 'connection_failed' | 'timeout';

/** The request got no answer. `mayHaveArrived`: it was sent, so the app may have acted on it. */
export class OutgoingRequestError extends Error {
  constructor(
    readonly code: OutgoingRequestFailure,
    readonly mayHaveArrived: boolean,
  ) {
    super(code);
    this.name = 'OutgoingRequestError';
  }
}

export interface OutgoingRequest {
  url: string;
  headers: Readonly<Record<string, string>>;
  body: string;
  signal?: AbortSignal;
}

export interface OutgoingResponse {
  status: number;
  /** The answer's `Retry-After`, in seconds, when it gives one. */
  retryAfterSeconds?: number;
}

export interface OutgoingRequestOptions {
  timeoutMs?: number;
  /** Tests only: the resolver, the address rule and the transport. */
  lookup?: (
    hostname: string,
    options: LookupAllOptions,
    callback: (error: Error | null, addresses: LookupAddress[]) => void,
  ) => void;
  addressAllowed?: (address: string) => boolean;
  request?: (
    url: URL,
    options: RequestOptions,
    onResponse: (response: IncomingMessage) => void,
  ) => ClientRequest;
}

function retryAfterSeconds(header: string | undefined): number | undefined {
  if (header === undefined) return undefined;
  if (/^\d{1,7}$/.test(header.trim())) return Number(header);
  const at = Date.parse(header);
  return Number.isNaN(at) ? undefined : Math.max(0, Math.ceil((at - Date.now()) / 1000));
}

/** Posts `body` as JSON; resolves with the status whatever it is, rejects with an `OutgoingRequestError`. */
export function postJson(
  input: OutgoingRequest,
  options: OutgoingRequestOptions = {},
): Promise<OutgoingResponse> {
  const allowed = options.addressAllowed ?? isPublicAddress;
  const resolve = options.lookup ?? dnsLookup;
  const url = new URL(input.url);
  const host = url.hostname.replace(/^\[|\]$/g, '');
  // An address written as numbers is never looked up, so it is checked here.
  if ((url.protocol !== 'https:' && !options.request) || (isIP(host) !== 0 && !allowed(host))) {
    return Promise.reject(new OutgoingRequestError('address_refused', false));
  }

  const publicLookup: LookupFunction = (hostname, lookupOptions, callback) => {
    resolve(hostname, { ...lookupOptions, all: true }, (error, found) => {
      // On an error node passes no addresses at all.
      const [first] = error ? [] : found;
      if (!first) {
        callback(new OutgoingRequestError('address_not_found', false), '', 4);
      } else if (!found.every((entry) => allowed(entry.address))) {
        callback(new OutgoingRequestError('address_refused', false), '', 4);
      } else if (lookupOptions.all) {
        callback(null, found);
      } else {
        callback(null, first.address, first.family);
      }
    });
  };

  return new Promise((done, fail) => {
    let sent = false;
    let settled = false;
    const finish = (settle: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      input.signal?.removeEventListener('abort', onTimeout);
      settle();
      request.destroy();
    };
    const onTimeout = () => finish(() => fail(new OutgoingRequestError('timeout', sent)));
    const timer = setTimeout(onTimeout, options.timeoutMs ?? 15_000);
    const request = (options.request ?? httpsRequest)(
      url,
      {
        method: 'POST',
        headers: {
          ...input.headers,
          'Content-Type': 'application/json',
          'Content-Length': String(Buffer.byteLength(input.body)),
          'User-Agent': 'GT-Sales-CRM/1.0',
        },
        lookup: publicLookup,
        // A connection of its own: one kept open would skip the address check.
        agent: false,
      },
      (response) => {
        const retryAfter = retryAfterSeconds(response.headers['retry-after']);
        const status = response.statusCode ?? 0;
        finish(() =>
          done({
            status,
            ...(retryAfter === undefined ? {} : { retryAfterSeconds: retryAfter }),
          }),
        );
      },
    );
    request.on('finish', () => {
      sent = true;
    });
    request.on('error', (error) =>
      finish(() =>
        fail(
          error instanceof OutgoingRequestError
            ? error
            : new OutgoingRequestError('connection_failed', sent),
        ),
      ),
    );
    if (input.signal?.aborted) onTimeout();
    else input.signal?.addEventListener('abort', onTimeout, { once: true });
    request.end(input.body);
  });
}

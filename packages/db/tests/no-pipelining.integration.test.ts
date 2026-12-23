import net from 'node:net';

import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createDatabaseClient } from '../src/index.js';

// Supavisor's transaction mode loses the reply to a statement sent before the
// previous one was answered, so the runtime client must never do that. A proxy
// in front of the test database reads the client's side of the protocol and
// notes every statement that overtakes an answer.
const databaseUrl = process.env.TEST_MIGRATION_DATABASE_URL;
const WORKSPACE = '10000000-0000-4000-8000-000000000102';
const ACTOR = 'b8fbfaea-a3a8-4cfd-b609-d9d422fa7b7e';
const LATENCY_MS = 5;

/** Calls `onMessage` with each complete protocol message's type byte. */
function messageReader(startup: boolean, onMessage: (type: string) => void) {
  let buffer = Buffer.alloc(0);
  let untyped = startup;
  return (chunk: Buffer) => {
    buffer = Buffer.concat([buffer, chunk]);
    for (;;) {
      const header = untyped ? 0 : 1;
      if (buffer.length < header + 4) return;
      const length = buffer.readInt32BE(header) + header;
      if (buffer.length < length) return;
      if (!untyped) onMessage(String.fromCharCode(buffer[0]!));
      untyped = false;
      buffer = buffer.subarray(length);
    }
  };
}

describe.skipIf(!databaseUrl)('statements never overtake an answer', () => {
  let proxy: net.Server;
  let url: string;
  let overtaking = 0;
  let statements = 0;

  beforeAll(async () => {
    const target = new URL(databaseUrl!);
    const upstream = { host: target.hostname, port: Number(target.port || 5432) };
    proxy = net.createServer((client) => {
      const server = net.connect(upstream);
      let unanswered = 0;
      const fromClient = messageReader(true, (type) => {
        if (type !== 'Q' && type !== 'P') {
          if (type === 'S') unanswered += 1;
          return;
        }
        statements += 1;
        if (unanswered > 0) overtaking += 1;
        if (type === 'Q') unanswered += 1;
      });
      const fromServer = messageReader(false, (type) => {
        if (type === 'Z' && unanswered > 0) unanswered -= 1;
      });
      client.on('data', (chunk: Buffer) => {
        fromClient(chunk);
        setTimeout(() => server.writable && server.write(chunk), LATENCY_MS);
      });
      server.on('data', (chunk: Buffer) => {
        setTimeout(() => {
          fromServer(chunk);
          if (client.writable) client.write(chunk);
        }, LATENCY_MS);
      });
      for (const [from, to] of [
        [client, server],
        [server, client],
      ] as const) {
        from.on('error', () => {});
        from.on('close', () => to.destroy());
      }
    });
    await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve));
    target.hostname = '127.0.0.1';
    const address = proxy.address();
    if (address === null || typeof address === 'string') throw new Error('proxy has no port');
    target.port = String(address.port);
    url = target.toString();
  });

  afterAll(async () => {
    await new Promise((resolve) => proxy.close(resolve));
  });

  it('when a page opens on a cold pool with more requests than connections', async () => {
    const database = createDatabaseClient({
      connectionString: url,
      maxConnections: 8,
      ssl: false,
    });
    try {
      const request = async (n: number) => {
        await database.staffAccessSnapshot({ workspaceId: WORKSPACE, actorId: ACTOR });
        return database.withTenantTx({ workspaceId: WORKSPACE, actorId: ACTOR }, async (tx) => {
          const [a, b] = await Promise.all([
            tx.execute<{ n: number }>(sql.raw(`select ${n} as n`)),
            tx.execute<{ n: number }>(sql.raw(`select ${n} + 1 as n`)),
          ]);
          return [a[0]!.n, b[0]!.n];
        });
      };
      const answers = await Promise.all(Array.from({ length: 24 }, (_, n) => request(n)));
      expect(answers).toEqual(Array.from({ length: 24 }, (_, n) => [n, n + 1]));
      await database.ping(5_000);
    } finally {
      await database.close();
    }
    expect(statements).toBeGreaterThan(24 * 6);
    expect(overtaking).toBe(0);
  });
});

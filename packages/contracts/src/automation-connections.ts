import { z } from 'zod';

import { isoDateTimeSchema, requestIdSchema } from './common';

/**
 * The apps an automation may send a lead's details to (the `send_data` step):
 * a web address, how it is signed in to, and what shape the data takes. A
 * site's connections are shared by its automations, like its emails, so the
 * key is typed once. The key is stored sealed and never read back: an answer
 * says only whether there is one.
 */

/**
 * `json` posts the details as fields, which most apps (Zapier, Make, n8n, a
 * company's own API) read. `claude_routine` starts a Claude routine through
 * its API trigger, which takes one text.
 */
export const CONNECTION_FORMATS = ['json', 'claude_routine'] as const;
export const connectionFormatSchema = z.enum(CONNECTION_FORMATS);
export type ConnectionFormat = z.infer<typeof connectionFormatSchema>;

/** `bearer` sends the key as `Authorization: Bearer …`, `header` as the header the app names. */
export const CONNECTION_AUTHS = ['none', 'bearer', 'header'] as const;
export const connectionAuthSchema = z.enum(CONNECTION_AUTHS);
export type ConnectionAuth = z.infer<typeof connectionAuthSchema>;

/** Live connections one site may have. */
export const CONNECTION_MAX = 20;
/** Test sends one member may start per minute on one site. */
export const CONNECTION_TESTS_PER_MINUTE = 5;

const CLAUDE_ROUTINE_PATH = /^\/v1\/claude_code\/routines\/[A-Za-z0-9_-]{1,128}\/fire$/;

/** Headers the request sets itself, or that would change where or how it goes. */
const RESERVED_HEADERS: ReadonlySet<string> = new Set([
  'connection',
  'content-length',
  'content-type',
  'expect',
  'host',
  'idempotency-key',
  'keep-alive',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'user-agent',
]);

/** Whether `value` is an https address with no name or password in it. */
function isPlainHttps(value: string): boolean {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return url.protocol === 'https:' && url.username === '' && url.password === '';
}

export const connectionUrlSchema = z.string().trim().max(2000).refine(isPlainHttps, {
  message: 'an https address',
});

/** Whether `url` is the address of a Claude routine's API trigger. */
export function isClaudeRoutineUrl(value: string): boolean {
  if (!isPlainHttps(value)) return false;
  const url = new URL(value);
  return url.host === 'api.anthropic.com' && CLAUDE_ROUTINE_PATH.test(url.pathname);
}

const headerNameSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9-]{1,64}$/)
  .refine((name) => !RESERVED_HEADERS.has(name.toLowerCase()), { message: 'a header of its own' });

/** Printable ASCII only: anything else cannot be sent in a header. */
const secretSchema = z
  .string()
  .trim()
  .regex(/^[\x21-\x7e](?:[\x20-\x7e]{0,1998}[\x21-\x7e])?$/);

/**
 * `POST …/automation-connections` and `PUT …/automation-connections/:id`.
 * `secret` absent on an update keeps the stored key, which the server allows
 * only while the address stays on the same host: a key is never sent anywhere
 * but where it was typed for.
 */
export const saveConnectionRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    format: connectionFormatSchema,
    url: connectionUrlSchema,
    auth: connectionAuthSchema,
    headerName: headerNameSchema.nullable(),
    secret: secretSchema.optional(),
  })
  .strict()
  .superRefine((input, ctx) => {
    if ((input.auth === 'header') !== (input.headerName !== null)) {
      ctx.addIssue({ code: 'custom', message: 'a header name', path: ['headerName'] });
    }
    if (input.auth === 'none' && input.secret !== undefined) {
      ctx.addIssue({ code: 'custom', message: 'no key is used', path: ['secret'] });
    }
    if (input.format !== 'claude_routine') return;
    if (!isClaudeRoutineUrl(input.url)) {
      ctx.addIssue({ code: 'custom', message: 'a Claude routine address', path: ['url'] });
    }
    if (input.auth !== 'bearer') {
      ctx.addIssue({ code: 'custom', message: 'a routine needs its token', path: ['auth'] });
    }
  });
export type SaveConnectionRequest = z.infer<typeof saveConnectionRequestSchema>;

/** Why a send did not arrive: a code of the backend's (`http_401`, `timeout`), never the app's words. */
export const connectionErrorCodeSchema = z.string().regex(/^[a-z0-9_]{1,64}$/);

export const connectionSchema = z.object({
  id: z.uuid(),
  name: z.string().min(1).max(80),
  format: connectionFormatSchema,
  url: z.string().max(2000),
  auth: connectionAuthSchema,
  headerName: z.string().max(64).nullable(),
  hasSecret: z.boolean(),
  /** The last time something arrived there, tests included. */
  lastSentAt: isoDateTimeSchema.nullable(),
  /** The last send's failure; null once a later one arrives. */
  lastErrorCode: connectionErrorCodeSchema.nullable(),
  lastErrorAt: isoDateTimeSchema.nullable(),
});
export type Connection = z.infer<typeof connectionSchema>;

export const listConnectionsResponseSchema = z.object({
  connections: z.array(connectionSchema).max(CONNECTION_MAX),
  requestId: requestIdSchema,
});
export type ListConnectionsResponse = z.infer<typeof listConnectionsResponseSchema>;

export const connectionResponseSchema = z.object({
  connection: connectionSchema,
  requestId: requestIdSchema,
});
export type ConnectionResponse = z.infer<typeof connectionResponseSchema>;

/** `POST …/automation-connections/:id/archive`: it is no longer offered, and its key is erased. */
export const archiveConnectionResponseSchema = z.object({
  archived: z.literal(true),
  requestId: requestIdSchema,
});
export type ArchiveConnectionResponse = z.infer<typeof archiveConnectionResponseSchema>;

/** `POST …/automation-connections/:id/test`: one send with a made-up lead, and whether it arrived. */
export const testConnectionResponseSchema = z.object({
  delivered: z.boolean(),
  errorCode: connectionErrorCodeSchema.nullable(),
  requestId: requestIdSchema,
});
export type TestConnectionResponse = z.infer<typeof testConnectionResponseSchema>;

// ---------------------------------------------------------------------------
// What a step sends

/** The lead's own details a step may choose, beside its properties. */
export const SEND_DATA_CONTACT_FIELDS = ['name', 'email', 'phone'] as const;
export const SEND_DATA_MAX_FIELDS = 60;
export const SEND_DATA_NOTE_MAX = 2000;

/** The outbox job that sends one lead to one connection. */
export const SEND_DATA_JOB_TYPE = 'automation_send_data';

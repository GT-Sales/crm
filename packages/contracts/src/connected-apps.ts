import { z } from 'zod';

import { isoDateTimeSchema, requestIdSchema } from './common';

/**
 * The general connection between a site and other apps (n8n, Zapier, Make, a
 * company's own program). It has two halves that work apart:
 *
 * - signals out: a connection (`automation-connections.ts`) is told when
 *   something happens to a lead (`APP_EVENTS`), as one JSON POST;
 * - actions in: an app with a key (`gtak_…`) reads and works leads under
 *   `/api/v1/apps`, each action behind its own permission.
 *
 * Neither names an app: what an app needs beyond JSON over https is its own.
 * A sensitive property (a SIN, a date of birth) and documents never travel in
 * either half.
 */

// ---------------------------------------------------------------------------
// Signals out

export const APP_EVENTS = [
  'lead.created',
  'lead.status_changed',
  'lead.updated',
  'lead.replied',
  'lead.unsubscribed',
] as const;
export const appEventSchema = z.enum(APP_EVENTS);
export type AppEvent = z.infer<typeof appEventSchema>;

/** The outbox job that tells one connection of one event. */
export const APP_EVENT_JOB_TYPE = 'app_event';

/** Who made a change, so an app can leave its own alone. */
export const APP_EVENT_SOURCES = ['staff', 'customer', 'automation', 'app'] as const;
export const appEventSourceSchema = z.enum(APP_EVENT_SOURCES);
export type AppEventSource = z.infer<typeof appEventSourceSchema>;

// ---------------------------------------------------------------------------
// Keys and permissions

export const APP_PERMISSIONS = [
  'leads:read',
  'leads:write',
  'notes:write',
  'tasks:write',
  'emails:send',
] as const;
export const appPermissionSchema = z.enum(APP_PERMISSIONS);
export type AppPermission = z.infer<typeof appPermissionSchema>;

/** Working keys one site may have. */
export const APP_KEY_MAX = 20;

const uniqueList = <T extends z.ZodType<string>>(item: T, min: number, max: number) =>
  z
    .array(item)
    .min(min)
    .max(max)
    .refine((values) => new Set(values).size === values.length, { message: 'each once' });

export const appKeySchema = z.object({
  id: z.uuid(),
  name: z.string().min(1).max(80),
  permissions: z.array(appPermissionSchema),
  createdAt: isoDateTimeSchema,
  /** To within a few minutes; null until the key is first used. */
  lastUsedAt: isoDateTimeSchema.nullable(),
  revokedAt: isoDateTimeSchema.nullable(),
});
export type AppKey = z.infer<typeof appKeySchema>;

export const appSubscriptionSchema = z.object({
  connectionId: z.uuid(),
  events: z.array(appEventSchema),
});
export type AppSubscription = z.infer<typeof appSubscriptionSchema>;

/** `GET …/connected-apps`: what each connection is told, and the site's keys. */
export const connectedAppsResponseSchema = z.object({
  /** False until the database holds them (migrations 0074 and 0075). */
  ready: z.boolean(),
  subscriptions: z.array(appSubscriptionSchema),
  keys: z.array(appKeySchema),
  requestId: requestIdSchema,
});
export type ConnectedAppsResponse = z.infer<typeof connectedAppsResponseSchema>;

/** `PUT …/connected-apps/subscriptions/:connectionId`: the whole list, empty for none. */
export const saveAppSubscriptionRequestSchema = z
  .object({ events: uniqueList(appEventSchema, 0, APP_EVENTS.length) })
  .strict();
export type SaveAppSubscriptionRequest = z.infer<typeof saveAppSubscriptionRequestSchema>;

export const appSubscriptionResponseSchema = z.object({
  subscription: appSubscriptionSchema,
  requestId: requestIdSchema,
});
export type AppSubscriptionResponse = z.infer<typeof appSubscriptionResponseSchema>;

export const createAppKeyRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    permissions: uniqueList(appPermissionSchema, 1, APP_PERMISSIONS.length),
  })
  .strict();
export type CreateAppKeyRequest = z.infer<typeof createAppKeyRequestSchema>;

/** The only answer that ever holds the key itself. */
export const createAppKeyResponseSchema = z.object({
  key: appKeySchema,
  secret: z.string().min(20).max(200),
  requestId: requestIdSchema,
});
export type CreateAppKeyResponse = z.infer<typeof createAppKeyResponseSchema>;

export const appKeyResponseSchema = z.object({ key: appKeySchema, requestId: requestIdSchema });
export type AppKeyResponse = z.infer<typeof appKeyResponseSchema>;

/** The newest messages one page of the log shows. */
export const APP_MESSAGES_MAX = 100;

/** `skipped`: there was nothing to send any more, such as an archived lead. */
export const APP_MESSAGE_STATUSES = ['waiting', 'sent', 'skipped', 'failed'] as const;

/** One event told to one app, without what it said. */
export const appMessageSchema = z.object({
  id: z.uuid(),
  /** The app's name now; null when it was removed. */
  app: z.string().nullable(),
  event: appEventSchema,
  leadId: z.uuid(),
  status: z.enum(APP_MESSAGE_STATUSES),
  attempts: z.number().int().nonnegative(),
  errorCode: z.string().nullable(),
  createdAt: isoDateTimeSchema,
  /** The last try, or when it was sent; null before the first. */
  lastTriedAt: isoDateTimeSchema.nullable(),
});
export type AppMessage = z.infer<typeof appMessageSchema>;

/** `GET …/connected-apps/messages`, newest first. */
export const listAppMessagesResponseSchema = z.object({
  messages: z.array(appMessageSchema).max(APP_MESSAGES_MAX),
  requestId: requestIdSchema,
});
export type ListAppMessagesResponse = z.infer<typeof listAppMessagesResponseSchema>;

// ---------------------------------------------------------------------------
// Actions in: /api/v1/apps

/** A lead as an app reads it: words as staff read them, with the keys beside them. */
export const appLeadSchema = z.object({
  id: z.uuid(),
  type: z.string(),
  typeKey: z.string(),
  status: z.string(),
  statusKey: z.string(),
  reference: z.string().nullable(),
  link: z.string(),
  name: z.string().nullable(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  receivedAt: isoDateTimeSchema,
  /** False for a form the customer started and never sent. */
  submitted: z.boolean(),
  /** The customer's last reply by email; null when there is none. */
  lastReplyAt: isoDateTimeSchema.nullable(),
  /** By property key; a hidden or sensitive property is never here. */
  details: z.record(z.string(), z.string()),
});
export type AppLead = z.infer<typeof appLeadSchema>;

export const appLeadResponseSchema = z.object({ lead: appLeadSchema, requestId: requestIdSchema });
export type AppLeadResponse = z.infer<typeof appLeadResponseSchema>;

export const APP_LEADS_PAGE_MAX = 100;

/** A moment as an app writes it: with `Z` or an offset. */
const momentSchema = z.iso.datetime({ offset: true });

/** A status or a lead type by its key or its label, any case. */
const wordSchema = z.string().trim().min(1).max(80);

/** `GET /api/v1/apps/leads`, oldest first; archived leads are left out. */
export const listAppLeadsQuerySchema = z
  .object({
    type: wordSchema.optional(),
    status: wordSchema.optional(),
    /** Leads received at or after this moment. */
    receivedSince: momentSchema.optional(),
    limit: z.coerce.number().int().min(1).max(APP_LEADS_PAGE_MAX).default(50),
    /** `nextCursor` of the page before. */
    cursor: z.string().min(1).max(200).optional(),
  })
  .strict();
export type ListAppLeadsQuery = z.infer<typeof listAppLeadsQuerySchema>;

export const listAppLeadsResponseSchema = z.object({
  leads: z.array(appLeadSchema).max(APP_LEADS_PAGE_MAX),
  /** Null on the last page. */
  nextCursor: z.string().nullable(),
  requestId: requestIdSchema,
});
export type ListAppLeadsResponse = z.infer<typeof listAppLeadsResponseSchema>;

const namedSchema = z.object({ key: z.string(), label: z.string() });

/** `GET /api/v1/apps/options`: the words the other calls take. */
export const appOptionsResponseSchema = z.object({
  website: z.string(),
  permissions: z.array(appPermissionSchema),
  leadTypes: z.array(
    namedSchema.extend({
      statuses: z.array(namedSchema),
      fields: z.array(
        namedSchema.extend({
          kind: z.string(),
          /** Whether `PATCH …/leads/:id` may set it. */
          canChange: z.boolean(),
          options: z.array(namedSchema).optional(),
        }),
      ),
    }),
  ),
  /** The site's saved emails, for `template`. */
  emails: z.array(z.object({ key: z.string(), name: z.string() })),
  requestId: requestIdSchema,
});
export type AppOptionsResponse = z.infer<typeof appOptionsResponseSchema>;

/** `GET …/connected-apps/options`: the same words, for the staff member who sets an app up. */
export const connectedAppOptionsResponseSchema = appOptionsResponseSchema.omit({
  permissions: true,
});
export type ConnectedAppOptionsResponse = z.infer<typeof connectedAppOptionsResponseSchema>;

/** `PATCH /api/v1/apps/leads/:id`. A detail set to null is cleared. */
export const updateAppLeadRequestSchema = z
  .object({
    status: wordSchema.optional(),
    details: z
      .record(
        z.string().min(1).max(64),
        z.union([z.string().max(4000), z.number(), z.boolean()]).nullable(),
      )
      .refine((details) => Object.keys(details).length <= 50, { message: 'at most 50 details' })
      .optional(),
  })
  .strict()
  .refine((body) => body.status !== undefined || Object.keys(body.details ?? {}).length > 0, {
    message: 'a status or a detail',
  });
export type UpdateAppLeadRequest = z.infer<typeof updateAppLeadRequestSchema>;

export const addAppNoteRequestSchema = z
  .object({ text: z.string().trim().min(1).max(4000) })
  .strict();
export type AddAppNoteRequest = z.infer<typeof addAppNoteRequestSchema>;

export const addAppTaskRequestSchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    /** The due day, `YYYY-MM-DD`. */
    dueOn: z.iso.date().optional(),
  })
  .strict();
export type AddAppTaskRequest = z.infer<typeof addAppTaskRequestSchema>;

export const appRecordResponseSchema = z.object({ id: z.uuid(), requestId: requestIdSchema });
export type AppRecordResponse = z.infer<typeof appRecordResponseSchema>;

/**
 * `follow_up` (the default) is mail the customer did not ask for just now: it
 * carries an unsubscribe link and is not sent to someone who used one.
 * `service` is about their order (an install date) and carries none.
 */
export const APP_EMAIL_KINDS = ['follow_up', 'service'] as const;
export const appEmailKindSchema = z.enum(APP_EMAIL_KINDS);
export type AppEmailKind = z.infer<typeof appEmailKindSchema>;

/** Mails apps together may send one lead in 24 hours, so a workflow in a loop stops. */
export const APP_EMAILS_PER_LEAD_PER_DAY = 5;

export const sendAppEmailRequestSchema = z
  .object({
    /** A saved email, by its key or its exact name. */
    template: z.string().trim().min(1).max(120).optional(),
    subject: z
      .string()
      .trim()
      .min(1)
      .max(150)
      .refine((value) => !/[\r\n]/.test(value), 'Single-line subject')
      .optional(),
    body: z.string().trim().min(1).max(3500).optional(),
    kind: appEmailKindSchema.default('follow_up'),
    /** Send only while the lead has this status (or one of these). */
    onlyIfStatus: z.union([wordSchema, z.array(wordSchema).min(1).max(20)]).optional(),
    /** When the series began: a reply since then stops it. */
    startedAt: momentSchema.optional(),
  })
  .strict()
  .refine(
    (mail) =>
      mail.template !== undefined
        ? mail.subject === undefined && mail.body === undefined
        : mail.subject !== undefined && mail.body !== undefined,
    { message: 'a template, or a subject and a body' },
  );
export type SendAppEmailRequest = z.infer<typeof sendAppEmailRequestSchema>;

export const APP_EMAIL_STOP_REASONS = [
  'customer_replied',
  'status_changed',
  'unsubscribed',
  'address_blocked',
  'no_email',
  'lead_archived',
] as const;
export const appEmailStopReasonSchema = z.enum(APP_EMAIL_STOP_REASONS);
export type AppEmailStopReason = z.infer<typeof appEmailStopReasonSchema>;

/** `stop` tells a series to end: this mail was not sent and the next would not be either. */
export const sendAppEmailResponseSchema = z.object({
  sent: z.boolean(),
  stop: z.boolean(),
  reason: appEmailStopReasonSchema.nullable(),
  requestId: requestIdSchema,
});
export type SendAppEmailResponse = z.infer<typeof sendAppEmailResponseSchema>;

import { z } from 'zod';

import { AUTOMATION_MAX_FLOWS, automationKeySchema, randomKeySuffix } from './automation-keys';
import { isoDateTimeSchema, requestIdSchema } from './common';

/**
 * The vocabulary of the mails a site sends its customers (spec §15): the
 * templates, the fill-ins their subject and body may use, the values of a
 * site's email settings and the outbox job that carries one rendered mail.
 * A template is content only (subject, body, version); whether it is sent is
 * up to the staff action or the automation rule that names it.
 *
 * This module imports nothing but zod, `./common` and `./automation-keys`, so
 * every family file can use it.
 */

export const APPLICATION_EMAIL_TEMPLATES = [
  'application_received',
  'application_rejected',
] as const;
export type ApplicationEmailTemplate = (typeof APPLICATION_EMAIL_TEMPLATES)[number];

/** The mails a site can send, in Settings → Email order. */
export const CUSTOMER_EMAIL_TEMPLATES = [
  'tracking_code',
  'order_received',
  'information_needed',
  'dispatched',
  'activated',
  'cancelled',
  'sim_number_ready',
  'change_approved',
  'change_rejected',
  ...APPLICATION_EMAIL_TEMPLATES,
] as const;
export const customerEmailTemplateSchema = z.enum(CUSTOMER_EMAIL_TEMPLATES);
export type CustomerEmailTemplate = z.infer<typeof customerEmailTemplateSchema>;

/** A site-made template's key (Settings → Email "New template"): `tpl_` and 16 of `[a-z0-9]`. */
export const SITE_TEMPLATE_KEY_PATTERN = /^tpl_[a-z0-9]{16}$/;
export const siteTemplateKeySchema = z.string().regex(SITE_TEMPLATE_KEY_PATTERN);
/** Any template's key: one of the built-ins or a site-made one. */
export const emailTemplateKeySchema = z.union([customerEmailTemplateSchema, siteTemplateKeySchema]);
export type EmailTemplateKey = z.infer<typeof emailTemplateKeySchema>;

/** A site-made template's key as a type. */
export type SiteTemplateKey = `tpl_${string}`;

export function isSiteTemplateKey(key: string): key is SiteTemplateKey {
  return SITE_TEMPLATE_KEY_PATTERN.test(key);
}

/** `tpl_` + 16 of [a-z0-9] from `crypto.getRandomValues`. */
export function generateTemplateKey(): string {
  return `tpl_${randomKeySuffix(16)}`;
}

/** Site-made templates per site that are not archived (P13). */
export const EMAIL_TEMPLATE_MAX_SITE_MADE = 50;

export const CUSTOMER_EMAIL_TEMPLATE_LABELS: Readonly<Record<CustomerEmailTemplate, string>> = {
  tracking_code: 'Tracking code',
  order_received: 'Order received',
  information_needed: 'Information needed',
  dispatched: 'Dispatched',
  activated: 'Activated',
  cancelled: 'Cancelled',
  sim_number_ready: 'SIM number ready',
  change_approved: 'Change approved',
  change_rejected: 'Change rejected',
  application_received: 'Application received',
  application_rejected: 'Application rejected',
};

/**
 * The mails sent whenever their moment comes, never through an automation
 * rule: the tracking code answers the customer's own request, and the two
 * change decisions answer the change request they sent from `/track`. Hiring
 * emails acknowledge submission and notify the applicant of a rejection.
 */
export const ALWAYS_SENT_TEMPLATES: readonly CustomerEmailTemplate[] = [
  'tracking_code',
  'change_approved',
  'change_rejected',
  ...APPLICATION_EMAIL_TEMPLATES,
];

/**
 * The mails that are not about a lead: the tracking code (a customer's
 * access) and the emails to a job applicant (an application is not a
 * lead). An automation never sends them and they take no lead fill-in.
 */
export const NON_LEAD_TEMPLATES: readonly CustomerEmailTemplate[] = [
  'tracking_code',
  ...APPLICATION_EMAIL_TEMPLATES,
];

/** What a template may write in braces (`{first name}`), as the owner types it. */
export const EMAIL_FILL_IN_KEYS = [
  'first name',
  'last name',
  'full name',
  'address',
  'site name',
  'plan',
  'price',
  'SIM number',
  'courier',
  'tracking number',
  'tracking link',
  'order number',
  'code',
  'job title',
] as const;
export type EmailFillInKey = (typeof EMAIL_FILL_IN_KEYS)[number];

/** Whether `name` is one of `EMAIL_FILL_IN_KEYS` (not a `prop:` fill-in). */
export function isEmailFillInKey(name: string): name is EmailFillInKey {
  return EMAIL_FILL_IN_KEYS.some((key) => key === name);
}

/** One fill-in: what it is replaced with, for the editor's hint, and the templates that may use it. */
export interface EmailFillIn {
  readonly key: EmailFillInKey;
  readonly hint: string;
  readonly templates: readonly CustomerEmailTemplate[];
}

const ALL_TEMPLATES: readonly CustomerEmailTemplate[] = CUSTOMER_EMAIL_TEMPLATES;
/** Every mail about an order; the tracking code mail is about the customer's access, not an order. */
const ORDER_TEMPLATES: readonly CustomerEmailTemplate[] = ALL_TEMPLATES.filter(
  (template) => !NON_LEAD_TEMPLATES.includes(template),
);
/**
 * The order mails that may name the plan, its price and the last name. The
 * two change decisions may not: a decision mail always goes out, so it uses
 * only what every order has (ruling T9).
 */
const ORDER_DETAIL_TEMPLATES: readonly CustomerEmailTemplate[] = ORDER_TEMPLATES.filter(
  (template) => template !== 'change_approved' && template !== 'change_rejected',
);

export const emailFillIns: readonly EmailFillIn[] = [
  {
    key: 'first name',
    hint: 'The customer’s first name',
    templates: [...ORDER_TEMPLATES, ...APPLICATION_EMAIL_TEMPLATES],
  },
  { key: 'last name', hint: 'The customer’s last name', templates: ORDER_DETAIL_TEMPLATES },
  { key: 'full name', hint: 'The customer’s whole name', templates: ORDER_DETAIL_TEMPLATES },
  {
    key: 'address',
    hint: 'The order’s street address, with the apartment, city and postal or ZIP code',
    templates: ORDER_DETAIL_TEMPLATES,
  },
  { key: 'site name', hint: 'The site’s name, as its emails sign', templates: ALL_TEMPLATES },
  { key: 'plan', hint: 'The name of the plan ordered', templates: ORDER_DETAIL_TEMPLATES },
  { key: 'price', hint: 'The plan’s price, such as $40.00', templates: ORDER_DETAIL_TEMPLATES },
  {
    key: 'SIM number',
    hint: 'The order’s Canadian phone number',
    templates: ['dispatched', 'activated', 'sim_number_ready'],
  },
  { key: 'courier', hint: 'Who carries the order, such as Canada Post', templates: ['dispatched'] },
  { key: 'tracking number', hint: 'The courier’s tracking number', templates: ['dispatched'] },
  {
    key: 'tracking link',
    hint: 'The link to the site’s order tracking page',
    templates: ORDER_TEMPLATES,
  },
  { key: 'order number', hint: 'The order number, such as MS-1042', templates: ORDER_TEMPLATES },
  { key: 'code', hint: 'The customer’s one-time tracking code', templates: ['tracking_code'] },
  {
    key: 'job title',
    hint: 'The job applied for, or “General application”',
    templates: APPLICATION_EMAIL_TEMPLATES,
  },
];

/**
 * The fill-ins `template` may use, in `EMAIL_FILL_IN_KEYS` order. A site-made
 * template may use every one but the code (it is never the tracking code mail).
 */
export function fillInsForTemplate(template: EmailTemplateKey): readonly EmailFillInKey[] {
  const builtIn = customerEmailTemplateSchema.safeParse(template);
  if (!builtIn.success) {
    return EMAIL_FILL_IN_KEYS.filter((key) => key !== 'code' && key !== 'job title');
  }
  return emailFillIns
    .filter((fillIn) => fillIn.templates.includes(builtIn.data))
    .map((fillIn) => fillIn.key);
}

/** How a site-made template writes a property's value: `{prop:custom_size}`. */
export const PROPERTY_FILL_IN_PREFIX = 'prop:';
/** `prop:` and a property key (`propertyKeySchema`'s pattern, repeated here to keep this module's imports small). */
const PROPERTY_FILL_IN_PATTERN = /^prop:[a-z][A-Za-z0-9_]{0,63}$/;

/** A fill-in by name: one of `EMAIL_FILL_IN_KEYS`, or `prop:<key>` for a property. */
export type EmailFillInName = EmailFillInKey | `prop:${string}`;
export const emailFillInNameSchema = z.union([
  z.enum(EMAIL_FILL_IN_KEYS),
  z.string().regex(PROPERTY_FILL_IN_PATTERN),
]);

/** A template as staff read it: a built-in's label, else the site-made template's name, else "Site email". */
export function emailTemplateLabel(key: string, name?: string | null): string {
  const builtIn = customerEmailTemplateSchema.safeParse(key);
  if (builtIn.success) return CUSTOMER_EMAIL_TEMPLATE_LABELS[builtIn.data];
  return name ?? 'Site email';
}

const canonical = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase();
const fillInsByCanonicalName: ReadonlyMap<string, EmailFillInKey> = new Map(
  EMAIL_FILL_IN_KEYS.map((key) => [canonical(key), key]),
);

/**
 * The fill-in a name typed in braces means, forgiving case and spacing
 * (`{ First  Name }` is `first name`), or `undefined` for one that is not a
 * fill-in (`{tracking nmber}`).
 */
export function normalizeFillInName(raw: string): EmailFillInKey | undefined {
  return fillInsByCanonicalName.get(canonical(raw));
}

/** The brand colour a site's emails use until the owner picks one. */
export const DEFAULT_EMAIL_BRAND_COLOR = '#d72638';

export const emailSubjectSchema = z.string().trim().min(1).max(150);
export const emailBodySchema = z.string().trim().min(1).max(5000);

/**
 * A `#rrggbb` colour, stored in lower case. Lower-cased with `overwrite`, not
 * `transform`, so the schema still has a JSON Schema form for the OpenAPI
 * document.
 */
export const brandColorSchema = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, 'a colour, #rrggbb')
  .overwrite((value) => value.toLowerCase());

/**
 * How a site's customer mails are laid out (Settings → Email → Style), the
 * same blocks either way: `classic`, a centred logo over a rule in the brand
 * colour with a quiet footer band (the Get Canada Sim website's mail), or
 * `hero`, a header band in the brand colour holding the site's name, the
 * status pill and the opening heading (the CanadaWide website's mail).
 */
export const EMAIL_STYLES = ['classic', 'hero'] as const;
export const emailStyleSchema = z.enum(EMAIL_STYLES);
export type EmailStyle = z.infer<typeof emailStyleSchema>;
export const DEFAULT_EMAIL_STYLE: EmailStyle = 'classic';

/** A link an email may carry (the site's logo, its address): https only. */
export const httpsUrlSchema = z.url({ protocol: /^https$/ }).max(2048);

/** The outbox job that sends one rendered customer mail. */
export const CUSTOMER_EMAIL_JOB_TYPE = 'lead_customer_email';

/**
 * The payload of a `lead_customer_email` job: the mail rendered when it was
 * queued, its sender and its address, so the job only sends. `leadId` is
 * absent for a test send (`test: true`), which goes to the staff member who
 * asked for it.
 */
export const customerEmailJobPayloadSchema = z
  .object({
    leadId: z.uuid().optional(),
    template: emailTemplateKeySchema,
    templateVersion: z.int().min(0),
    toAddress: z.email(),
    contactHash: z.string().min(1),
    sender: z
      .object({
        fromName: z.string().min(1).max(100),
        fromAddress: z.email(),
        replyToAddress: z.email().optional(),
      })
      .strict(),
    rendered: z
      .object({
        subject: z.string().min(1).max(300),
        html: z.string().min(1).max(200_000),
        text: z.string().min(1).max(50_000),
      })
      .strict(),
    test: z.literal(true).optional(),
    /** A follow-up's one-click unsubscribe address, already in the rendered mail; absent for other mail. */
    unsubscribeUrl: httpsUrlSchema.optional(),
  })
  .strict();
export type CustomerEmailJobPayload = z.infer<typeof customerEmailJobPayloadSchema>;

/**
 * The outbox job that sends one tracking code mail. Unlike a
 * `lead_customer_email` it is rendered when it is sent, after checking that
 * its challenge is still open, so no readable code ever sits in the outbox
 * (spec ruling 5).
 */
export const TRACKING_CODE_JOB_TYPE = 'tracking_code_email';

/**
 * The payload of a `tracking_code_email` job (payload version 1): the code
 * only sealed to its challenge (`sealTrackingCode`), never in the clear.
 */
export const trackingCodeJobPayloadSchema = z
  .object({
    challengeId: z.uuid(),
    toAddress: z.email(),
    contactHash: z.string().min(1),
    sealedCode: z.string().min(1).max(100),
    expiresAt: isoDateTimeSchema,
  })
  .strict();
export type TrackingCodeJobPayload = z.infer<typeof trackingCodeJobPayloadSchema>;

/** What a `tracking_code_email` job keeps once it ends: the challenge id only. */
export const trackingCodeScrubbedPayloadSchema = z.object({ challengeId: z.uuid() }).strict();
export type TrackingCodeScrubbedPayload = z.infer<typeof trackingCodeScrubbedPayloadSchema>;

/**
 * The outbox job that mails one recipient a flow's notification (`notify_staff`):
 * a link to the lead and the flow's name, and what the customer submitted only
 * when the step asks for it (O3).
 */
export const STAFF_NOTIFICATION_JOB_TYPE = 'staff_notification_email';

/** Why a run failed, as the mail about it says: a step did, or it could not go on after a wait. */
export const RUN_FAILURES = ['step_failed', 'resume_failed'] as const;
export type RunFailure = (typeof RUN_FAILURES)[number];

/**
 * The payload of a `staff_notification_email` job. For a member it carries no
 * address (P8): the handler reads the member's notification address when it
 * sends, and skips when the member or the address is gone. For an address the
 * step names it carries `toAddress`, removed once the mail is sent. It never
 * carries a customer detail: `includeDetails` has the handler read the lead.
 */
export const staffNotificationJobPayloadSchema = z
  .object({
    actorId: z.uuid().optional(),
    toAddress: z.email().optional(),
    includeDetails: z.literal(true).optional(),
    flowKey: automationKeySchema,
    flowName: z.string().min(1).max(80),
    siteName: z.string().min(1).max(100),
    leadId: z.uuid(),
    leadPath: z.string().regex(/^\/w\/[a-z0-9-]{1,64}\/leads\/[0-9a-f-]{36}$/),
    note: z.string().max(300),
    /** The mail says that the flow failed for this lead, and why, instead of asking to look at it. */
    failure: z.enum(RUN_FAILURES).optional(),
  })
  .strict()
  .refine((payload) => (payload.actorId === undefined) !== (payload.toAddress === undefined), {
    message: 'a member or an address, never both',
  });
export type StaffNotificationJobPayload = z.infer<typeof staffNotificationJobPayloadSchema>;

/**
 * The outbox job that emails a staff invitation: the site, the roles, who
 * invited, and a link to /join (or /login when the address already signs in).
 * Queued in the same transaction as the invitation, and again on each resend.
 */
export const STAFF_INVITATION_JOB_TYPE = 'staff_invitation_email';

/**
 * The payload of a `staff_invitation_email` job (payload version 1). It
 * carries the address, as an invitee has no member record to read it from;
 * the address is scrubbed when the job ends.
 */
export const staffInvitationJobPayloadSchema = z
  .object({
    payloadVersion: z.literal(1),
    membershipId: z.uuid(),
    toAddress: z.email(),
    siteName: z.string().min(1).max(100),
    /** Every site the email covers, when it is more than `siteName`. */
    siteNames: z.array(z.string().min(1).max(100)).min(2).max(32).optional(),
    roles: z.array(z.string().min(1).max(40)).min(1).max(10),
    inviterName: z.string().min(1).max(80).nullable(),
    hasAccount: z.boolean(),
    expiresAt: isoDateTimeSchema,
  })
  .strict();
export type StaffInvitationJobPayload = z.infer<typeof staffInvitationJobPayloadSchema>;

/** What a `staff_invitation_email` job keeps once it ends: no address. */
export const staffInvitationScrubbedPayloadSchema = staffInvitationJobPayloadSchema.omit({
  toAddress: true,
});
export type StaffInvitationScrubbedPayload = z.infer<typeof staffInvitationScrubbedPayloadSchema>;

/**
 * A site's email settings (`app.email_settings`, Settings → Email): who its
 * mails come from and how they look. `replyTo`, `logoUrl` and `siteUrl` are
 * null when left empty. `accentColor` colours the status pill of the `hero`
 * style; null uses a light tint of the brand colour (the `classic` style
 * ignores it).
 */
export const emailSettingsSchema = z.object({
  fromName: z.string().trim().min(1).max(80),
  fromAddress: z.email().max(254),
  replyTo: z.email().max(254).nullable(),
  logoUrl: httpsUrlSchema.nullable(),
  brandColor: brandColorSchema,
  footerText: z.string().trim().max(500),
  siteUrl: httpsUrlSchema.nullable(),
  // Defaulted so an answer from a backend older than the setting reads as the classic look.
  style: emailStyleSchema.default(DEFAULT_EMAIL_STYLE),
  accentColor: brandColorSchema.nullable().default(null),
  updatedAt: isoDateTimeSchema,
  updatedBy: z.uuid(),
});
export type EmailSettings = z.infer<typeof emailSettingsSchema>;

/** `PUT …/email/settings`: the whole form; colour, footer, style and accent fall back to the defaults. */
export const updateEmailSettingsRequestSchema = emailSettingsSchema
  .omit({ updatedAt: true, updatedBy: true })
  .extend({
    brandColor: brandColorSchema.default(DEFAULT_EMAIL_BRAND_COLOR),
    footerText: z.string().trim().max(500).default(''),
    style: emailStyleSchema.default(DEFAULT_EMAIL_STYLE),
    accentColor: brandColorSchema.nullable().default(null),
  })
  .strict();
export type UpdateEmailSettingsRequest = z.infer<typeof updateEmailSettingsRequestSchema>;
export type UpdateEmailSettingsRequestInput = z.input<typeof updateEmailSettingsRequestSchema>;

/**
 * `GET`/`PUT …/email/settings`. `settings` is null until the owner saves
 * them; until then the site sends no email to its customers.
 */
export const emailSettingsResponseSchema = z.object({
  settings: emailSettingsSchema.nullable(),
  requestId: requestIdSchema,
});
export type EmailSettingsResponse = z.infer<typeof emailSettingsResponseSchema>;

/** How a customer mail went, as the delivery list and its counters name it. */
export const EMAIL_MESSAGE_STATUSES = [
  'queued',
  'sent',
  'delivered',
  'bounced',
  'complained',
  'failed',
  'uncertain',
] as const;
export const emailMessageStatusSchema = z.enum(EMAIL_MESSAGE_STATUSES);
export type EmailMessageStatus = z.infer<typeof emailMessageStatusSchema>;

/** One customer mail in the delivery list: never an address, subject or body. */
export const emailDeliveryRowSchema = z.object({
  messageId: z.string(),
  template: z.string(),
  status: emailMessageStatusSchema,
  providerId: z.string().nullable(),
  lastErrorCode: z.string().nullable(),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
});
export type EmailDeliveryRow = z.infer<typeof emailDeliveryRowSchema>;

/**
 * The delivery counters, one per outcome and never collapsed into ok/error:
 * `queued` mail has not been handed to the provider yet, `failed` includes
 * bounced and complained mail, `uncertain` waits for staff.
 */
export const emailDeliverySummarySchema = z.object({
  queued: z.int().min(0),
  sent: z.int().min(0),
  delivered: z.int().min(0),
  failed: z.int().min(0),
  uncertain: z.int().min(0),
});
export type EmailDeliverySummary = z.infer<typeof emailDeliverySummarySchema>;

/** `GET …/email/staff/workspaces/{workspaceId}/delivery`: the newest 200 mails and the counters. */
export const emailDeliveryResponseSchema = z.object({
  messages: z.array(emailDeliveryRowSchema).max(200),
  summary: emailDeliverySummarySchema,
});
export type EmailDeliveryResponse = z.infer<typeof emailDeliveryResponseSchema>;

/** One template as the site has it; `version` 0 is the starter text, never saved. */
export const emailTemplateSchema = z.object({
  key: customerEmailTemplateSchema,
  subject: emailSubjectSchema,
  body: emailBodySchema,
  version: z.int().min(0),
  updatedAt: isoDateTimeSchema.nullable(),
  updatedBy: z.uuid().nullable(),
});
export type EmailTemplate = z.infer<typeof emailTemplateSchema>;

/**
 * One template as Settings → Email lists it once sites make their own: a
 * built-in (its label as `name`) or a site-made `tpl_` one, whether it is
 * archived, and the flows whose active version sends it.
 */
export const siteEmailTemplateSchema = emailTemplateSchema.extend({
  key: emailTemplateKeySchema,
  name: z.string().min(1).max(80),
  archived: z.boolean(),
  usedBy: z
    .array(z.object({ key: automationKeySchema, name: z.string() }))
    .max(AUTOMATION_MAX_FLOWS),
});
export type SiteEmailTemplate = z.infer<typeof siteEmailTemplateSchema>;

/** The archived site-made templates come a page at a time: archiving has no limit. */
export const EMAIL_TEMPLATE_ARCHIVED_PAGE = 50;

/**
 * `?archived=1` lists the archived site-made templates instead, most recently
 * archived first, `EMAIL_TEMPLATE_ARCHIVED_PAGE` at a time; `before` is the
 * key the last page ended with (its `nextBefore`).
 */
export const listEmailTemplatesQuerySchema = z
  .object({ archived: z.enum(['1']).optional(), before: siteTemplateKeySchema.optional() })
  .strict();
export type ListEmailTemplatesQuery = z.infer<typeof listEmailTemplatesQuerySchema>;

/**
 * `GET …/email/templates`: the built-ins, then the site's own that are
 * not archived (at most `EMAIL_TEMPLATE_MAX_SITE_MADE`), by name; or a page
 * of the archived ones. `nextBefore` pages the archived list; null otherwise.
 */
export const listSiteEmailTemplatesResponseSchema = z.object({
  templates: z
    .array(siteEmailTemplateSchema)
    .max(
      CUSTOMER_EMAIL_TEMPLATES.length +
        Math.max(EMAIL_TEMPLATE_MAX_SITE_MADE, EMAIL_TEMPLATE_ARCHIVED_PAGE),
    ),
  nextBefore: siteTemplateKeySchema.nullable(),
  requestId: requestIdSchema,
});
export type ListSiteEmailTemplatesResponse = z.infer<typeof listSiteEmailTemplatesResponseSchema>;

/** `POST …/email/templates`: a site-made template; its markup and fill-ins are checked as on a save. */
export const createEmailTemplateRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    subject: emailSubjectSchema,
    body: emailBodySchema,
  })
  .strict();
export type CreateEmailTemplateRequest = z.infer<typeof createEmailTemplateRequestSchema>;

export const siteEmailTemplateResponseSchema = z.object({
  template: siteEmailTemplateSchema,
  requestId: requestIdSchema,
});
export type SiteEmailTemplateResponse = z.infer<typeof siteEmailTemplateResponseSchema>;

/** `PUT …/email/templates/:key`; `expectedVersion` is the version the editor loaded. */
export const updateEmailTemplateRequestSchema = z
  .object({
    expectedVersion: z.int().min(0),
    subject: emailSubjectSchema,
    body: emailBodySchema,
  })
  .strict();
export type UpdateEmailTemplateRequest = z.infer<typeof updateEmailTemplateRequestSchema>;

/** `POST …/email/templates/:key/preview`: the unsaved subject and body, rendered with sample values. */
export const previewEmailTemplateRequestSchema = z
  .object({ subject: emailSubjectSchema, body: emailBodySchema })
  .strict();
export type PreviewEmailTemplateRequest = z.infer<typeof previewEmailTemplateRequestSchema>;

export const previewEmailTemplateResponseSchema = z.object({
  subject: z.string(),
  html: z.string(),
  text: z.string(),
  requestId: requestIdSchema,
});
export type PreviewEmailTemplateResponse = z.infer<typeof previewEmailTemplateResponseSchema>;

/** `POST …/email/templates/:key/test`: `queued` is false when the mail was not queued. */
export const sendTestEmailResponseSchema = z.object({
  queued: z.boolean(),
  requestId: requestIdSchema,
});
export type SendTestEmailResponse = z.infer<typeof sendTestEmailResponseSchema>;

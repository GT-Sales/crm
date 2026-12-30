import { z } from 'zod';

import { isoDateTimeSchema, pageInfoSchema, requestIdSchema } from './common';
import {
  leadContactSchema,
  leadExternalRefSchema,
  leadFormSchema,
  leadStatusSchema,
  leadTypeSchema,
} from './leads';
import { automationKeySchema } from './automation-keys';
import {
  EMAIL_FILL_IN_KEYS,
  emailFillInNameSchema,
  emailTemplateKeySchema,
} from './customer-email';
import { CHANGE_REQUEST_DOCUMENTS, changeRequestFieldsSchema } from './tracking';
import { documentChecklistKeySchema } from './domain';
import { fileReviewDecisionSchema, leadDocumentSchema } from './files';
import { leadFormEditSchema } from './lead-fields';
import { leadIdentitySchema } from './lead-identity';
import { LEAD_TAG_MAX_LENGTH, leadTagListSchema } from './lead-tags';
import {
  leadAccessSchema,
  leadDueBySchema,
  leadListItemSchema,
  leadPropertyValueSchema,
  leadStageSchema,
} from './workspace-leads';
import { propertyKeySchema } from './properties';
import { documentsOverrideReasonSchema, leadOrderEditSchema, leadOrderSchema } from './plans';

/**
 * Staff working a lead — the lead page, its timeline, notes and tasks, and
 * the "my tasks" list. Reads need `workspace.read`, and only roles that may
 * see contacts receive the form details, notes and tasks (they carry personal
 * details as freely as the contact fields do). Every write needs
 * `lead.manage`.
 */

/**
 * The actor recorded on timeline entries and tasks carried over from a
 * site's old admin by the historical import (docs/RUNBOOKS/legacy-import.md).
 * It is no one's account; the admin shows it as "Old admin".
 */
export const LEGACY_IMPORT_ACTOR_ID = '00000000-0000-4000-8000-00000000a001';

/**
 * The actor recorded on a `customer_replied` timeline entry: the customer's
 * own mail, written by no member. The admin shows it as "Customer".
 */
export const CUSTOMER_MAIL_ACTOR_ID = '00000000-0000-4000-8000-00000000a002';

/** The mails a site sends its customers, defined with the rest of the email vocabulary. */
export { customerEmailTemplateSchema, type CustomerEmailTemplate } from './customer-email';

/** The most characters of a sent mail (subject and text together) a timeline entry keeps. */
export const LEAD_MAIL_TEXT_MAX = 4000;

/**
 * How a mail to the customer went. `queued`: waiting for the outbox;
 * `sent`: handed to the provider; `delivered`, `bounced`, `complained`: the
 * provider's report; `failed`, `uncertain`: it did not go, or nobody knows
 * (Background jobs has the retry); `skipped`: not sent because the address is
 * on the site's do-not-email list.
 */
export const leadMailStatusSchema = z.enum([
  'queued',
  'sent',
  'delivered',
  'bounced',
  'complained',
  'failed',
  'uncertain',
  'skipped',
]);
export type LeadMailStatus = z.infer<typeof leadMailStatusSchema>;

/** A contact, form or custom property key (`custom_referral_code`) an entry names; never a value. */
const activityFieldKeySchema = propertyKeySchema;

const activityBase = {
  id: z.uuid(),
  actorId: z.uuid(),
  createdAt: isoDateTimeSchema,
  /** Present only when a server-verified, staff-confirmed AI action wrote this entry. */
  viaAi: z.literal(true).optional(),
  /** The flow that wrote the entry (a mail it queued, a move, an assignment); absent for staff and websites. */
  automation: automationKeySchema.optional(),
  /** That flow's name when it wrote the entry, so the timeline reads "by automation <name>". */
  automationName: z.string().min(1).max(80).optional(),
  /** The connected app whose key wrote the entry, by the key's name then. */
  appName: z.string().min(1).max(80).optional(),
};

/** A value a customer filled in is kept on the timeline cut to this many characters. */
export const DRAFT_SAVE_VALUE_MAX = 300;

/**
 * One changed field of a customer's draft save with its new value in words
 * (`draft_saved`); `value` is empty when the customer cleared the field and
 * `cut` marks one longer than the timeline keeps.
 */
export const draftSaveValueSchema = z.object({
  key: activityFieldKeySchema,
  value: z.string().max(DRAFT_SAVE_VALUE_MAX),
  cut: z.literal(true).optional(),
});
export type DraftSaveValue = z.infer<typeof draftSaveValueSchema>;

/**
 * One timeline entry. The timeline is append-only: a change is a new entry,
 * never an edit of an old one. Staff edits record which fields changed (the
 * contact's `fullName`, `email`, `phone`, or a form field's key), never their
 * values. The entries that do hold a customer's words (a note, a mail's kept
 * text, the values of a customer's draft save) keep them in the row's `body`,
 * which a customer's erasure nulls; the entry itself stays.
 */
export const leadActivitySchema = z.discriminatedUnion('kind', [
  z.object({ ...activityBase, kind: z.literal('note'), body: z.string().min(1).max(4000) }),
  z.object({
    ...activityBase,
    kind: z.literal('status_change'),
    from: leadStageSchema,
    to: leadStageSchema,
  }),
  z.object({
    ...activityBase,
    kind: z.literal('assignment'),
    from: z.uuid().nullable(),
    to: z.uuid().nullable(),
  }),
  z.object({
    ...activityBase,
    kind: z.literal('edit'),
    // Contact, form and up to PROPERTY_LIMIT custom keys in one correction.
    fields: z.array(activityFieldKeySchema).min(1).max(200),
  }),
  z.object({
    ...activityBase,
    /** Staff approved or rejected one of the lead's documents (the review's note is not copied here). */
    kind: z.literal('document'),
    fileId: z.uuid(),
    documentType: documentChecklistKeySchema,
    decision: fileReviewDecisionSchema,
  }),
  z.object({
    ...activityBase,
    kind: z.literal('system'),
    /**
     * `opened`: the first time someone who works leads opened it (the "New"
     * badge goes); `customer_emailed`: staff or the `automation` rule queued
     * `template` (at `templateVersion`) to the customer. Mails queued since
     * the Mail tab exists also carry what was written (`subject`, `text`) and
     * how the send went (`mailStatus`); the address is never kept here;
     * `customer_replied`: the customer answered a mail by email, with their
     * `subject` and `text` (the entry's actor is `CUSTOMER_MAIL_ACTOR_ID`);
     * `change_requested`,
     * `change_approved`, `change_rejected`: the customer asked the website to
     * change their order (Get Canada Sim's `/track`) and how its admin
     * decided, by the website's `requestNo`; `documents_override`: staff
     * moved the order on without the `missing` documents, for `reason`;
     * `submitted`: the website submitted the order and it moved from
     * Incomplete to Pending (a SIM order), by the website's credential;
     * `draft_saved`: the customer changed their unfinished form on the
     * website (issue #87): `fields` names what really changed and `values`
     * carries the new values, by the website's credential. A save that
     * changes nothing writes no entry.
     */
    event: z.enum([
      'trashed',
      'restored',
      'opened',
      'submitted',
      'draft_saved',
      'customer_emailed',
      'customer_replied',
      'order_link_opened',
      'change_requested',
      'change_approved',
      'change_rejected',
      'documents_override',
      'tags_changed',
      'unknown',
    ]),
    /** For `customer_emailed`: the template sent (the flow that queued it is `automation`; absent when staff sent it by hand). */
    template: emailTemplateKeySchema.optional(),
    /** For `customer_emailed` of a site-made template: its name when it was sent. */
    templateName: z.string().min(1).max(80).optional(),
    /** For `customer_emailed`: the template's version (0 is the starter text). */
    templateVersion: z.int().min(0).optional(),
    /** For `customer_emailed`: the mail's subject as it was sent. Absent on older mails and once the customer's data is erased. */
    subject: z.string().min(1).max(LEAD_MAIL_TEXT_MAX).optional(),
    /** For `customer_emailed`: the mail's plain-text words as they were sent. */
    text: z.string().max(LEAD_MAIL_TEXT_MAX).optional(),
    /** For `customer_emailed`: `text` was longer than the timeline keeps and is cut short. */
    textCut: z.literal(true).optional(),
    /** For `customer_replied`: the mail came from an address other than the lead's own. */
    otherSender: z.literal(true).optional(),
    /** For `customer_emailed`: how the send went, read from the outbox and the provider's reports. */
    mailStatus: leadMailStatusSchema.optional(),
    /** For `documents_override`: the required documents that were not approved. */
    missing: z.array(documentChecklistKeySchema).min(1).max(16).optional(),
    /** For `documents_override`: why staff moved the order on without them. */
    reason: documentsOverrideReasonSchema.optional(),
    /** For `tags_changed`: what was put on and taken off. */
    tagsAdded: z.array(z.string().min(1).max(LEAD_TAG_MAX_LENGTH)).optional(),
    tagsRemoved: z.array(z.string().min(1).max(LEAD_TAG_MAX_LENGTH)).optional(),
    requestNo: z.int().positive().optional(),
    /** For a change request made through the CRM's tracking (`app.change_requests`): its id. */
    changeRequestId: z.uuid().optional(),
    /**
     * For `change_requested`, `change_approved` and `change_rejected`: the
     * fields asked to change, applied or turned down (contact or form keys,
     * `planId`), never their values. For `draft_saved`: the fields the
     * customer's save changed (contact keys, form keys, the order's `plan`
     * and `quantity`).
     */
    fields: z.array(activityFieldKeySchema).max(50).optional(),
    /**
     * For `draft_saved`: the new values of the changed fields that may be
     * shown, in `fields` order. Personal data: served only with the rest of
     * the timeline (contact visibility) and absent once the customer's data
     * is erased. A sensitive field, one the site hides and one the catalogue
     * does not know are named in `fields` and never appear here.
     */
    values: z.array(draftSaveValueSchema).max(50).optional(),
    /** For `change_requested`, `change_approved` and `change_rejected`: the documents sent with it. */
    documents: z.array(documentChecklistKeySchema).max(10).optional(),
    /**
     * For an `unknown` entry a data migration wrote (the 0012 stage clean-up):
     * what it changed, in words, for the timeline to show. Never personal data.
     */
    body: z.string().min(1).max(4000).optional(),
  }),
]);
export type LeadActivity = z.infer<typeof leadActivitySchema>;
export type LeadActivityKind = LeadActivity['kind'];

/** The statuses of a task still to be finished. */
export const ACTIVE_TASK_STATUSES = ['backlog', 'open', 'in_progress', 'in_review'] as const;

export const leadTaskStatusSchema = z.enum([...ACTIVE_TASK_STATUSES, 'done', 'cancelled']);
export type LeadTaskStatus = z.infer<typeof leadTaskStatusSchema>;

/** Whether a task belongs to an unfinished stage. */
export function isActiveTaskStatus(
  status: string,
): status is (typeof ACTIVE_TASK_STATUSES)[number] {
  return ACTIVE_TASK_STATUSES.some((active) => active === status);
}

export const leadTaskTitleSchema = z.string().trim().min(1).max(200);

/**
 * A task: a follow-up on a lead, or a **plain task** (`leadId` null), work
 * that belongs to no lead, made from the Tasks page or by Ask AI.
 */
export const leadTaskSchema = z.object({
  id: z.uuid(),
  leadId: z.uuid().nullable(),
  title: z.string().min(1).max(200),
  /** A due date is stored as noon UTC, which is the same calendar day from UTC−11 to UTC+11. */
  dueAt: isoDateTimeSchema.nullable(),
  assignedActorId: z.uuid().nullable(),
  status: leadTaskStatusSchema,
  completedAt: isoDateTimeSchema.nullable(),
  createdBy: z.uuid(),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
});
export type LeadTask = z.infer<typeof leadTaskSchema>;

/** The lead page's record: the list row plus the submitted form. */
export const leadDetailSchema = leadListItemSchema.extend({
  form: leadFormSchema.nullable(),
  /** Values of the site's custom properties (`leads.custom_values`), by property key. */
  customValues: z.record(propertyKeySchema, leadPropertyValueSchema).optional(),
  /** The order details of an order lead type (`orderLeadTypes`); only with contact access. */
  order: leadOrderSchema.optional(),
});
export type LeadDetail = z.infer<typeof leadDetailSchema>;

/**
 * Another request on the same site from the same person (the same contact),
 * for the lead page: what it was and where it stands, newest first. Its
 * contact is the lead's own, so it is not repeated.
 */
export const relatedLeadSchema = z.object({
  id: z.uuid(),
  leadType: leadTypeSchema,
  status: leadStatusSchema,
  stage: leadStageSchema,
  deletedAt: isoDateTimeSchema.nullable(),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
});
export type RelatedLead = z.infer<typeof relatedLeadSchema>;

/** How many of the person's other requests the lead page lists. */
export const RELATED_LEADS_LIMIT = 20;

/**
 * A customer's change request as staff decide it on the lead page: the values
 * asked for (personal data, as freely as the contact), the documents sent with
 * it and its version, which a decision must name (a replaced request is a
 * newer version).
 */
export const staffChangeRequestSchema = z.object({
  id: z.uuid(),
  requestNo: z.int().positive(),
  status: z.enum(['pending', 'approved', 'rejected']),
  fields: changeRequestFieldsSchema,
  documents: z.array(
    z.object({ fileId: z.uuid(), documentType: z.enum(CHANGE_REQUEST_DOCUMENTS) }),
  ),
  version: z.int().positive(),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
});
export type StaffChangeRequest = z.infer<typeof staffChangeRequestSchema>;

/**
 * `GET /workspaces/:id/leads/:leadId`. For a caller who cannot see contacts,
 * `contact` is empty, `form` is null and `activities`, `tasks`, `related`,
 * `identities` and `documents` are empty: linking requests to one person is
 * personal data too.
 */
export const getWorkspaceLeadResponseSchema = z.object({
  lead: leadDetailSchema,
  activities: z.array(leadActivitySchema),
  tasks: z.array(leadTaskSchema),
  related: z.array(relatedLeadSchema).max(RELATED_LEADS_LIMIT).default([]),
  /** The credit-check identities on the lead, newest first; empty without contact access. */
  identities: z.array(leadIdentitySchema).default([]),
  /** The lead's current documents, one per type; empty without contact access. */
  documents: z.array(leadDocumentSchema).default([]),
  /** The stages staff may move the lead to from where it is now. */
  allowedMoves: z.array(leadStageSchema).default([]),
  /** The customer's pending change request; null when there is none or without contact access. */
  changeRequest: staffChangeRequestSchema.nullable().default(null),
  access: leadAccessSchema,
  requestId: requestIdSchema,
});
export type GetWorkspaceLeadResponse = z.infer<typeof getWorkspaceLeadResponseSchema>;

const staffEmailSchema = z
  .string()
  .trim()
  .max(254)
  .regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'email address');

/** Corrections staff make to what the customer typed. */
export const leadContactEditSchema = z
  .object({
    fullName: z.string().trim().min(1).max(160).optional(),
    email: staffEmailSchema.optional(),
    phone: z.string().trim().min(1).max(40).optional(),
  })
  .strict()
  .refine((value) => Object.values(value).some((field) => field !== undefined), {
    message: 'at least one contact field',
  });
export type LeadContactEdit = z.infer<typeof leadContactEditSchema>;

/**
 * The contact values the editor opened with, for the fields it saves: a save
 * whose field was changed by someone else since then is refused
 * (`409 version_conflict`, `details.fields`) instead of undoing their change
 * (#89). Null is a field that was empty. Optional, for callers that check
 * staleness their own way (an Ask AI card).
 */
export const leadContactExpectedSchema = z
  .object({
    fullName: z.string().max(160).nullable().optional(),
    email: z.string().max(254).nullable().optional(),
    phone: z.string().max(40).nullable().optional(),
  })
  .strict();
export type LeadContactExpected = z.infer<typeof leadContactExpectedSchema>;

/**
 * `PATCH /workspaces/:id/leads/:leadId`: any of stage, assignee, contact,
 * form corrections, custom values and order details, at least one. `form`
 * holds the type's editable fields (`leadFields`), each a new value or null
 * to clear it.
 */
export const updateWorkspaceLeadRequestSchema = z
  .object({
    stage: leadStageSchema.optional(),
    assignedActorId: z.uuid().nullable().optional(),
    contact: leadContactEditSchema.optional(),
    /** With `contact`: each saved field's value when the editor opened. */
    expectedContact: leadContactExpectedSchema.optional(),
    form: leadFormEditSchema.optional(),
    /** New values of custom properties by key, each a value or null to clear it. */
    customValues: z
      .record(propertyKeySchema, z.union([z.string().max(4000), z.number(), z.boolean(), z.null()]))
      .refine((values) => Object.keys(values).length <= 100)
      .optional(),
    /** Order details of an order lead type; a new `planId` re-freezes the plan. */
    order: leadOrderEditSchema.optional(),
    /** Tags to put on or take off; the others stay, so two people never undo each other. */
    addTags: leadTagListSchema.optional(),
    removeTags: leadTagListSchema.optional(),
    /**
     * With `stage`: why the order moves on without its required documents
     * approved (`order.override`). Not trimmed or required here: a blank reason
     * reaches the store, which answers `document_override_reason_required`.
     */
    documentsOverrideReason: z.string().max(2000).optional(),
  })
  .strict()
  .refine((value) => value.documentsOverrideReason === undefined || value.stage !== undefined, {
    message: 'an override reason needs a stage',
    path: ['documentsOverrideReason'],
  })
  .refine((value) => value.expectedContact === undefined || value.contact !== undefined, {
    message: 'an expected contact needs a contact',
    path: ['expectedContact'],
  })
  .refine(
    (value) =>
      value.stage !== undefined ||
      value.assignedActorId !== undefined ||
      value.contact !== undefined ||
      value.form !== undefined ||
      value.customValues !== undefined ||
      value.order !== undefined ||
      value.addTags !== undefined ||
      value.removeTags !== undefined,
    { message: 'nothing to change' },
  );
export type UpdateWorkspaceLeadRequest = z.infer<typeof updateWorkspaceLeadRequestSchema>;

/**
 * A customer mail a flow did not queue when staff moved the lead (or a flow
 * that move set off did), so the admin can say so: the flow and its name, the
 * template and its name, and why. `missing` lists the fill-ins the order
 * lacked, for `missing_fill_in`; `compose_failed` is a template that would
 * not render. A mail already sent for the move is never listed.
 */
export const emailSkippedSchema = z.object({
  automation: automationKeySchema,
  flowName: z.string().min(1).max(80),
  template: emailTemplateKeySchema,
  templateName: z.string().min(1).max(80),
  reason: z.enum(['no_sender', 'no_customer_email', 'missing_fill_in', 'compose_failed']),
  missing: z.array(emailFillInNameSchema).optional(),
});
export type EmailSkipped = z.infer<typeof emailSkippedSchema>;

/**
 * The updated lead and the timeline entries the change wrote (none for a
 * no-op), the stages it can move to now and the mails the move's rules
 * skipped (one entry per skipped rule; absent when none).
 */
export const updateWorkspaceLeadResponseSchema = z.object({
  lead: leadDetailSchema,
  activities: z.array(leadActivitySchema),
  allowedMoves: z.array(leadStageSchema),
  emailSkipped: z.array(emailSkippedSchema).max(200).optional(),
  requestId: requestIdSchema,
});
export type UpdateWorkspaceLeadResponse = z.infer<typeof updateWorkspaceLeadResponseSchema>;

export const createLeadNoteRequestSchema = z
  .object({ body: z.string().trim().min(1).max(4000) })
  .strict();
export type CreateLeadNoteRequest = z.infer<typeof createLeadNoteRequestSchema>;

export const createLeadNoteResponseSchema = z.object({
  activity: leadActivitySchema,
  requestId: requestIdSchema,
});
export type CreateLeadNoteResponse = z.infer<typeof createLeadNoteResponseSchema>;

export const createLeadTaskRequestSchema = z
  .object({
    title: leadTaskTitleSchema,
    dueAt: isoDateTimeSchema.nullable().optional(),
    assignedActorId: z.uuid().nullable().optional(),
  })
  .strict();
export type CreateLeadTaskRequest = z.infer<typeof createLeadTaskRequestSchema>;

/**
 * `POST /workspaces/:id/tasks`: a plain task, with the same fields and checks
 * as a lead's task (a title of 1–200 characters, a due date sent as its day at
 * noon UTC or null, an active member or null). `503 plain_tasks_unavailable`
 * until migration 0038 is applied.
 */
export const createPlainTaskRequestSchema = createLeadTaskRequestSchema;
export type CreatePlainTaskRequest = CreateLeadTaskRequest;

/** `PATCH /workspaces/:id/tasks/:taskId`: completing sets `completedAt`; reopening clears it. */
export const updateLeadTaskRequestSchema = z
  .object({
    title: leadTaskTitleSchema.optional(),
    dueAt: isoDateTimeSchema.nullable().optional(),
    assignedActorId: z.uuid().nullable().optional(),
    status: leadTaskStatusSchema.optional(),
  })
  .strict()
  .refine((value) => Object.values(value).some((field) => field !== undefined), {
    message: 'nothing to change',
  });
export type UpdateLeadTaskRequest = z.infer<typeof updateLeadTaskRequestSchema>;

export const leadTaskResponseSchema = z.object({
  task: leadTaskSchema,
  requestId: requestIdSchema,
});
export type LeadTaskResponse = z.infer<typeof leadTaskResponseSchema>;

/**
 * Moving a lead to the trash and back: the lead and the timeline entry, which
 * is null when the lead was already where the request asked (both calls are
 * idempotent).
 */
export const leadTrashResponseSchema = z.object({
  lead: leadDetailSchema,
  activity: leadActivitySchema.nullable(),
  requestId: requestIdSchema,
});
export type LeadTrashResponse = z.infer<typeof leadTrashResponseSchema>;

/**
 * `POST /workspaces/:id/leads/:leadId/customer-emails` — queue a mail to the
 * lead's customer, sent by the outbox from the site's own sender within a
 * minute. Refused while the site cannot send (`feature_not_ready`) and when
 * the lead lacks what the mail needs (`conflict`, `details.missing` naming
 * the field: `email`, `simNumber`). `activity` is its timeline entry. The
 * body is either the one hand-sent template or a message staff wrote.
 */
export const queueCustomerEmailRequestSchema = z.union([
  z
    .object({
      /** The one template staff send by hand: a SIM order's Canadian number (Get Canada Sim's "email the customer this number?"). */
      template: z.literal('sim_number_ready'),
    })
    .strict(),
  /** A message staff wrote themselves (the lead's Mail tab): plain text, to the lead's own address. */
  z
    .object({
      subject: z
        .string()
        .trim()
        .min(1)
        .max(150)
        .refine((value) => !/[\r\n]/.test(value), 'Single-line subject'),
      body: z.string().trim().min(1).max(3500),
    })
    .strict(),
]);
export type QueueCustomerEmailRequest = z.infer<typeof queueCustomerEmailRequestSchema>;

export const queueCustomerEmailResponseSchema = z.object({
  activity: leadActivitySchema,
  requestId: requestIdSchema,
});
export type QueueCustomerEmailResponse = z.infer<typeof queueCustomerEmailResponseSchema>;

/**
 * `POST /workspaces/:id/leads/:leadId/opened` — the lead page tells the
 * backend it was opened by someone who works leads, which clears its "New"
 * badge for the whole team. Idempotent: `activity` is the timeline entry the
 * first open wrote, null when it was already opened.
 */
export const markLeadOpenedResponseSchema = z.object({
  activity: leadActivitySchema.nullable(),
  requestId: requestIdSchema,
});
export type MarkLeadOpenedResponse = z.infer<typeof markLeadOpenedResponseSchema>;

/**
 * `GET /workspaces/:id/tasks` — tasks across the workspace's active leads,
 * and with `plain=include` its plain tasks too, soonest due first (undated
 * last); `done` tasks come most recently completed first instead. Defaults to
 * the caller's unfinished tasks.
 */
/** Whose tasks: `me`, `none` (unassigned), `all` (the whole team) or one member's actor id. */
export const taskAssigneeFilterSchema = z.union([z.enum(['me', 'none', 'all']), z.uuid()]);
export type TaskAssigneeFilter = z.infer<typeof taskAssigneeFilterSchema>;

/** One status, or `active` for all unfinished stages. */
export const taskStatusFilterSchema = z.union([leadTaskStatusSchema, z.literal('active')]);
export type TaskStatusFilter = z.infer<typeof taskStatusFilterSchema>;

export const listWorkspaceTasksQuerySchema = z.object({
  assignee: taskAssigneeFilterSchema.optional(),
  status: taskStatusFilterSchema.optional(),
  /** Only tasks completed on or after this day (00:00 UTC); a task never completed never is. */
  completedSince: z.iso.date().optional(),
  /** Only tasks due on or before this day: the follow-ups due (undated tasks never are). */
  dueBy: leadDueBySchema.optional(),
  /**
   * `include` lists plain tasks (no lead) beside the lead tasks. Without it
   * they are left out, so an admin from before plain tasks, whose list schema
   * requires every item's lead, still reads the page.
   */
  plain: z.literal('include').optional(),
  page: z.coerce.number().int().positive().optional(),
  pageSize: z.coerce.number().int().positive().max(200).optional(),
});
export type ListWorkspaceTasksQuery = z.infer<typeof listWorkspaceTasksQuerySchema>;

export const workspaceTaskSchema = leadTaskSchema.extend({
  /** The task's lead; null for a plain task. */
  lead: z
    .object({
      id: z.uuid(),
      leadType: leadTypeSchema,
      stage: leadStageSchema,
      contact: leadContactSchema,
      /** The website's own number for it (`MS-101`), which staff know it by. */
      externalRef: leadExternalRefSchema.nullable().optional(),
    })
    .nullable(),
});
export type WorkspaceTask = z.infer<typeof workspaceTaskSchema>;

export const listWorkspaceTasksResponseSchema = z.object({
  tasks: z.array(workspaceTaskSchema),
  page: pageInfoSchema,
  access: leadAccessSchema,
  requestId: requestIdSchema,
});
export type ListWorkspaceTasksResponse = z.infer<typeof listWorkspaceTasksResponseSchema>;

/** `POST …/change-requests/:changeRequestId/approve|reject`: the version staff saw. */
export const resolveChangeRequestRequestSchema = z
  .object({ expectedVersion: z.int().positive() })
  .strict();
export type ResolveChangeRequestRequest = z.infer<typeof resolveChangeRequestRequestSchema>;

/** Why a change decision's email was not queued (the decision itself stands). */
export const changeDecisionEmailSkippedSchema = z.object({
  template: z.enum(['change_approved', 'change_rejected']),
  reason: z.enum(['no_sender', 'no_customer_email', 'missing_fill_in']),
  missing: z.array(z.enum(EMAIL_FILL_IN_KEYS)).optional(),
});
export type ChangeDecisionEmailSkipped = z.infer<typeof changeDecisionEmailSkippedSchema>;

export const resolveChangeRequestResponseSchema = z.object({
  lead: leadDetailSchema,
  activities: z.array(leadActivitySchema),
  allowedMoves: z.array(leadStageSchema),
  emailSkipped: changeDecisionEmailSkippedSchema.optional(),
  requestId: requestIdSchema,
});
export type ResolveChangeRequestResponse = z.infer<typeof resolveChangeRequestResponseSchema>;

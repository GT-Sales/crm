import { z } from 'zod';

import { isoDateTimeSchema, pageInfoSchema, requestIdSchema } from './common';
import { isCalendarDate } from './lead-fields';
import { LEAD_TAG_MAX_LENGTH } from './lead-tags';
import {
  LEAD_PROPERTY_OPERATORS,
  filterableLeadProperties,
  leadPropertyOperators,
  type LeadPropertyOperator,
} from './lead-properties';
import {
  attributionSchema,
  leadContactSchema,
  leadExternalRefSchema,
  leadStatusSchema,
  leadTypeSchema,
} from './leads';
import { codePropertyCatalog, propertyKeySchema, type PropertyCatalog } from './properties';

/**
 * Staff lead visibility — `GET /workspaces/:id/leads` and the board. Caller:
 * staff session with `workspace.read` (every role); contact details are
 * included only for roles that work leads or money, and only those roles may
 * search, filter by properties, sort by name or a property, or request property
 * columns, since those reveal contact or form details. Leads are created and updated by the website
 * flow in `leads.ts`; staff work them through `lead-work.ts`.
 */

/** A working stage key (`new`, `contacted`, `won`…); the type's catalogue entry lists the valid ones. */
export const leadStageSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[a-z0-9_]+$/, 'lower_snake_case stage');
export type LeadStage = z.infer<typeof leadStageSchema>;

/** `me`, `none` (unassigned) or one member's actor id. */
export const leadAssigneeFilterSchema = z.union([z.enum(['me', 'none']), z.uuid()]);
export type LeadAssigneeFilter = z.infer<typeof leadAssigneeFilterSchema>;

/**
 * Active leads, or the soft-deleted ones (the archive). `trash` is the
 * deprecated name of `archived`, still accepted so deployed clients work.
 */
export const leadViewSchema = z.enum(['active', 'archived', 'trash']);
export type LeadView = z.infer<typeof leadViewSchema>;

/** The view a request means: the legacy `trash` is `archived`; none is `active`. */
export function normalizeLeadView(view: LeadView | undefined): 'active' | 'archived' {
  return view === 'archived' || view === 'trash' ? 'archived' : 'active';
}

/** Free-text search over name, email, phone and external reference. */
export const leadSearchSchema = z.string().trim().min(1).max(100);

/**
 * A calendar day, `YYYY-MM-DD`, by which a follow-up counts as due: the
 * viewer's own today, sent by the admin, since task due dates are calendar
 * days (stored at noon UTC) and "today" depends on where staff are.
 */
export const leadDueBySchema = z.iso.date();

export const leadPropertyFilterValueSchema = z.union([
  z.string().max(200),
  z.number().finite().min(-1e12).max(1e12),
  z.boolean(),
  z.array(z.string().min(1).max(200)).min(1).max(20),
]);
export type LeadPropertyFilterValue = z.infer<typeof leadPropertyFilterValueSchema>;

export const leadPropertyFilterSchema = z
  .object({
    key: propertyKeySchema,
    op: z.enum(LEAD_PROPERTY_OPERATORS),
    value: leadPropertyFilterValueSchema.optional(),
  })
  .strict()
  .superRefine((filter, ctx) => {
    if (filter.op === 'empty' || filter.op === 'notEmpty') {
      if (filter.value !== undefined) {
        ctx.addIssue({
          code: 'custom',
          message: `${filter.op} does not take a value`,
          path: ['value'],
        });
      }
      return;
    }
    if (filter.value === undefined) {
      ctx.addIssue({
        code: 'custom',
        message: `${filter.op} requires a value`,
        path: ['value'],
      });
      return;
    }
    if (filter.op === 'in') {
      if (!Array.isArray(filter.value)) {
        ctx.addIssue({
          code: 'custom',
          message: 'in requires an array of 1 to 20 values',
          path: ['value'],
        });
      }
      return;
    }
    if (Array.isArray(filter.value)) {
      ctx.addIssue({
        code: 'custom',
        message: `${filter.op} does not accept an array value`,
        path: ['value'],
      });
    }
  });
export type LeadPropertyFilter = z.infer<typeof leadPropertyFilterSchema>;

export const leadPropertyFilterListSchema = z.array(leadPropertyFilterSchema).max(10);

export const leadWhereSchema = z
  .string()
  .max(2000)
  .transform((raw, ctx): unknown => {
    try {
      return JSON.parse(raw);
    } catch {
      ctx.addIssue({ code: 'custom', message: 'invalid JSON filter list' });
      return z.NEVER;
    }
  })
  .pipe(leadPropertyFilterListSchema);

export const LEAD_SORT_DIRECTIONS = ['asc', 'desc'] as const;
export type LeadSortDirection = (typeof LEAD_SORT_DIRECTIONS)[number];

export const LEAD_BUILTIN_SORT_FIELDS = [
  'createdAt',
  'updatedAt',
  'fullName',
  'externalRef',
] as const;
export type LeadBuiltinSortField = (typeof LEAD_BUILTIN_SORT_FIELDS)[number];
export type LeadSortField = LeadBuiltinSortField | `prop.${string}`;

export const leadSortSchema = z
  .string()
  .regex(
    /^(?:createdAt|updatedAt|fullName|externalRef|prop\.[a-z][A-Za-z0-9_]{0,63}):(?:asc|desc)$/,
    'sort must be <field>:<asc|desc>',
  );
export type LeadSort = z.infer<typeof leadSortSchema>;

export interface ParsedLeadSort {
  readonly field: LeadSortField;
  readonly propertyKey?: string;
  readonly direction: LeadSortDirection;
}

export function parseLeadSort(sort: string): ParsedLeadSort | undefined {
  const checked = leadSortSchema.safeParse(sort);
  if (!checked.success) return undefined;
  const colon = checked.data.lastIndexOf(':');
  const fieldPart = checked.data.slice(0, colon);
  const dirPart = checked.data.slice(colon + 1);
  const direction: LeadSortDirection = dirPart === 'asc' ? 'asc' : 'desc';
  if (
    fieldPart === 'createdAt' ||
    fieldPart === 'updatedAt' ||
    fieldPart === 'fullName' ||
    fieldPart === 'externalRef'
  ) {
    return { field: fieldPart, direction };
  }
  if (fieldPart.startsWith('prop.')) {
    const propertyKey = fieldPart.slice('prop.'.length);
    return { field: `prop.${propertyKey}`, propertyKey, direction };
  }
  return undefined;
}

export const leadColumnsListSchema = z.array(propertyKeySchema).min(1).max(6);

export const leadColumnsSchema = z
  .string()
  .min(1)
  .max(400)
  .transform((raw) => raw.split(','))
  .pipe(leadColumnsListSchema)
  .transform((keys) => [...new Set(keys)]);

/**
 * Checks one parsed filter against the site's property catalogue (the code
 * catalogue when none is given) and the given lead type, when present.
 */
export function isValidLeadPropertyFilter(
  filter: LeadPropertyFilter,
  leadType?: string,
  catalog: PropertyCatalog = codePropertyCatalog,
): boolean {
  const property = filterableLeadProperties(leadType, catalog).find(
    (entry) => entry.key === filter.key,
  );
  if (!property) return false;
  if (!leadPropertyOperators(property.kind).includes(filter.op)) return false;

  if (filter.op === 'empty' || filter.op === 'notEmpty') {
    return filter.value === undefined;
  }

  const value = filter.value;
  if (value === undefined) return false;

  switch (property.kind) {
    case 'text':
    case 'longText':
    case 'email':
    case 'phone':
    case 'url':
      return typeof value === 'string' && value.trim().length > 0 && value.length <= 200;
    case 'choice': {
      const allowed =
        leadType !== undefined && property.options
          ? new Set(property.options.map((option) => option.value))
          : undefined;
      if (filter.op === 'eq') {
        if (typeof value !== 'string' || value.length === 0 || value.length > 200) return false;
        return allowed ? allowed.has(value) : true;
      }
      if (filter.op === 'in') {
        if (!Array.isArray(value) || value.length === 0 || value.length > 20) return false;
        return value.every(
          (item) =>
            typeof item === 'string' &&
            item.length > 0 &&
            item.length <= 200 &&
            (allowed ? allowed.has(item) : true),
        );
      }
      return false;
    }
    case 'date':
      return typeof value === 'string' && isCalendarDate(value);
    case 'dateTime':
      return typeof value === 'string' && z.iso.datetime().safeParse(value).success;
    case 'count':
      return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 10_000;
    case 'number':
      return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 1e12;
    case 'money':
      return typeof value === 'number' && Number.isInteger(value) && Math.abs(value) <= 1e12;
    case 'yesNo':
      return typeof value === 'boolean';
  }
}

export function areValidLeadPropertyFilters(
  filters: readonly LeadPropertyFilter[],
  leadType?: string,
  catalog: PropertyCatalog = codePropertyCatalog,
): boolean {
  return filters.every((filter) => isValidLeadPropertyFilter(filter, leadType, catalog));
}

/**
 * What a list's `where` may also name beside the site's properties: the
 * lead's own source (its `source` label, exactly), when it was received and
 * its tags (any of those given, whatever their capitals).
 * No property has these keys. Only the inbox's reads take them (list, board,
 * export, saved views); a flow's conditions and the dashboard do not.
 */
export const LEAD_OWN_FILTER_OPERATORS = {
  source: ['in'],
  createdAt: ['eq', 'gte', 'lte'],
  tag: ['in'],
} as const satisfies Record<string, readonly LeadPropertyOperator[]>;
export type LeadOwnFilterKey = keyof typeof LEAD_OWN_FILTER_OPERATORS;

export function isLeadOwnFilterKey(key: string): key is LeadOwnFilterKey {
  return Object.hasOwn(LEAD_OWN_FILTER_OPERATORS, key);
}

/**
 * The start of a calendar day where staff are, with its offset
 * (`2026-12-23T00:00:00+06:00`): the day they picked and the instant it
 * began, so "received on" means the same leads for whoever opens the view.
 */
export const leadReceivedDaySchema = z.iso
  .datetime({ offset: true })
  .regex(/^\d{4}-\d{2}-\d{2}T00:00:00(?:Z|[+-]\d{2}:\d{2})$/, 'the start of a day');

/** `isValidLeadPropertyFilter`, and the lead's own source and received day. */
export function isValidLeadListFilter(
  filter: LeadPropertyFilter,
  leadType?: string,
  catalog: PropertyCatalog = codePropertyCatalog,
): boolean {
  if (!isLeadOwnFilterKey(filter.key)) return isValidLeadPropertyFilter(filter, leadType, catalog);
  const operators: readonly LeadPropertyOperator[] = LEAD_OWN_FILTER_OPERATORS[filter.key];
  if (!operators.includes(filter.op)) return false;
  return filter.key === 'source' || filter.key === 'tag'
    ? Array.isArray(filter.value) && filter.value.length > 0
    : leadReceivedDaySchema.safeParse(filter.value).success;
}

export function areValidLeadListFilters(
  filters: readonly LeadPropertyFilter[],
  leadType?: string,
  catalog: PropertyCatalog = codePropertyCatalog,
): boolean {
  return filters.every((filter) => isValidLeadListFilter(filter, leadType, catalog));
}

export function isValidLeadSort(
  sort: string,
  leadType?: string,
  catalog: PropertyCatalog = codePropertyCatalog,
): boolean {
  const parsed = parseLeadSort(sort);
  if (!parsed) return false;
  if (parsed.propertyKey === undefined) return true;
  return filterableLeadProperties(leadType, catalog).some(
    (entry) => entry.key === parsed.propertyKey,
  );
}

export function areValidLeadColumns(
  columns: readonly string[],
  leadType?: string,
  catalog: PropertyCatalog = codePropertyCatalog,
): boolean {
  if (columns.length > 6) return false;
  const allowed = new Set(filterableLeadProperties(leadType, catalog).map((entry) => entry.key));
  return columns.every((key) => allowed.has(key));
}

/**
 * `GET /workspaces/:id/leads`: the list's filters, none of them personal. The
 * free-text search is not one of them: it is a customer's name, email or
 * phone, so it travels in a request body (`searchWorkspaceLeadsRequestSchema`)
 * and never in a URL, which proxies and logs keep (issue #83).
 */
export const listWorkspaceLeadsQuerySchema = z.object({
  importBatchId: z.uuid().optional(),
  status: leadStatusSchema.optional(),
  type: leadTypeSchema.optional(),
  stage: leadStageSchema.optional(),
  assignee: leadAssigneeFilterSchema.optional(),
  view: leadViewSchema.optional(),
  /** Only leads with an open task due on or before this day (a follow-up due), most overdue first. */
  dueBy: leadDueBySchema.optional(),
  /** JSON-encoded array of up to 10 property filters combined with AND. */
  where: leadWhereSchema.optional(),
  /** Sort order: `<field>:<asc|desc>` where field is `createdAt`, `updatedAt`, `fullName`, `externalRef`, or `prop.<key>`. */
  sort: leadSortSchema.optional(),
  /** Comma-separated property keys to include in each row's `properties` map (at most 6). */
  columns: leadColumnsSchema.optional(),
  page: z.coerce.number().int().positive().optional(),
  pageSize: z.coerce.number().int().positive().max(200).optional(),
});
export type ListWorkspaceLeadsQuery = z.infer<typeof listWorkspaceLeadsQuerySchema>;
/**
 * What the typed client's `listLeads` takes: the list's filters and, for a
 * search, `q`. With `q` the client posts `searchWorkspaceLeadsRequestSchema`
 * to `/leads/search`; without it the filters go in the `GET`'s query string.
 */
export type ListWorkspaceLeadsQueryInput = Omit<ListWorkspaceLeadsQuery, 'where' | 'columns'> & {
  q?: string;
  where?: string | readonly LeadPropertyFilter[];
  columns?: string | readonly string[];
};

/**
 * `POST /workspaces/:id/leads/search`: the list again, searched. The same
 * filters as the `GET` beside the search text, in the body (`where` and
 * `columns` as lists, not strings), the same authorization and the same
 * response. It reads; it changes nothing.
 */
export const searchWorkspaceLeadsRequestSchema = z
  .object({
    importBatchId: z.uuid().optional(),
    q: leadSearchSchema,
    status: leadStatusSchema.optional(),
    type: leadTypeSchema.optional(),
    stage: leadStageSchema.optional(),
    assignee: leadAssigneeFilterSchema.optional(),
    view: leadViewSchema.optional(),
    dueBy: leadDueBySchema.optional(),
    where: leadPropertyFilterListSchema.optional(),
    sort: leadSortSchema.optional(),
    columns: leadColumnsListSchema.transform((keys) => [...new Set(keys)]).optional(),
    page: z.int().positive().optional(),
    pageSize: z.int().positive().max(200).optional(),
  })
  .strict();
export type SearchWorkspaceLeadsRequest = z.infer<typeof searchWorkspaceLeadsRequestSchema>;

/**
 * What the caller may do with this workspace's leads, so the admin shows only
 * the controls that will work: `contacts` — see names, emails, phones, form
 * details, notes and tasks (and search); `manage` — change stage, assignee and
 * contact details, write notes and tasks; `archive` — archive; `restore` —
 * bring an archived lead back.
 */
export const leadAccessSchema = z.object({
  contacts: z.boolean(),
  manage: z.boolean(),
  /** May archive leads (`lead.archive`). Absent (an older backend) means as `manage`. */
  archive: z.boolean().optional(),
  /** May restore archived leads (`lead.manage`). Absent (an older backend) means as `archive`. */
  restore: z.boolean().optional(),
  /** May open a sealed identity number (`sensitive.reveal`). Absent means no. */
  revealSensitive: z.boolean().optional(),
  /** May email the lead's customer (works leads, and the site can send mail). Absent means no. */
  emailCustomer: z.boolean().optional(),
  /** Replies to this site's mail come back to the CRM and show on the lead. */
  emailReplies: z.boolean().optional(),
  /** May view and download the lead's documents (`document.download`). Absent means no. */
  downloadDocuments: z.boolean().optional(),
  /** May approve or reject the lead's documents (`order.manage`). Absent means no. */
  reviewDocuments: z.boolean().optional(),
  /** May move an order on without its documents approved (`order.override`). Absent means no. */
  overrideDocuments: z.boolean().optional(),
  /** May approve or reject the customer's change request (`lead.manage`). Absent means no. */
  decideChanges: z.boolean().optional(),
  /** May export leads to Excel (`lead.export`). Absent means no. */
  export: z.boolean().optional(),
  /** Sees money (`revenue.view`, the owner): the export offers the commission column. Absent means no. */
  revenue: z.boolean().optional(),
});
export type LeadAccess = z.infer<typeof leadAccessSchema>;

export const leadPropertyValueSchema = z.union([z.string(), z.number(), z.boolean()]);
export type LeadPropertyValue = z.infer<typeof leadPropertyValueSchema>;

/**
 * One row of the admin leads list. `source` is a short human-readable label
 * derived from `attribution` (e.g. `utm:google/cpc`, `referrer:facebook.com`,
 * `partner:MAPLE10` or `direct`) so the list has a source column without every
 * consumer re-deriving it from the raw attribution fields. `openTaskCount` and
 * `nextTaskDueAt` summarise the lead's open tasks (a count and a date, never a
 * task's text, so every role may see them).
 */
export const leadListItemSchema = z.object({
  id: z.uuid(),
  workspaceId: z.uuid(),
  leadType: leadTypeSchema,
  status: leadStatusSchema,
  stage: leadStageSchema,
  contact: leadContactSchema,
  contactId: z.uuid().nullable(),
  assignedActorId: z.uuid().nullable(),
  externalRef: leadExternalRefSchema.nullable(),
  source: z.string().min(1).max(160),
  /** In the order they were added. */
  tags: z.array(z.string().min(1).max(LEAD_TAG_MAX_LENGTH)).optional(),
  attribution: attributionSchema,
  consentVersion: z.string().max(64).nullable(),
  openTaskCount: z.int().nonnegative(),
  nextTaskDueAt: isoDateTimeSchema.nullable(),
  /** No one who works leads has opened it yet: the "New" badge. Absent means no. */
  isNew: z.boolean().optional(),
  /**
   * The type's countdown date from the form (a SIM order's arrival in
   * Canada, `leadCountdownField`), for "6 days left" on lists. Form details:
   * only for roles that see contacts, like the contact fields.
   */
  countdownDate: z.iso.date().nullable().optional(),
  /** The ordered plan's name (the frozen copy, else the plan matched by id or website slug). */
  planName: z.string().max(200).nullable().optional(),
  /** Whether a current passport and visa file is on the lead. */
  documents: z.object({ passport: z.boolean(), visa: z.boolean() }).optional(),
  /** Requested optional property column values; only for callers with contact access. */
  properties: z.record(z.string(), leadPropertyValueSchema).optional(),
  deletedAt: isoDateTimeSchema.nullable(),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
});
export type LeadListItem = z.infer<typeof leadListItemSchema>;

export const listWorkspaceLeadsResponseSchema = z.object({
  leads: z.array(leadListItemSchema),
  page: pageInfoSchema,
  access: leadAccessSchema,
  requestId: requestIdSchema,
});
export type ListWorkspaceLeadsResponse = z.infer<typeof listWorkspaceLeadsResponseSchema>;

/**
 * The board — `GET /workspaces/:id/leads/board?type=…`: one type's active
 * leads by stage, a column per catalogue stage in order (plus a trailing
 * column for any stored stage the catalogue no longer lists, so no lead
 * disappears from the board). Each column carries its full count and its
 * newest `perStage` leads.
 */
export const leadBoardQuerySchema = z.object({
  importBatchId: z.uuid().optional(),
  type: leadTypeSchema,
  assignee: leadAssigneeFilterSchema.optional(),
  /** JSON-encoded array of up to 10 property filters combined with AND. */
  where: leadWhereSchema.optional(),
  perStage: z.coerce.number().int().positive().max(100).optional(),
});
export type LeadBoardQuery = z.infer<typeof leadBoardQuerySchema>;
/** What the typed client's `leadBoard` takes; with `q` it posts to `/leads/board/search`. */
export type LeadBoardQueryInput = Omit<LeadBoardQuery, 'where'> & {
  q?: string;
  where?: string | readonly LeadPropertyFilter[];
};

/** `POST /workspaces/:id/leads/board/search`: the board, searched, with the text in the body. */
export const searchLeadBoardRequestSchema = z
  .object({
    importBatchId: z.uuid().optional(),
    q: leadSearchSchema,
    type: leadTypeSchema,
    assignee: leadAssigneeFilterSchema.optional(),
    where: leadPropertyFilterListSchema.optional(),
    perStage: z.int().positive().max(100).optional(),
  })
  .strict();
export type SearchLeadBoardRequest = z.infer<typeof searchLeadBoardRequestSchema>;

export const leadBoardColumnSchema = z.object({
  stage: leadStageSchema,
  total: z.int().nonnegative(),
  leads: z.array(leadListItemSchema),
});
export type LeadBoardColumn = z.infer<typeof leadBoardColumnSchema>;

export const leadBoardResponseSchema = z.object({
  leadType: leadTypeSchema,
  columns: z.array(leadBoardColumnSchema),
  access: leadAccessSchema,
  requestId: requestIdSchema,
});
export type LeadBoardResponse = z.infer<typeof leadBoardResponseSchema>;

/**
 * Lead counts for the inbox's type tabs — `GET /workspaces/:id/leads/summary`.
 * Only types with at least one active lead appear; `archived` counts the
 * soft-deleted ones (`trash` is the same number, deprecated).
 */
export const leadTypeCountSchema = z.object({
  leadType: leadTypeSchema,
  total: z.int().nonnegative(),
  /** Active leads of the type no one who works leads has opened yet. */
  unopened: z.int().nonnegative().optional(),
  /** With the summary's `dueBy`: active leads of the type with an open task due by then. */
  followUpsDue: z.int().nonnegative().optional(),
  /** With the summary's `usedProperties`: the properties at least one active lead of the type holds a value for. */
  usedProperties: z.array(propertyKeySchema).optional(),
  /** With the summary's `usedProperties`: the active leads' `source` labels, the most common first (at most 200). */
  sources: z.array(z.string().min(1)).optional(),
});
export type LeadTypeCount = z.infer<typeof leadTypeCountSchema>;

export const leadsSummaryQuerySchema = z.object({
  /** Also count each type's leads with a follow-up due on or before this day. */
  dueBy: leadDueBySchema.optional(),
  /** Also name each type's properties that hold data and its sources, so the inbox offers only those. */
  usedProperties: z.literal('1').optional(),
});
export type LeadsSummaryQuery = z.infer<typeof leadsSummaryQuerySchema>;

export const leadsSummaryResponseSchema = z.object({
  types: z.array(leadTypeCountSchema),
  archived: z.int().nonnegative(),
  /** Deprecated: the same number as `archived`. */
  trash: z.int().nonnegative(),
  access: leadAccessSchema,
  requestId: requestIdSchema,
});
export type LeadsSummaryResponse = z.infer<typeof leadsSummaryResponseSchema>;

/** The dashboard's windows, in days back from now (Get Canada Sim's 7 days, 30 days, 3 months). */
export const LEAD_STATS_WINDOWS = [7, 30, 90] as const;

/** `GET /workspaces/:id/leads/stats`: one type's leads in a window; no window is all time. */
export const leadStatsQuerySchema = z
  .object({
    leadType: leadTypeSchema,
    days: z.coerce
      .number()
      .pipe(z.literal([...LEAD_STATS_WINDOWS]))
      .optional(),
  })
  .strict();
export type LeadStatsQuery = z.infer<typeof leadStatsQuerySchema>;

/**
 * Counts only, so every role may read them (as the summary): the type's
 * active leads received in the window by stage, per day (UTC) and by partner
 * code, the type's lost stages left out of those two as Get Canada Sim's
 * dashboard leaves out cancellations. A partner is named by its partner
 * application's company when the site has one under that code.
 */
export const leadStatsResponseSchema = z.object({
  leadType: leadTypeSchema,
  days: z.int().positive().nullable(),
  total: z.int().nonnegative(),
  stages: z.array(z.object({ stage: leadStageSchema, total: z.int().nonnegative() })),
  daily: z.array(z.object({ day: z.iso.date(), total: z.int().nonnegative() })),
  partners: z
    .array(
      z.object({
        code: z.string().min(1).max(64),
        name: z.string().min(1).max(200).nullable(),
        total: z.int().nonnegative(),
      }),
    )
    .max(10),
  requestId: requestIdSchema,
});
export type LeadStatsResponse = z.infer<typeof leadStatsResponseSchema>;

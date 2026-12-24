import { z } from 'zod';
import { leadStatuses } from '@gt-sales/types';
import { analyticsRangeDays } from './analytics';
import { assignableMemberSchema } from './members';
import { pendingInvitationSchema } from './staff-auth';

export const centralSalesRequestSchema = z
  .strictObject({
    exportCsv: z.literal(true).optional(),
    workspaceIds: z
      .array(z.uuid().toLowerCase())
      .min(1)
      .max(32)
      .refine((ids) => new Set(ids).size === ids.length),
    from: z.iso
      .date()
      .min(10)
      .refine((day) => day >= '0001-01-01'),
    to: z.iso.date(),
    status: z.enum(['all', ...leadStatuses]),
  })
  .refine(({ from, to }) => from <= to && analyticsRangeDays(from, to) <= 366);
const count = z.number().int().nonnegative();
export const salesCountsSchema = z.strictObject({
  leads: count,
  orders: count,
  sales: count,
  won: count,
});
export const centralSalesResponseSchema = z.strictObject({
  csv: z.string().optional(),
  sites: z.array(salesCountsSchema.extend({ workspaceId: z.uuid() })),
  totals: salesCountsSchema,
  timeZone: z.literal('UTC'),
  requestId: z.uuid(),
});
export type CentralSalesRequest = z.infer<typeof centralSalesRequestSchema>;
export type CentralSalesResponse = z.infer<typeof centralSalesResponseSchema>;

const reportPreferences = z.strictObject({
  days: z.union([z.literal(7), z.literal(30), z.literal(90)]),
  status: z.enum(['all', ...leadStatuses]),
  revision: z.number().int().nonnegative().max(2147483647),
});
export const centralSettingsRequestSchema = z.discriminatedUnion('operation', [
  z.strictObject({ operation: z.literal('read') }),
  reportPreferences.extend({ operation: z.literal('save') }),
]);
export const centralSettingsResponseSchema = reportPreferences.extend({ requestId: z.uuid() });
export type CentralSettingsRequest = z.infer<typeof centralSettingsRequestSchema>;
export type CentralSettingsResponse = z.infer<typeof centralSettingsResponseSchema>;

/** Days the overview counts new leads over, today included (UTC days, as the sales report). */
export const CENTRAL_OVERVIEW_DAYS = 30;
/**
 * One assigned site on the central overview, counts only. A figure this person
 * may not see on the site itself is null: invitations need `staff.invite`, the
 * AI models `integration.manage`.
 */
export const centralOverviewSiteSchema = z.strictObject({
  workspaceId: z.uuid(),
  leads: count,
  staff: count,
  /** Sent and still claimable. */
  pendingInvites: count.nullable(),
  /** Never accepted and too old to claim. */
  expiredInvites: count.nullable(),
  /** Failed or unconfirmed background jobs nobody has settled yet. */
  jobProblems: count,
  /** Active plans whose price is zero. */
  unpricedPlans: count,
  /** Whether the site saved its own Ask AI models. */
  ownModels: z.boolean().nullable(),
});
export const centralOverviewResponseSchema = z.strictObject({
  sites: z.array(centralOverviewSiteSchema),
  days: z.literal(CENTRAL_OVERVIEW_DAYS),
  requestId: z.uuid(),
});
export type CentralOverviewSite = z.infer<typeof centralOverviewSiteSchema>;
export type CentralOverviewResponse = z.infer<typeof centralOverviewResponseSchema>;

/** One site this person may manage staff on: active members and unaccepted invitations. */
export const centralPeopleSiteSchema = z.strictObject({
  workspaceId: z.uuid(),
  members: z.array(assignableMemberSchema),
  /** `expired`: too old to accept; inviting the address again replaces it. */
  invitations: z.array(pendingInvitationSchema.extend({ expired: z.boolean() })),
});
export const centralPeopleResponseSchema = z.strictObject({
  sites: z.array(centralPeopleSiteSchema),
  requestId: z.uuid(),
});
export type CentralPeopleSite = z.infer<typeof centralPeopleSiteSchema>;
export type CentralPeopleResponse = z.infer<typeof centralPeopleResponseSchema>;

/** Rows on one page of the central activity log. */
export const CENTRAL_ACTIVITY_PAGE = 50;
/**
 * `settings`: how a site is set up (plans, email, automations, fields, keys,
 * job posts, branding, AI models, background jobs). `people`: staff access.
 * `records`: what staff did on leads, files, tasks and applicants.
 * `staff`: everything a staff member added or changed anywhere, and each time
 * they signed in; opening, viewing and exporting are left out. `sign_ins`: only
 * the sign-ins.
 */
export const centralActivityKindSchema = z.enum([
  'settings',
  'people',
  'records',
  'staff',
  'sign_ins',
]);
/** The action of a sign-in, the one entry that belongs to no site. */
export const STAFF_SIGNED_IN = 'staff.signed_in';
export type CentralActivityKind = z.infer<typeof centralActivityKindSchema>;
export const centralActivityQuerySchema = z.strictObject({
  kind: centralActivityKindSchema.default('settings'),
  workspaceId: z.uuid().toLowerCase().optional(),
  /** Only what this person did. */
  actorId: z.uuid().toLowerCase().optional(),
  /** `nextCursor` of the page before: the last row's microseconds and id. */
  cursor: z
    .string()
    .regex(/^\d{1,16}_[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/)
    .optional(),
});
export type CentralActivityQuery = z.input<typeof centralActivityQuerySchema>;
export const centralActivityEntrySchema = z.strictObject({
  id: z.uuid(),
  /** Null for a sign-in. */
  workspaceId: z.uuid().nullable(),
  at: z.iso.datetime(),
  /** The recorded action, such as `plan.updated`. */
  action: z.string().min(1),
  /** The staff member's name on that site; null for anyone else, and when they have none. */
  actorName: z.string().nullable(),
  /** How the writer described itself, such as `staff actor` or `scheduler`. */
  actorLabel: z.string(),
  /** Name of the plan, automation, template, field, job post or member; never a customer's. */
  subject: z.string().nullable(),
  /** What `automation.toggled` left the automation as; null for every other action. */
  switchedOn: z.boolean().nullable(),
  /** Label of the stage a lead or an applicant was moved to; null for every other action. */
  stage: z.string().nullable(),
  /** The lead it happened on, when there is one. */
  leadId: z.uuid().nullable(),
});
export const centralActivityResponseSchema = z.strictObject({
  entries: z.array(centralActivityEntrySchema).max(CENTRAL_ACTIVITY_PAGE),
  /** Null on the last page. */
  nextCursor: z.string().nullable(),
  requestId: z.uuid(),
});
export type CentralActivityEntry = z.infer<typeof centralActivityEntrySchema>;
export type CentralActivityResponse = z.infer<typeof centralActivityResponseSchema>;

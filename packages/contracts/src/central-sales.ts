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

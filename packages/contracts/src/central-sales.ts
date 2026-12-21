import { z } from 'zod';
import { leadStatuses } from '@gt-sales/types';
import { analyticsRangeDays } from './analytics';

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

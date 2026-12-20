import { z } from 'zod';
import { leadStatuses } from '@gt-sales/types';
import { analyticsRangeDays } from './analytics';

export const centralSalesRequestSchema = z
  .strictObject({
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
  sites: z.array(salesCountsSchema.extend({ workspaceId: z.uuid() })),
  totals: salesCountsSchema,
  timeZone: z.literal('UTC'),
  requestId: z.uuid(),
});
export type CentralSalesRequest = z.infer<typeof centralSalesRequestSchema>;
export type CentralSalesResponse = z.infer<typeof centralSalesResponseSchema>;

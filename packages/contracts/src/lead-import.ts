import { z } from 'zod';

import { requestIdSchema } from './common';
import { LEAD_TAGS_MAX, leadTagSchema } from './lead-tags';

export const LEAD_IMPORT_MAX_ROWS = 10_000;
export const LEAD_IMPORT_BODY_LIMIT = 8 * 1024 * 1024;
export const LEAD_IMPORT_SOURCE = 'Excel import';

const cell = z.string().max(4_096).optional();
export const leadImportRowSchema = z.strictObject({
  rowNumber: z.int().min(2).max(1_048_576),
  firstName: cell,
  lastName: cell,
  address: cell,
  phone: z.union([z.string().max(4_096), z.number()]).optional(),
  email: cell,
  package: cell,
  price: z.union([z.string().max(4_096), z.number()]).optional(),
  connection: cell,
  invalidReason: z.string().trim().min(1).max(200).optional(),
});

const rows = z
  .array(leadImportRowSchema)
  .min(1)
  .max(LEAD_IMPORT_MAX_ROWS)
  .refine(
    (values) => new Set(values.map(({ rowNumber }) => rowNumber)).size === values.length,
    'Each source row number must be unique',
  );

export const previewLeadImportRequestSchema = z.strictObject({ rows });
export const startLeadImportRequestSchema = z.strictObject({
  batchId: z.uuid(),
  fileName: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .regex(/^[^/\\\p{Cc}]+\.xlsx$/iu),
  assignedActorId: z.uuid().optional(),
  tags: z.array(leadTagSchema).max(LEAD_TAGS_MAX).optional(),
  rows,
});

export const leadImportCountsSchema = z.object({
  total: z.int().nonnegative(),
  unique: z.int().nonnegative(),
  duplicateExisting: z.int().nonnegative(),
  duplicateInFile: z.int().nonnegative(),
  invalid: z.int().nonnegative(),
});
export const leadImportRowResultSchema = z.object({
  rowNumber: z.int().min(2),
  status: z.enum(['unique', 'duplicate_existing', 'duplicate_in_file', 'invalid']),
  messages: z.array(z.string()),
});
export const leadImportBatchSchema = z.object({
  id: z.uuid(),
  fileName: z.string(),
  createdAt: z.iso.datetime(),
  actorId: z.uuid(),
  counts: leadImportCountsSchema,
  processed: z.int().nonnegative(),
  imported: z.int().nonnegative(),
  status: z.enum(['pending', 'completed']),
});
export const previewLeadImportResponseSchema = z.object({
  counts: leadImportCountsSchema,
  rows: z.array(leadImportRowResultSchema),
  requestId: requestIdSchema,
});
export const leadImportBatchResponseSchema = z.object({
  batch: leadImportBatchSchema,
  requestId: requestIdSchema,
});
export const leadImportDetailResponseSchema = leadImportBatchResponseSchema.extend({
  rows: z.array(leadImportRowResultSchema),
});
export const listLeadImportsResponseSchema = z.object({
  batches: z.array(leadImportBatchSchema),
  requestId: requestIdSchema,
});

export type LeadImportRow = z.infer<typeof leadImportRowSchema>;
export type LeadImportRowResult = z.infer<typeof leadImportRowResultSchema>;
export type LeadImportCounts = z.infer<typeof leadImportCountsSchema>;
export type LeadImportBatch = z.infer<typeof leadImportBatchSchema>;
export type PreviewLeadImportRequest = z.infer<typeof previewLeadImportRequestSchema>;
export type StartLeadImportRequest = z.infer<typeof startLeadImportRequestSchema>;
export type PreviewLeadImportResponse = z.infer<typeof previewLeadImportResponseSchema>;
export type LeadImportBatchResponse = z.infer<typeof leadImportBatchResponseSchema>;
export type LeadImportDetailResponse = z.infer<typeof leadImportDetailResponseSchema>;
export type ListLeadImportsResponse = z.infer<typeof listLeadImportsResponseSchema>;

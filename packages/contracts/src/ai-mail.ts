import { z } from 'zod';

import { requestIdSchema } from './common';

/**
 * Ask AI inside Mail: one request, one text back, put in the member's own
 * writing box or shown above the conversation. Nothing is saved or sent: a
 * mail still leaves only through the lead's `customer-emails` route, when the
 * member presses Send.
 *
 * - `reply`: an answer to the customer's latest mail (reads the conversation).
 * - `write`: a mail from the member's own instruction.
 * - `improve`: the member's draft, changed one way.
 * - `summary`: where the conversation stands (reads the conversation).
 */
export const AI_MAIL_LIMITS = {
  maxInstructionChars: 600,
  /** The written mail's own bounds (`queueCustomerEmailRequestSchema`). */
  maxSubjectChars: 150,
  maxBodyChars: 3_500,
  maxSummaryChars: 1_200,
} as const;

export const aiMailChangeSchema = z.enum([
  'fix_grammar',
  'shorter',
  'friendlier',
  'more_formal',
  'clearer',
]);
export type AiMailChange = z.infer<typeof aiMailChangeSchema>;

const instructionSchema = z.string().trim().min(1).max(AI_MAIL_LIMITS.maxInstructionChars);

export const aiMailRequestSchema = z.discriminatedUnion('task', [
  z
    .object({
      task: z.literal('reply'),
      leadId: z.uuid(),
      instruction: instructionSchema.optional(),
    })
    .strict(),
  z.object({ task: z.literal('write'), leadId: z.uuid(), instruction: instructionSchema }).strict(),
  z
    .object({
      task: z.literal('improve'),
      leadId: z.uuid(),
      change: aiMailChangeSchema,
      body: z.string().trim().min(1).max(AI_MAIL_LIMITS.maxBodyChars),
    })
    .strict(),
  z.object({ task: z.literal('summary'), leadId: z.uuid() }).strict(),
]);
export type AiMailRequest = z.infer<typeof aiMailRequestSchema>;

export const aiMailResponseSchema = z.object({
  /** The mail's words, for every task but `summary`; `subject` only for a new mail. */
  draft: z
    .object({
      subject: z.string().min(1).max(AI_MAIL_LIMITS.maxSubjectChars).optional(),
      body: z.string().min(1).max(AI_MAIL_LIMITS.maxBodyChars),
    })
    .optional(),
  summary: z.string().min(1).max(AI_MAIL_LIMITS.maxSummaryChars).optional(),
  requestId: requestIdSchema,
});
export type AiMailResponse = z.infer<typeof aiMailResponseSchema>;

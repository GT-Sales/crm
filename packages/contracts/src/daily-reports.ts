import { z } from 'zod';

import { requestIdSchema } from './common';
import { leadTypeSchema } from './leads';

export const DAILY_REPORT_NOTES_LIMIT = 2000;
export const DAILY_REPORT_OVERDUE_HOURS = 16;

export const dailyReportRoleSchema = z.enum(['manager', 'leads']);
export const dailyReportStatusSchema = z.enum(['working', 'submitted', 'missing', 'overdue']);
export const dailyReportActivityKindSchema = z.enum([
  'stage_move',
  'lead_created',
  'lead_updated',
  'note',
  'assignment',
  'task_created',
  'task_completed',
  'task_updated',
  'email',
  'call',
  'document',
  'lead_archived',
  'lead_restored',
  'change_request',
]);

const count = z.number().int().nonnegative();
const timestamp = z.iso.datetime();
const stageKey = z.string().regex(/^[a-z][a-z0-9_-]{0,79}$/);

export const dailyReportActivitySchema = z.object({
  id: z.uuid(),
  at: timestamp,
  leadId: z.uuid().nullable(),
  kind: dailyReportActivityKindSchema,
  transition: z.object({ leadType: leadTypeSchema, from: stageKey, to: stageKey }).nullable(),
});

const stageTotalSchema = z.object({
  leadType: leadTypeSchema,
  from: stageKey,
  to: stageKey,
  count,
});

export const dailyReportTotalsSchema = z.object({
  leadsWorked: count,
  stageMoves: count,
  leadsCreated: count,
  leadUpdates: count,
  notes: count,
  tasksCreated: count,
  tasksCompleted: count,
  emails: count,
  calls: count,
  actions: count,
  stages: z.array(stageTotalSchema),
});

export const dailyReportDateSchema = z.iso.date();

export const dailyReportNotesSchema = z
  .object({
    challenges: z.string().trim().max(DAILY_REPORT_NOTES_LIMIT),
    nextSteps: z.string().trim().max(DAILY_REPORT_NOTES_LIMIT),
  })
  .strict();

export const dailyReportDateQuerySchema = z
  .object({ date: dailyReportDateSchema.optional() })
  .strict();
export const dailyReportDetailQuerySchema = z.object({ date: dailyReportDateSchema }).strict();

const sessionSchema = z.object({
  id: z.uuid(),
  date: dailyReportDateSchema,
  checkedInAt: timestamp,
  checkedOutAt: timestamp.nullable(),
  durationSeconds: count,
  totals: dailyReportTotalsSchema,
  activity: z.array(dailyReportActivitySchema),
  /** Active drafts are returned only to the employee. */
  notes: dailyReportNotesSchema.nullable(),
});

const daySchema = z.object({
  date: dailyReportDateSchema,
  status: dailyReportStatusSchema,
  checkedInAt: timestamp.nullable(),
  durationSeconds: count,
  totals: dailyReportTotalsSchema,
});

const memberSchema = z.object({
  actorId: z.uuid(),
  displayName: z.string().nullable(),
  role: dailyReportRoleSchema,
});

export const myDailyReportResponseSchema = z.object({
  date: dailyReportDateSchema,
  today: dailyReportDateSchema,
  asOf: timestamp,
  day: daySchema.extend({ sessions: z.array(sessionSchema) }),
  active: sessionSchema.nullable(),
  requestId: requestIdSchema,
});

export const dailyReportCheckInResponseSchema = z.object({
  sessionId: z.uuid(),
  date: dailyReportDateSchema,
  requestId: requestIdSchema,
});

export const dailyReportSaveDraftResponseSchema = z.object({
  notes: dailyReportNotesSchema,
  requestId: requestIdSchema,
});

export const dailyReportCheckoutResponseSchema = z.object({
  session: sessionSchema,
  requestId: requestIdSchema,
});

export const dailyReportTeamResponseSchema = z.object({
  date: dailyReportDateSchema,
  today: dailyReportDateSchema,
  asOf: timestamp,
  members: z.array(
    memberSchema.extend({
      day: daySchema,
      carryover: z
        .object({
          date: dailyReportDateSchema,
          checkedInAt: timestamp,
          status: z.enum(['working', 'overdue']),
        })
        .nullable(),
    }),
  ),
  requestId: requestIdSchema,
});

export const dailyReportMemberResponseSchema = z.object({
  member: memberSchema,
  day: daySchema.extend({ sessions: z.array(sessionSchema) }),
  requestId: requestIdSchema,
});

export type DailyReportActivity = z.infer<typeof dailyReportActivitySchema>;
export type DailyReportTotals = z.infer<typeof dailyReportTotalsSchema>;
export type DailyReportStatus = z.infer<typeof dailyReportStatusSchema>;
export type DailyReportMember = z.infer<typeof memberSchema>;
export type DailyReportSession = z.infer<typeof sessionSchema>;
export type DailyReportDay = z.infer<typeof daySchema>;
export type DailyReportNotes = z.infer<typeof dailyReportNotesSchema>;
export type DailyReportDateQuery = z.infer<typeof dailyReportDateQuerySchema>;
export type MyDailyReportResponse = z.infer<typeof myDailyReportResponseSchema>;
export type DailyReportCheckInResponse = z.infer<typeof dailyReportCheckInResponseSchema>;
export type DailyReportSaveDraftResponse = z.infer<typeof dailyReportSaveDraftResponseSchema>;
export type DailyReportCheckoutResponse = z.infer<typeof dailyReportCheckoutResponseSchema>;
export type DailyReportTeamResponse = z.infer<typeof dailyReportTeamResponseSchema>;
export type DailyReportMemberResponse = z.infer<typeof dailyReportMemberResponseSchema>;

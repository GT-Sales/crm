import { and, asc, eq, isNull, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  DAILY_REPORT_OVERDUE_HOURS,
  dailyReportActivitySchema,
  type DailyReportDay,
  type DailyReportMember,
  type DailyReportMemberResponse,
  type DailyReportNotes,
  type DailyReportSession,
  type DailyReportStatus,
  type DailyReportTeamResponse,
  type MyDailyReportResponse,
} from '@gt-sales/contracts';
import {
  membershipRoles,
  memberships,
  roles,
  staffWorkReportDrafts,
  staffWorkSessions,
  withTenantTx,
  type TenantTransaction,
} from '@gt-sales/db';
import type { Scope } from '../tenant-scope.js';
import {
  combineWorkSummaries,
  loadWorkActivity,
  summarizeWorkActivity,
  workSummarySchema,
  type WorkSummary,
} from './work-activity.js';

export class DailyReportStateError extends Error {
  constructor(
    readonly code: 'work_session_not_found' | 'work_session_closed' | 'daily_reports_unavailable',
    readonly status: 404 | 409 | 503,
  ) {
    super(code);
  }
}

type DateScope = Scope & { date?: string };
type SessionScope = Scope & { sessionId: string };
type SessionWrite = SessionScope & DailyReportNotes;
type Row = typeof staffWorkSessions.$inferSelect;
type SummaryRow = Pick<Row, 'id' | 'day' | 'actorId' | 'checkedInAt' | 'checkedOutAt' | 'summary'>;
type Database = { withTenantTx: typeof withTenantTx };
const emptyNotes: DailyReportNotes = { challenges: '', nextSteps: '' };

const torontoDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Toronto',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

function reportDate(at: Date): string {
  return torontoDate.format(at);
}

async function databaseTime(tx: TenantTransaction): Promise<Date> {
  const [row] = await tx.execute<{ now: string; available: boolean }>(sql`
    select date_trunc('milliseconds', clock_timestamp())::text as now,
      to_regclass('app.staff_work_sessions') is not null
        and to_regclass('app.staff_work_report_drafts') is not null
        and has_table_privilege(current_user, to_regclass('app.staff_work_sessions'), 'SELECT')
        and has_table_privilege(current_user, to_regclass('app.staff_work_report_drafts'), 'SELECT')
        as available
  `);
  if (!row?.available) throw new DailyReportStateError('daily_reports_unavailable', 503);
  return new Date(row.now);
}

/** Serializes the employee's mutations across browsers with a transaction-scoped lock. */
async function lockWorkSession(tx: TenantTransaction, input: Scope) {
  await tx.execute(sql`
    select pg_advisory_xact_lock(hashtextextended(${`daily-report:${input.workspaceId}:${input.actorId}`}, 0))
  `);
}

function personalScope(input: Scope) {
  return and(
    eq(staffWorkSessions.workspaceId, input.workspaceId),
    eq(staffWorkSessions.actorId, input.actorId),
  );
}

function durationSeconds(start: Date, end: Date): number {
  return Math.max(0, Math.floor((end.getTime() - start.getTime()) / 1000));
}

function openStatus(checkedInAt: Date, now: Date): 'overdue' | 'working' {
  return durationSeconds(checkedInAt, now) >= DAILY_REPORT_OVERDUE_HOURS * 3600
    ? 'overdue'
    : 'working';
}

function dayOf(
  date: string,
  sessions: readonly SummaryRow[],
  summaries: readonly WorkSummary[],
  now: Date,
): DailyReportDay {
  const open = sessions.find((session) => session.checkedOutAt === null);
  const status: DailyReportStatus = open
    ? openStatus(open.checkedInAt, now)
    : sessions.length
      ? 'submitted'
      : 'missing';
  return {
    date,
    status,
    checkedInAt: sessions[0]?.checkedInAt.toISOString() ?? null,
    durationSeconds: sessions.reduce(
      (total, session) => total + durationSeconds(session.checkedInAt, session.checkedOutAt ?? now),
      0,
    ),
    totals: combineWorkSummaries(summaries),
  };
}

async function readWorkActivityForSession(
  tx: TenantTransaction,
  workspaceId: string,
  row: SummaryRow,
  now: Date,
) {
  const activity = await loadWorkActivity(tx, {
    workspaceId,
    actorId: row.actorId,
    from: row.checkedInAt,
    to: now,
  });
  return { activity, summary: summarizeWorkActivity(activity) };
}

async function sessionDetail(
  tx: TenantTransaction,
  workspaceId: string,
  row: Row,
  now: Date,
  draft: DailyReportNotes | null,
) {
  const { activity, summary } = row.checkedOutAt
    ? {
        activity: z.array(dailyReportActivitySchema).parse(row.activity),
        summary: workSummarySchema.parse(row.summary),
      }
    : await readWorkActivityForSession(tx, workspaceId, row, now);
  const detail: DailyReportSession = {
    id: row.id,
    date: row.day,
    checkedInAt: row.checkedInAt.toISOString(),
    checkedOutAt: row.checkedOutAt?.toISOString() ?? null,
    durationSeconds: durationSeconds(row.checkedInAt, row.checkedOutAt ?? now),
    activity,
    totals: summary.totals,
    notes: row.checkedOutAt
      ? { challenges: row.challenges ?? '', nextSteps: row.nextSteps ?? '' }
      : draft,
  };
  return { detail, summary };
}

const summaryColumns = {
  id: staffWorkSessions.id,
  day: staffWorkSessions.day,
  actorId: staffWorkSessions.actorId,
  checkedInAt: staffWorkSessions.checkedInAt,
  checkedOutAt: staffWorkSessions.checkedOutAt,
  summary: staffWorkSessions.summary,
};

type RosterMember = {
  actorId: string;
  displayName: string | null;
  acceptedAt: Date | null;
  revokedAt: Date | null;
  status: string;
  role: DailyReportMember['role'] | null;
  owner: boolean;
};

async function teamPeople(tx: TenantTransaction, workspaceId: string) {
  const rows = await tx
    .select({
      actorId: memberships.userId,
      displayName: memberships.displayName,
      acceptedAt: memberships.acceptedAt,
      revokedAt: memberships.revokedAt,
      status: memberships.status,
      role: roles.name,
    })
    .from(memberships)
    .leftJoin(
      membershipRoles,
      and(
        eq(membershipRoles.workspaceId, memberships.workspaceId),
        eq(membershipRoles.membershipId, memberships.id),
      ),
    )
    .leftJoin(roles, and(eq(roles.workspaceId, workspaceId), eq(roles.id, membershipRoles.roleId)))
    .where(and(eq(memberships.workspaceId, workspaceId), eq(memberships.membershipType, 'staff')))
    .orderBy(asc(memberships.createdAt), asc(roles.name));

  const roster = new Map<string, RosterMember>();
  for (const row of rows) {
    if (!row.actorId) continue;
    const person = roster.get(row.actorId) ?? {
      ...row,
      actorId: row.actorId,
      role: null,
      owner: false,
    };
    if (row.role === 'owner') person.owner = true;
    if (row.role === 'manager' || (row.role === 'leads' && !person.role)) person.role = row.role;
    roster.set(row.actorId, person);
  }
  return roster;
}

function teamMember(
  person: RosterMember,
  date: string,
  hasSession: boolean,
): DailyReportMember | undefined {
  if (!hasSession) {
    if (person.owner || !person.role || person.status === 'pending') return;
    if (person.status !== 'active' && (!person.revokedAt || reportDate(person.revokedAt) < date))
      return;
    if (person.acceptedAt && reportDate(person.acceptedAt) > date) return;
  }
  return { actorId: person.actorId, displayName: person.displayName, role: person.role ?? 'leads' };
}

function readOpenDraft(tx: TenantTransaction, workspaceId: string, id: string) {
  return tx
    .select({
      challenges: staffWorkReportDrafts.challenges,
      nextSteps: staffWorkReportDrafts.nextSteps,
    })
    .from(staffWorkReportDrafts)
    .where(
      and(
        eq(staffWorkReportDrafts.workspaceId, workspaceId),
        eq(staffWorkReportDrafts.sessionId, id),
      ),
    )
    .limit(1);
}

async function requiredSession(tx: TenantTransaction, input: SessionScope): Promise<Row> {
  const [row] = await tx
    .select()
    .from(staffWorkSessions)
    .where(and(personalScope(input), eq(staffWorkSessions.id, input.sessionId)))
    .limit(1);
  if (!row) throw new DailyReportStateError('work_session_not_found', 404);
  return row;
}

export class DailyWorkReportsStore {
  constructor(private readonly database: Database = { withTenantTx }) {}

  mine(input: DateScope): Promise<Omit<MyDailyReportResponse, 'requestId'>> {
    return this.database.withTenantTx(input, async (tx) => {
      const now = await databaseTime(tx);
      const today = reportDate(now);
      const date = input.date ?? today;
      const rows = await tx
        .select()
        .from(staffWorkSessions)
        .where(
          and(
            personalScope(input),
            or(eq(staffWorkSessions.day, date), isNull(staffWorkSessions.checkedOutAt)),
          ),
        )
        .orderBy(asc(staffWorkSessions.checkedInAt), asc(staffWorkSessions.id));
      const active = rows.find((row) => row.checkedOutAt === null);
      const draft = active
        ? ((await readOpenDraft(tx, input.workspaceId, active.id))[0] ?? emptyNotes)
        : null;
      const resolved = await Promise.all(
        rows.map(async (row) => ({
          row,
          ...(await sessionDetail(
            tx,
            input.workspaceId,
            row,
            now,
            row.id === active?.id ? draft : null,
          )),
        })),
      );
      const todayRows = resolved.filter(({ row }) => row.day === date);
      return {
        date,
        today,
        asOf: now.toISOString(),
        day: {
          ...dayOf(
            date,
            todayRows.map(({ row }) => row),
            todayRows.map(({ summary }) => summary),
            now,
          ),
          sessions: todayRows.map(({ detail }) => detail),
        },
        active: resolved.find(({ row }) => row.id === active?.id)?.detail ?? null,
      };
    });
  }

  checkIn(input: Scope): Promise<{ sessionId: string; date: string }> {
    return this.database.withTenantTx(input, async (tx) => {
      await lockWorkSession(tx, input);
      const now = await databaseTime(tx);
      const [existing] = await tx
        .select({ sessionId: staffWorkSessions.id, date: staffWorkSessions.day })
        .from(staffWorkSessions)
        .where(and(personalScope(input), isNull(staffWorkSessions.checkedOutAt)));
      if (existing) return existing;
      const [inserted] = await tx
        .insert(staffWorkSessions)
        .values({
          workspaceId: input.workspaceId,
          actorId: input.actorId,
          day: reportDate(now),
          checkedInAt: now,
        })
        .returning({ sessionId: staffWorkSessions.id, date: staffWorkSessions.day });
      if (!inserted) throw new Error('work session insert did not return a row');
      return inserted;
    });
  }

  saveDraft(input: SessionWrite): Promise<DailyReportNotes> {
    return this.database.withTenantTx(input, async (tx) => {
      await lockWorkSession(tx, input);
      await databaseTime(tx);
      const row = await requiredSession(tx, input);
      if (row.checkedOutAt) throw new DailyReportStateError('work_session_closed', 409);
      const { challenges, nextSteps } = input;
      await tx
        .insert(staffWorkReportDrafts)
        .values({
          workspaceId: input.workspaceId,
          actorId: input.actorId,
          sessionId: input.sessionId,
          challenges,
          nextSteps,
        })
        .onConflictDoUpdate({
          target: [staffWorkReportDrafts.workspaceId, staffWorkReportDrafts.sessionId],
          set: { challenges, nextSteps },
        });
      return { challenges, nextSteps };
    });
  }

  checkout(input: SessionWrite): Promise<DailyReportSession> {
    return this.database.withTenantTx(input, async (tx) => {
      await lockWorkSession(tx, input);
      const now = await databaseTime(tx);
      const row = await requiredSession(tx, input);
      if (row.checkedOutAt)
        return (await sessionDetail(tx, input.workspaceId, row, now, null)).detail;
      const { summary, activity } = await readWorkActivityForSession(
        tx,
        input.workspaceId,
        row,
        now,
      );
      const [closed] = await tx
        .update(staffWorkSessions)
        .set({
          checkedOutAt: now,
          summary,
          activity,
          challenges: input.challenges,
          nextSteps: input.nextSteps,
        })
        .where(and(personalScope(input), eq(staffWorkSessions.id, input.sessionId)))
        .returning();
      if (!closed) throw new Error('work session checkout did not return a row');
      await tx
        .delete(staffWorkReportDrafts)
        .where(
          and(
            eq(staffWorkReportDrafts.workspaceId, input.workspaceId),
            eq(staffWorkReportDrafts.sessionId, input.sessionId),
          ),
        );
      return (await sessionDetail(tx, input.workspaceId, closed, now, null)).detail;
    });
  }

  team(input: DateScope): Promise<Omit<DailyReportTeamResponse, 'requestId'>> {
    return this.database.withTenantTx(input, async (tx) => {
      const now = await databaseTime(tx);
      const today = reportDate(now);
      const date = input.date ?? today;
      const roster = await teamPeople(tx, input.workspaceId);
      const rows = await tx
        .select(summaryColumns)
        .from(staffWorkSessions)
        .where(
          and(
            eq(staffWorkSessions.workspaceId, input.workspaceId),
            date === today
              ? or(eq(staffWorkSessions.day, date), isNull(staffWorkSessions.checkedOutAt))
              : eq(staffWorkSessions.day, date),
          ),
        )
        .orderBy(asc(staffWorkSessions.checkedInAt), asc(staffWorkSessions.id));
      const byPerson = new Map<string, SummaryRow[]>();
      for (const row of rows) {
        const sessions = byPerson.get(row.actorId) ?? [];
        sessions.push(row);
        byPerson.set(row.actorId, sessions);
      }

      const members: DailyReportTeamResponse['members'] = [];
      for (const [id, person] of roster) {
        const personRows = byPerson.get(id) ?? [];
        const sessions = personRows.filter((row) => row.day === date);
        // Someone who has left the team or changed role can no longer check out, so
        // their open shift is not carried into today. It stays on its own date.
        const earlier =
          person.status === 'active' && person.role && !person.owner
            ? personRows.find((row) => row.day < date && row.checkedOutAt === null)
            : undefined;
        const member = teamMember(person, date, sessions.length > 0 || earlier !== undefined);
        if (!member) continue;
        const summaries = await Promise.all(
          sessions.map(async (row) =>
            row.checkedOutAt
              ? workSummarySchema.parse(row.summary)
              : (await readWorkActivityForSession(tx, input.workspaceId, row, now)).summary,
          ),
        );
        members.push({
          ...member,
          day: dayOf(date, sessions, summaries, now),
          carryover: earlier
            ? {
                date: earlier.day,
                checkedInAt: earlier.checkedInAt.toISOString(),
                status: openStatus(earlier.checkedInAt, now),
              }
            : null,
        });
      }
      return { date, today, asOf: now.toISOString(), members };
    });
  }

  member(
    input: Scope & { memberId: string; date: string },
  ): Promise<Omit<DailyReportMemberResponse, 'requestId'>> {
    return this.database.withTenantTx(input, async (tx) => {
      const now = await databaseTime(tx);
      const rows = await tx
        .select()
        .from(staffWorkSessions)
        .where(
          and(
            eq(staffWorkSessions.workspaceId, input.workspaceId),
            eq(staffWorkSessions.actorId, input.memberId),
            eq(staffWorkSessions.day, input.date),
          ),
        )
        .orderBy(asc(staffWorkSessions.checkedInAt), asc(staffWorkSessions.id));
      const roster = await teamPeople(tx, input.workspaceId);
      const person = roster.get(input.memberId);
      const member = person && teamMember(person, input.date, rows.length > 0);
      if (!member) throw new DailyReportStateError('work_session_not_found', 404);
      const sessions = await Promise.all(
        rows.map((row) => sessionDetail(tx, input.workspaceId, row, now, null)),
      );
      return {
        member,
        day: {
          ...dayOf(
            input.date,
            rows,
            sessions.map(({ summary }) => summary),
            now,
          ),
          sessions: sessions.map(({ detail }) => detail),
        },
      };
    });
  }
}

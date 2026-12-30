import { and, asc, desc, eq, gte, isNull, lt, lte, sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  agentPerformanceSettingsSchema,
  commissionTermsSchema,
  goalPeriodSchema,
  leadTypeCatalog,
  type AgentGoal,
  type AgentGoalAdministrationResponse,
  type AgentGoalWithCommission,
  type AgentPerformanceResponse,
  type AgentPerformanceSettings,
  type AgentTeamGoalsResponse,
  type CommissionTerms,
  type GoalCreate,
  type GoalEdit,
  type LeaderboardEntry,
  type LeaderboardPeriod,
} from '@gt-sales/contracts';
import {
  agentCommissionSettings,
  agentConversions,
  agentGoals,
  agentPerformanceSettings,
  memberships,
  membershipRoles,
  roles,
  withTenantTx,
  type TenantTransaction,
} from '@gt-sales/db';

import type { Scope } from '../tenant-scope.js';
import {
  addDays,
  commissionAmount,
  daysBetween,
  nextPeriod,
  periodRange,
  previousPeriod,
  reportingDay,
} from './agent-goal-periods.js';

type Tx = TenantTransaction;
type Goal = typeof agentGoals.$inferSelect;
type Database = { withTenantTx: typeof withTenantTx };
const defaults: AgentPerformanceSettings = {
  rules: {},
  defaultCommission: { model: 'per_conversion', amountMinor: 0 },
};

export class AgentPerformanceError extends Error {
  constructor(
    readonly code:
      | 'agent_performance_not_found'
      | 'goal_period_conflict'
      | 'goal_state_conflict'
      | 'validation_error'
      | 'feature_not_ready',
    readonly status: 400 | 404 | 409 | 503,
  ) {
    super(code);
  }
}

function torontoMidnight(day: string) {
  return sql`(${day}::date::timestamp at time zone 'America/Toronto')`;
}

async function ready(tx: Tx) {
  const [row] = await tx.execute<{ configured: boolean }>(sql`
    select coalesce(has_table_privilege(current_user, to_regclass('app.agent_goals'), 'SELECT'), false) as configured
  `);
  if (!row?.configured) throw new AgentPerformanceError('feature_not_ready', 503);
}

async function lock(tx: Tx, workspaceId: string) {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`agent-goals:${workspaceId}`}, 0))`,
  );
}

async function databaseNow(tx: Tx) {
  const [row] = await tx.execute<{ now: string }>(sql`select clock_timestamp()::text as now`);
  if (!row) throw new Error('Missing database clock.');
  return new Date(row.now);
}

async function roster(tx: Tx, workspaceId: string) {
  return tx
    .select({ actorId: sql<string>`${memberships.userId}`, name: memberships.displayName })
    .from(memberships)
    .innerJoin(
      membershipRoles,
      and(
        eq(membershipRoles.workspaceId, workspaceId),
        eq(membershipRoles.membershipId, memberships.id),
      ),
    )
    .innerJoin(roles, and(eq(roles.workspaceId, workspaceId), eq(roles.id, membershipRoles.roleId)))
    .where(
      and(
        eq(memberships.workspaceId, workspaceId),
        eq(memberships.membershipType, 'staff'),
        eq(memberships.status, 'active'),
      ),
    )
    .groupBy(memberships.userId, memberships.displayName)
    .having(
      sql`bool_or(${roles.name} = 'leads') and not bool_or(${roles.name} in ('owner', 'manager'))`,
    )
    .orderBy(asc(memberships.displayName), asc(memberships.userId));
}

async function requireAgent(tx: Tx, workspaceId: string, actorId: string) {
  if (!(await roster(tx, workspaceId)).some((agent) => agent.actorId === actorId)) {
    throw new AgentPerformanceError('agent_performance_not_found', 404);
  }
}

function goalStatus(goal: Goal, now: Date): AgentGoal['status'] {
  if (goal.startsAt > now) return 'scheduled';
  if (goal.endsAt <= now) return 'ended';
  return 'active';
}

function progress(
  goal: Goal,
  conversions: number,
  now: Date,
  agentName: string | null = null,
): AgentGoal {
  return {
    id: goal.id,
    actorId: goal.actorId,
    agentName,
    period: goalPeriodSchema.parse(goal.period),
    startDay: goal.startDay,
    throughDay: addDays(goal.endDay, -1),
    startsAt: goal.startsAt.toISOString(),
    endsAt: goal.endsAt.toISOString(),
    target: goal.target,
    conversions,
    renew: goal.renew,
    status: goalStatus(goal, now),
  };
}

function financial(
  goal: Goal,
  conversions: number,
  now: Date,
  agentName: string | null = null,
): AgentGoalWithCommission {
  const terms = commissionTermsSchema.parse({ model: goal.model, amountMinor: goal.amountMinor });
  return {
    ...progress(goal, conversions, now, agentName),
    terms,
    earnedMinor: goal.paidMinor ?? commissionAmount(terms, conversions, goal.target),
    paidAt: goal.paidAt?.toISOString() ?? null,
    paidMinor: goal.paidMinor,
  };
}

const storedRulesSchema = z.record(
  z.string(),
  z.object({ qualifying: z.array(z.string()), reversals: z.array(z.string()) }),
);

/** Saved rules may name a stage or lead type that has since been removed; skip those on read. */
function knownStageRules(stored: unknown) {
  const catalog = new Map(Object.entries(leadTypeCatalog));
  const saved = storedRulesSchema.parse(stored);
  return Object.fromEntries(
    Object.entries(saved).flatMap(([type, { qualifying, reversals }]) => {
      const definition = catalog.get(type);
      if (!definition) return [];
      const known = new Set(definition.stages.map(({ key }) => String(key)));
      const keep = (keys: string[]) => keys.filter((key) => known.has(key));
      return [[type, { qualifying: keep(qualifying), reversals: keep(reversals) }]];
    }),
  );
}

async function settings(tx: Tx, workspaceId: string): Promise<AgentPerformanceSettings> {
  const [row] = await tx
    .select()
    .from(agentPerformanceSettings)
    .where(eq(agentPerformanceSettings.workspaceId, workspaceId));
  return row
    ? agentPerformanceSettingsSchema.parse({
        rules: knownStageRules(row.stageRules),
        defaultCommission: { model: row.defaultModel, amountMinor: row.defaultAmountMinor },
      })
    : defaults;
}

async function commissionOverride(tx: Tx, workspaceId: string, actorId: string) {
  const [row] = await tx
    .select({
      model: agentCommissionSettings.model,
      amountMinor: agentCommissionSettings.amountMinor,
    })
    .from(agentCommissionSettings)
    .where(
      and(
        eq(agentCommissionSettings.workspaceId, workspaceId),
        eq(agentCommissionSettings.actorId, actorId),
      ),
    );
  return row ? commissionTermsSchema.parse(row) : null;
}

function countedGoals(tx: Tx, workspaceId: string, actorId?: string) {
  return tx
    .select({
      goal: agentGoals,
      agentName: memberships.displayName,
      conversions: sql<number>`count(${agentConversions.leadId})::integer`,
    })
    .from(agentGoals)
    .leftJoin(
      memberships,
      and(
        eq(memberships.workspaceId, agentGoals.workspaceId),
        eq(memberships.userId, agentGoals.actorId),
      ),
    )
    .leftJoin(
      agentConversions,
      and(
        eq(agentConversions.workspaceId, agentGoals.workspaceId),
        eq(agentConversions.actorId, agentGoals.actorId),
        isNull(agentConversions.reversedAt),
        gte(agentConversions.convertedAt, agentGoals.startsAt),
        lt(agentConversions.convertedAt, agentGoals.endsAt),
      ),
    )
    .where(
      and(
        eq(agentGoals.workspaceId, workspaceId),
        actorId === undefined ? undefined : eq(agentGoals.actorId, actorId),
      ),
    )
    .groupBy(agentGoals.id, memberships.displayName)
    .orderBy(desc(agentGoals.startsAt), asc(agentGoals.actorId));
}

async function findGoal(tx: Tx, workspaceId: string, goalId: string) {
  const [goal] = await tx
    .select()
    .from(agentGoals)
    .where(and(eq(agentGoals.workspaceId, workspaceId), eq(agentGoals.id, goalId)));
  if (!goal) throw new AgentPerformanceError('agent_performance_not_found', 404);
  return goal;
}

/** Fill elapsed periods even when nobody visited Reporting. Conversion dates are independent of goals. */
async function renewExpiredGoals(tx: Tx, workspaceId: string, now: Date, actorId?: string) {
  const today = reportingDay(now);
  const tailWhere = and(
    eq(agentGoals.workspaceId, workspaceId),
    eq(agentGoals.renew, true),
    lte(agentGoals.endsAt, now),
    actorId === undefined ? undefined : eq(agentGoals.actorId, actorId),
  );
  const tails = await tx.select().from(agentGoals).where(tailWhere);
  if (tails.length === 0) return;
  const agents = new Set((await roster(tx, workspaceId)).map((agent) => agent.actorId));
  const additions: (Omit<typeof agentGoals.$inferInsert, 'startsAt' | 'endsAt'> & {
    startsAt: ReturnType<typeof torontoMidnight>;
    endsAt: ReturnType<typeof torontoMidnight>;
  })[] = [];
  for (const tail of tails) {
    await tx.update(agentGoals).set({ renew: false }).where(eq(agentGoals.id, tail.id));
    if (!agents.has(tail.actorId)) continue;
    const period = goalPeriodSchema.parse(tail.period);
    let start = tail.startDay;
    let end = tail.endDay;
    do {
      const { startDay, endDay } = nextPeriod(period, start, end);
      additions.push({
        workspaceId,
        actorId: tail.actorId,
        period,
        startDay,
        endDay,
        startsAt: torontoMidnight(startDay),
        endsAt: torontoMidnight(endDay),
        target: tail.target,
        model: tail.model,
        amountMinor: tail.amountMinor,
        renew: today < endDay,
      });
      start = startDay;
      end = endDay;
    } while (end <= today);
  }
  for (let offset = 0; offset < additions.length; offset += 500) {
    await tx.insert(agentGoals).values(additions.slice(offset, offset + 500));
  }
}

async function leaderboard(
  tx: Tx,
  workspaceId: string,
  period: LeaderboardPeriod,
  now: Date,
): Promise<LeaderboardEntry[]> {
  const range = period === 'all_time' ? undefined : periodRange(period, reportingDay(now));
  const agents = await roster(tx, workspaceId);
  const counts = await tx
    .select({
      actorId: agentConversions.actorId,
      conversions: sql<number>`count(*)::integer`,
    })
    .from(agentConversions)
    .where(
      and(
        eq(agentConversions.workspaceId, workspaceId),
        isNull(agentConversions.reversedAt),
        range ? gte(agentConversions.convertedAt, torontoMidnight(range.startDay)) : undefined,
        range ? lt(agentConversions.convertedAt, torontoMidnight(range.endDay)) : undefined,
      ),
    )
    .groupBy(agentConversions.actorId);
  const byAgent = new Map(counts.map((count) => [count.actorId, count.conversions]));
  const ordered = agents
    .map((agent) => ({ ...agent, conversions: byAgent.get(agent.actorId) ?? 0 }))
    .sort((a, b) => b.conversions - a.conversions);
  let rank = 1;
  return ordered.map((entry, index) => {
    if (index > 0 && ordered[index - 1]?.conversions !== entry.conversions) rank = index + 1;
    return { ...entry, rank };
  });
}

async function getChart(tx: Tx, scope: Scope, now: Date, goal?: AgentGoalWithCommission) {
  const period = goal?.period ?? 'monthly';
  const today = reportingDay(now);
  const current = goal
    ? { startDay: goal.startDay, endDay: addDays(goal.throughDay, 1) }
    : periodRange('monthly', today);
  const previous = previousPeriod(period, current.startDay, current.endDay);
  const day = sql<string>`(${agentConversions.convertedAt} at time zone 'America/Toronto')::date::text`;
  const rows = await tx
    .select({ day, conversions: sql<number>`count(*)::integer` })
    .from(agentConversions)
    .where(
      and(
        eq(agentConversions.workspaceId, scope.workspaceId),
        eq(agentConversions.actorId, scope.actorId),
        isNull(agentConversions.reversedAt),
        gte(agentConversions.convertedAt, torontoMidnight(previous.startDay)),
        lt(agentConversions.convertedAt, torontoMidnight(current.endDay)),
        goal
          ? sql`(${agentConversions.convertedAt} < ${torontoMidnight(current.startDay)} or ${agentConversions.convertedAt} >= ${goal.startsAt}::timestamptz)`
          : undefined,
      ),
    )
    .groupBy(day);
  const byDay = new Map(rows.map((row) => [row.day, row.conversions]));
  const points = [];
  for (
    let date = current.startDay;
    date < current.endDay && date <= today;
    date = addDays(date, 1)
  ) {
    points.push({ date, conversions: byDay.get(date) ?? 0 });
  }
  // Compare the same number of elapsed days, capped at the previous period's length.
  const previousDays = Math.min(points.length, daysBetween(previous.startDay, previous.endDay));
  const previousEnd = addDays(previous.startDay, previousDays);
  return {
    points,
    previous: rows
      .filter(({ day }) => day < previousEnd)
      .reduce((sum, entry) => sum + entry.conversions, 0),
    current: points.reduce((sum, point) => sum + point.conversions, 0),
    startDay: current.startDay,
    throughDay: addDays(current.endDay, -1),
    previousStartDay: previous.startDay,
    previousThroughDay: addDays(previousEnd, -1),
  };
}

export class AgentPerformanceStore {
  constructor(private readonly database: Database = { withTenantTx }) {}

  private read<T>(scope: Scope, handle: (tx: Tx, now: Date) => Promise<T>) {
    return this.database.withTenantTx(scope, async (tx) => {
      await ready(tx);
      return handle(tx, await databaseNow(tx));
    });
  }

  private mutate<T>(scope: Scope, handle: (tx: Tx, now: Date) => Promise<T>) {
    return this.database.withTenantTx(scope, async (tx) => {
      await ready(tx);
      await lock(tx, scope.workspaceId);
      return handle(tx, await databaseNow(tx));
    });
  }

  getLeaderboard(scope: Scope, period: LeaderboardPeriod) {
    return this.read(scope, async (tx, now) => ({
      period,
      entries: await leaderboard(tx, scope.workspaceId, period, now),
    }));
  }

  getMyPerformance(scope: Scope): Promise<Omit<AgentPerformanceResponse, 'requestId'>> {
    return this.mutate(scope, async (tx, now) => {
      const { workspaceId, actorId } = scope;
      await requireAgent(tx, workspaceId, actorId);
      await renewExpiredGoals(tx, workspaceId, now, actorId);
      const items = (await countedGoals(tx, workspaceId, actorId)).map((row) =>
        financial(row.goal, row.conversions, now, row.agentName),
      );
      const goal = items.find((item) => item.status === 'active') ?? null;
      const entries = await leaderboard(tx, workspaceId, 'monthly', now);
      return {
        goal,
        estimatedMinor: goal?.earnedMinor ?? 0,
        paidMinor: items.reduce((sum, item) => sum + (item.paidMinor ?? 0), 0),
        pendingMinor: items.reduce(
          (sum, item) =>
            sum + (item.status === 'ended' && item.paidMinor === null ? item.earnedMinor : 0),
          0,
        ),
        rank: entries.find((entry) => entry.actorId === actorId)?.rank ?? null,
        top: entries.slice(0, 5),
        chart: await getChart(tx, scope, now, goal ?? undefined),
      };
    });
  }

  getTeamGoals(scope: Scope): Promise<Omit<AgentTeamGoalsResponse, 'requestId'>> {
    return this.mutate(scope, async (tx, now) => {
      const { workspaceId } = scope;
      await renewExpiredGoals(tx, workspaceId, now);
      return {
        agents: await roster(tx, workspaceId),
        goals: (await countedGoals(tx, workspaceId)).map(({ goal, conversions, agentName }) =>
          progress(goal, conversions, now, agentName),
        ),
      };
    });
  }

  getAdministration(scope: Scope): Promise<Omit<AgentGoalAdministrationResponse, 'requestId'>> {
    return this.mutate(scope, async (tx, now) => {
      const { workspaceId } = scope;
      await renewExpiredGoals(tx, workspaceId, now);
      const agents = await roster(tx, workspaceId);
      const terms = await tx
        .select()
        .from(agentCommissionSettings)
        .where(eq(agentCommissionSettings.workspaceId, workspaceId));
      const byAgent = new Map(
        terms.map((term) => [
          term.actorId,
          commissionTermsSchema.parse({ model: term.model, amountMinor: term.amountMinor }),
        ]),
      );
      const uncredited = await tx
        .select()
        .from(agentConversions)
        .where(and(eq(agentConversions.workspaceId, workspaceId), isNull(agentConversions.actorId)))
        .orderBy(desc(agentConversions.convertedAt));
      return {
        agents: agents.map((agent) => ({ ...agent, override: byAgent.get(agent.actorId) ?? null })),
        goals: (await countedGoals(tx, workspaceId)).map(({ goal, conversions, agentName }) =>
          financial(goal, conversions, now, agentName),
        ),
        settings: await settings(tx, workspaceId),
        uncredited: uncredited.map((credit) => ({
          leadId: credit.leadId,
          leadType: credit.leadType,
          stage: credit.stage,
          convertedAt: credit.convertedAt.toISOString(),
          reversed: credit.reversedAt !== null,
        })),
      };
    });
  }

  createGoal(scope: Scope, input: GoalCreate) {
    return this.mutate(scope, async (tx, now) => {
      const { workspaceId } = scope;
      const { actorId, period, renew, target } = input;
      await requireAgent(tx, workspaceId, actorId);
      await renewExpiredGoals(tx, workspaceId, now, actorId);
      const today = reportingDay(now);
      const range =
        period === 'custom' && input.startDay !== undefined && input.throughDay !== undefined
          ? { startDay: input.startDay, endDay: addDays(input.throughDay, 1) }
          : periodRange(period === 'custom' ? 'daily' : period, today);
      if (
        range.endDay <= today ||
        daysBetween(range.startDay, range.endDay) > 366 ||
        range.startDay > addDays(today, 366) ||
        range.startDay < addDays(today, -366)
      ) {
        throw new AgentPerformanceError('validation_error', 400);
      }
      const { startDay, endDay } = range;
      const start = sql`greatest(${now.toISOString()}::timestamptz, ${torontoMidnight(startDay)})`;
      const end = torontoMidnight(endDay);
      const [overlap] = await tx
        .select({ id: agentGoals.id })
        .from(agentGoals)
        .where(
          and(
            eq(agentGoals.workspaceId, workspaceId),
            eq(agentGoals.actorId, actorId),
            sql`(${agentGoals.endsAt} > ${start} or ${agentGoals.renew})`,
            renew ? undefined : lt(agentGoals.startsAt, end),
          ),
        )
        .limit(1);
      if (overlap) throw new AgentPerformanceError('goal_period_conflict', 409);
      const terms =
        input.commission ??
        (await commissionOverride(tx, workspaceId, actorId)) ??
        (await settings(tx, workspaceId)).defaultCommission;
      await tx.insert(agentGoals).values({
        workspaceId,
        actorId,
        startDay,
        endDay,
        startsAt: start,
        endsAt: end,
        period,
        target,
        renew,
        model: terms.model,
        amountMinor: terms.amountMinor,
      });
    });
  }

  editGoal(scope: Scope, goalId: string, edit: GoalEdit) {
    return this.mutate(scope, async (tx, now) => {
      const goal = await findGoal(tx, scope.workspaceId, goalId);
      if (goalStatus(goal, now) === 'ended')
        throw new AgentPerformanceError('goal_state_conflict', 409);
      await tx
        .update(agentGoals)
        .set({
          target: edit.target,
          model: edit.commission.model,
          amountMinor: edit.commission.amountMinor,
        })
        .where(eq(agentGoals.id, goalId));
    });
  }

  stopRenewal(scope: Scope, goalId: string) {
    return this.mutate(scope, async (tx, now) => {
      const goal = await findGoal(tx, scope.workspaceId, goalId);
      if (goalStatus(goal, now) === 'ended')
        throw new AgentPerformanceError('goal_state_conflict', 409);
      await tx.update(agentGoals).set({ renew: false }).where(eq(agentGoals.id, goalId));
    });
  }

  payGoal(scope: Scope, goalId: string, expectedMinor: number) {
    return this.mutate(scope, async (tx, now) => {
      const goal = await findGoal(tx, scope.workspaceId, goalId);
      if (goal.paidAt) return;
      if (goalStatus(goal, now) !== 'ended')
        throw new AgentPerformanceError('goal_state_conflict', 409);
      const [count] = await tx
        .select({ total: sql<number>`count(*)::integer` })
        .from(agentConversions)
        .where(
          and(
            eq(agentConversions.workspaceId, scope.workspaceId),
            eq(agentConversions.actorId, goal.actorId),
            isNull(agentConversions.reversedAt),
            gte(agentConversions.convertedAt, goal.startsAt),
            lt(agentConversions.convertedAt, goal.endsAt),
          ),
        );
      const amount = financial(goal, count?.total ?? 0, now).earnedMinor;
      if (amount === 0 || amount !== expectedMinor)
        throw new AgentPerformanceError('goal_state_conflict', 409);
      await tx
        .update(agentGoals)
        .set({ paidAt: now, paidMinor: amount })
        .where(and(eq(agentGoals.id, goalId), isNull(agentGoals.paidAt)));
    });
  }

  saveSettings(scope: Scope, input: AgentPerformanceSettings) {
    return this.mutate(scope, async (tx) => {
      const changes = {
        stageRules: input.rules,
        defaultModel: input.defaultCommission.model,
        defaultAmountMinor: input.defaultCommission.amountMinor,
      };
      await tx
        .insert(agentPerformanceSettings)
        .values({ workspaceId: scope.workspaceId, ...changes })
        .onConflictDoUpdate({ target: agentPerformanceSettings.workspaceId, set: changes });
    });
  }

  saveOverride(scope: Scope, actorId: string, terms: CommissionTerms | null) {
    return this.mutate(scope, async (tx) => {
      const { workspaceId } = scope;
      await requireAgent(tx, workspaceId, actorId);
      if (terms === null) {
        await tx
          .delete(agentCommissionSettings)
          .where(
            and(
              eq(agentCommissionSettings.workspaceId, workspaceId),
              eq(agentCommissionSettings.actorId, actorId),
            ),
          );
      } else {
        await tx
          .insert(agentCommissionSettings)
          .values({ workspaceId, actorId, ...terms })
          .onConflictDoUpdate({
            target: [agentCommissionSettings.workspaceId, agentCommissionSettings.actorId],
            set: terms,
          });
      }
    });
  }

  assignCredit(scope: Scope, leadId: string, actorId: string) {
    return this.mutate(scope, async (tx) => {
      const { workspaceId } = scope;
      await requireAgent(tx, workspaceId, actorId);
      const [result] = await tx
        .update(agentConversions)
        .set({ actorId })
        .where(
          and(
            eq(agentConversions.workspaceId, workspaceId),
            eq(agentConversions.leadId, leadId),
            isNull(agentConversions.actorId),
          ),
        )
        .returning({ leadId: agentConversions.leadId });
      if (!result) throw new AgentPerformanceError('agent_performance_not_found', 404);
    });
  }
}

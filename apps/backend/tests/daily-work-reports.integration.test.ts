import postgres from 'postgres';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { myDailyReportResponseSchema } from '@gt-sales/contracts';
import { createDatabaseClient, type DatabaseClient } from '@gt-sales/db';
import { applyMigrations } from '@gt-sales/db/migrations';
import { getDisposableTestDatabaseUrl, TEST_RUNTIME_PASSWORD } from '@gt-sales/db/test-helpers';

import { AgentPerformanceStore } from '../src/reports/agent-performance-store.js';
import { DailyWorkReportsStore } from '../src/reports/work-sessions.js';

const migrationUrl = getDisposableTestDatabaseUrl();
const databaseTest = migrationUrl ? describe : describe.skip;
const SITE = '16000000-0000-4000-8000-00000000f803';
const ELSEWHERE = '16000000-0000-4000-8000-00000000f804';
const AGENT = '26000000-0000-4000-8000-00000000f803';
const OWNER = '26000000-0000-4000-8000-00000000f804';
const MANAGER = '26000000-0000-4000-8000-00000000f805';
const LEAD = '36000000-0000-4000-8000-00000000f803';
const OTHER_LEAD = '36000000-0000-4000-8000-00000000f804';
const TASK = '46000000-0000-4000-8000-00000000f803';
const REQUEST = '56000000-0000-4000-8000-00000000f803';
const staff = { workspaceId: SITE, actorId: AGENT };
const owner = { workspaceId: SITE, actorId: OWNER };

databaseTest('daily work reports on Postgres', () => {
  let db: DatabaseClient;
  let admin: ReturnType<typeof postgres>;
  let reports: DailyWorkReportsStore;

  beforeAll(async () => {
    if (!migrationUrl) throw new Error('TEST_MIGRATION_DATABASE_URL is required');
    await applyMigrations({ connectionString: migrationUrl, ssl: false });
    admin = postgres(migrationUrl, { max: 1, prepare: false, ssl: false, onnotice: () => {} });
    await admin.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(745284914)`;
      await tx.unsafe(`ALTER ROLE app_runtime PASSWORD '${TEST_RUNTIME_PASSWORD}'`);
    });
    for (const [id, slug] of [
      [SITE, 'daily-reports-f803'],
      [ELSEWHERE, 'daily-reports-f804'],
    ] as const) {
      // These two sites are dedicated to this suite, so a reused test DB starts clean.
      await admin`delete from app.workspaces where id = ${id}`;
      await admin`insert into app.workspaces (id, slug, name) values (${id}, ${slug}, ${slug})`;
      for (const [userId, name, role] of [
        [AGENT, 'Agent Example', 'leads'],
        [OWNER, 'Owner Example', 'owner'],
        [MANAGER, 'Manager Example', 'manager'],
      ] as const) {
        await admin`
          insert into app.roles (workspace_id, name) values (${id}, ${role})
          on conflict (workspace_id, name) do nothing
        `;
        await admin`
          insert into app.memberships (workspace_id, user_id, membership_type, status, display_name)
          values (${id}, ${userId}, 'staff', 'active', ${name})
        `;
        await admin`
          insert into app.membership_roles (workspace_id, membership_id, role_id)
            select ${id}, m.id, r.id from app.memberships m
              join app.roles r on r.workspace_id = m.workspace_id and r.name = ${role}
              where m.workspace_id = ${id} and m.user_id = ${userId}
          on conflict (workspace_id, membership_id, role_id) do nothing
        `;
      }
    }
    for (const [id, workspaceId] of [
      [LEAD, SITE],
      [OTHER_LEAD, ELSEWHERE],
    ] as const) {
      await admin`
        insert into app.leads (id, workspace_id, lead_type, status, stage, consent_version)
        values (${id}, ${workspaceId}, 'internet', 'submitted', 'new', 'test')
      `;
    }
    const runtimeUrl = new URL(migrationUrl);
    runtimeUrl.username = 'app_runtime';
    runtimeUrl.password = TEST_RUNTIME_PASSWORD;
    db = createDatabaseClient({ connectionString: runtimeUrl.toString(), ssl: false });
    reports = new DailyWorkReportsStore(db);
  });

  beforeEach(async () => {
    await admin`delete from app.staff_work_sessions where workspace_id in (${SITE}, ${ELSEWHERE})`;
    await admin`delete from app.lead_activities where workspace_id in (${SITE}, ${ELSEWHERE})`;
    await admin`delete from app.audit_events where workspace_id in (${SITE}, ${ELSEWHERE})`;
    await admin`delete from app.lead_tasks where workspace_id = ${SITE}`;
  });

  afterAll(async () => {
    await db?.close();
    await admin?.end();
  });

  it('records staff actions in the session, preserves the submission, and deduplicates leads across shifts', async () => {
    const [first, repeated] = await Promise.all([reports.checkIn(staff), reports.checkIn(staff)]);
    expect(repeated).toEqual(first);
    const scope = { ...staff, sessionId: first.sessionId };
    const notes = { challenges: 'Waiting for stock', nextSteps: 'Check on delivery' };
    await reports.saveDraft({ ...scope, ...notes });
    const [shift] = await admin<{ checked_in_at: Date }[]>`
      select checked_in_at from app.staff_work_sessions where id = ${first.sessionId}
    `;
    if (!shift) throw new Error('expected a session');
    const at = shift.checked_in_at;
    await admin`
      insert into app.lead_activities (workspace_id, lead_id, actor_id, kind, data, body, created_at) values
        (${SITE}, ${LEAD}, ${AGENT}, 'status_change', '{"from":"new","to":"contacted"}', null, ${at}),
        (${SITE}, ${LEAD}, ${AGENT}, 'status_change', '{"from":"contacted","to":"won"}', null, ${at}),
        (${SITE}, ${LEAD}, ${AGENT}, 'status_change', '{"from":"won","to":"closed","automation":"test"}', null, ${at}),
        (${SITE}, ${LEAD}, ${AGENT}, 'edit', '{"appName":"Integration"}', null, ${at}),
        (${SITE}, ${LEAD}, ${AGENT}, 'system', '{"event":"opened"}', null, ${at}),
        (${SITE}, ${LEAD}, ${AGENT}, 'system', '{"event":"customer_emailed"}', 'private body', ${at}),
        (${SITE}, ${LEAD}, ${AGENT}, 'note', null, 'private note', ${at}),
        (${SITE}, ${LEAD}, ${AGENT}, 'call', null, null, ${at}::timestamptz - interval '1 millisecond'),
        (${SITE}, ${LEAD}, ${MANAGER}, 'note', null, 'another employee', ${at}),
        (${ELSEWHERE}, ${OTHER_LEAD}, ${AGENT}, 'note', null, 'another site', ${at})
    `;
    await admin`
      insert into app.lead_tasks (id, workspace_id, lead_id, title, status, completed_at, created_by)
      values (${TASK}, ${SITE}, ${LEAD}, 'private follow-up', 'done', ${at}, ${AGENT})
    `;
    await admin`
      insert into app.audit_events
        (workspace_id, actor_id, actor_label, action, entity, entity_id, request_id, before, after, created_at) values
        (${SITE}, ${AGENT}, 'staff actor', 'lead.task_created', 'lead_task', ${TASK}, ${REQUEST}, null, ${admin.json({ leadId: LEAD })}, ${at}),
        (${SITE}, ${AGENT}, 'staff actor', 'lead.task_updated', 'lead_task', ${TASK}, ${REQUEST}, '{"status":"todo"}', '{"status":"done"}', ${at}),
        (${SITE}, ${AGENT}, 'staff actor', 'lead.customer_emailed', 'lead', ${LEAD}, ${REQUEST}, null, null, ${at}),
        (${SITE}, ${AGENT}, 'website credential', 'lead.created', 'lead', ${LEAD}, ${REQUEST}, null, null, ${at}),
        (${SITE}, ${AGENT}, 'automation', 'lead.task_created', 'lead_task', ${TASK}, ${REQUEST}, null, null, ${at})
    `;
    const mine = myDailyReportResponseSchema.parse({
      ...(await reports.mine(staff)),
      requestId: REQUEST,
    });
    expect(mine.active?.notes).toEqual(notes);
    expect(mine.active?.totals).toMatchObject({
      leadsWorked: 1,
      actions: 6,
      stageMoves: 2,
      leadsCreated: 0,
      leadUpdates: 0,
      notes: 1,
      emails: 1,
      calls: 0,
      tasksCreated: 1,
      tasksCompleted: 1,
      stages: [
        { leadType: 'internet', from: 'contacted', to: 'won', count: 1 },
        { leadType: 'internet', from: 'new', to: 'contacted', count: 1 },
      ],
    });
    expect(JSON.stringify(mine.active?.activity)).not.toContain('private');
    const liveForOwner = await reports.member({ ...owner, memberId: AGENT, date: first.date });
    expect(liveForOwner.day.sessions[0]?.notes).toBeNull();
    const privateRows = await db.withTenantTx(owner, (tx) =>
      tx.execute(
        sql`select * from app.staff_work_report_drafts where session_id = ${first.sessionId}`,
      ),
    );
    expect(privateRows).toHaveLength(0);
    await expect(
      reports.checkout({ ...scope, workspaceId: ELSEWHERE, ...notes }),
    ).rejects.toMatchObject({ status: 404 });
    await expect(reports.saveDraft({ ...scope, actorId: MANAGER, ...notes })).rejects.toMatchObject(
      { status: 404 },
    );

    const closed = await reports.checkout({ ...scope, ...notes });
    expect(closed.totals).toEqual(mine.active?.totals);
    await expect(
      reports.checkout({ ...scope, ...notes, challenges: 'late edit' }),
    ).resolves.toEqual(closed);
    await expect(reports.saveDraft({ ...scope, ...notes })).rejects.toMatchObject({ status: 409 });
    const written = await db.withTenantTx(staff, (tx) =>
      tx.execute(sql`update app.staff_work_sessions set challenges = 'late edit'
        where id = ${first.sessionId} returning id`),
    );
    expect(written).toHaveLength(0);
    const ended = await reports.member({ ...owner, memberId: AGENT, date: first.date });
    expect(ended.day.sessions[0]?.notes).toEqual(notes);

    const second = await reports.checkIn(staff);
    expect(second.sessionId).not.toBe(first.sessionId);
    await admin`
      insert into app.lead_activities (workspace_id, lead_id, actor_id, kind, created_at)
      values (${SITE}, ${LEAD}, ${AGENT}, 'call', clock_timestamp())
    `;
    const secondReport = await reports.checkout({
      ...staff,
      sessionId: second.sessionId,
      challenges: '',
      nextSteps: '',
    });
    const team = await reports.team({ ...owner, date: first.date });
    expect(team.members.find((member) => member.actorId === AGENT)?.day.totals).toMatchObject({
      leadsWorked: 1,
      actions: 7,
      stageMoves: 2,
      calls: 1,
    });
    expect(team.members.find((member) => member.actorId === MANAGER)?.day.status).toBe('missing');
    expect(secondReport.totals.actions).toBe(1);
    await admin`delete from app.lead_activities where workspace_id = ${SITE}`;
    const history = await reports.mine({ ...staff, date: first.date });
    expect(history.day.sessions[0]).toEqual(closed);
    expect(history.active).toBeNull();
  }, 20_000);

  it('flags an overnight open session for the owner and excludes it from today’s totals', async () => {
    const [old] = await admin<{ day: string }[]>`
      insert into app.staff_work_sessions (workspace_id, actor_id, day, checked_in_at)
        select ${SITE}, ${AGENT}, (start_at at time zone 'America/Toronto')::date, start_at
        from (select date_trunc('milliseconds', now() - interval '26 hours') as start_at) s
        returning day::text
    `;
    if (!old) throw new Error('expected overnight session');
    const mine = await reports.mine(staff);
    const team = await reports.team(owner);
    expect(mine.day.sessions).toEqual([]);
    expect(mine.active?.date).toBe(old.day);
    expect(team.members.find((member) => member.actorId === AGENT)).toMatchObject({
      day: { status: 'missing', durationSeconds: 0 },
      carryover: { date: old.day, status: 'overdue' },
    });
    const detail = await reports.member({ ...owner, memberId: AGENT, date: old.day });
    expect(detail.day.status).toBe('overdue');

    // Once they have left they cannot check out, so today no longer lists them.
    await admin`
      update app.memberships set status = 'revoked', revoked_at = now() - interval '3 days'
        where workspace_id = ${SITE} and user_id = ${AGENT}
    `;
    try {
      const after = await reports.team(owner);
      expect(after.members.find((member) => member.actorId === AGENT)).toBeUndefined();
      const past = await reports.team({ ...owner, date: old.day });
      expect(past.members.find((member) => member.actorId === AGENT)?.day.status).toBe('overdue');
    } finally {
      await admin`
        update app.memberships set status = 'active', revoked_at = null
          where workspace_id = ${SITE} and user_id = ${AGENT}
      `;
    }
  });
  it('keeps goal terms private and restores the original conversion without clawing back a payment', async () => {
    const store = new AgentPerformanceStore(db);
    const manager = { workspaceId: SITE, actorId: MANAGER };
    const terms = { model: 'per_conversion', amountMinor: 500 } as const;
    await store.saveSettings(owner, {
      rules: { internet: { qualifying: ['won', 'converted_t'], reversals: ['lost'] } },
      defaultCommission: terms,
    });
    const goal = { actorId: AGENT, period: 'monthly', target: 20, renew: false } as const;
    const results = await Promise.allSettled([
      store.createGoal(manager, goal),
      store.createGoal(manager, goal),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const move = async (stage: string) =>
      db.withTenantTx(owner, async (tx) => {
        await tx.execute(sql`update app.leads set stage=${stage} where id=${LEAD}`);
      });
    await admin`update app.leads set assigned_actor_id=${AGENT} where id=${LEAD}`;
    await move('won');
    await move('converted_t');
    await move('installed');
    const mine = await store.getMyPerformance(staff);
    expect(mine).toMatchObject({
      estimatedMinor: 500,
      rank: 1,
      goal: { conversions: 1 },
      chart: { current: 1 },
    });
    expect((await store.getLeaderboard(owner, 'weekly')).entries).toHaveLength(1);
    expect(
      (await store.getLeaderboard({ ...owner, workspaceId: ELSEWHERE }, 'all_time')).entries[0]
        ?.conversions,
    ).toBe(0);
    const team = await store.getTeamGoals(manager);
    expect(team.goals[0]).not.toHaveProperty('terms');
    expect(team.goals[0]).not.toHaveProperty('earnedMinor');
    if (!mine.goal) throw new Error('missing goal');
    const id = mine.goal.id;
    await store.editGoal(owner, id, {
      target: 1,
      commission: { model: 'fixed_bonus', amountMinor: 800 },
    });
    expect((await store.getMyPerformance(staff)).estimatedMinor).toBe(800);
    await expect(store.payGoal(owner, id, 800)).rejects.toMatchObject({ status: 409 });
    await admin`update app.agent_goals set ends_at=clock_timestamp() where id=${id}`;
    expect((await store.getMyPerformance(staff)).pendingMinor).toBe(800);
    await expect(store.payGoal(owner, id, 500)).rejects.toMatchObject({ status: 409 });
    await store.payGoal(owner, id, 800);
    await admin`update app.leads set assigned_actor_id=null where id=${LEAD}`;
    await move('lost');
    expect((await store.getLeaderboard(owner, 'monthly')).entries[0]?.conversions).toBe(0);
    expect((await store.getMyPerformance(staff)).paidMinor).toBe(800);
    await move('won');
    expect(await store.getMyPerformance(staff)).toMatchObject({
      paidMinor: 800,
      pendingMinor: 0,
      top: [{ actorId: AGENT, conversions: 1 }],
    });
  }, 30000);

  it('requires explicit credit for unassigned leads and starts a later goal at zero', async () => {
    const store = new AgentPerformanceStore(db);
    const site = { workspaceId: ELSEWHERE, actorId: OWNER };
    const person = { ...site, actorId: AGENT };
    const terms = { model: 'unlock_all', amountMinor: 100 } as const;
    await store.saveSettings(site, {
      rules: { internet: { qualifying: ['won'], reversals: ['lost'] } },
      defaultCommission: terms,
    });
    await admin`update app.leads set stage='won' where id=${OTHER_LEAD}`;
    expect((await store.getAdministration(site)).uncredited).toHaveLength(1);
    await store.saveOverride(site, AGENT, { ...terms, amountMinor: 200 });
    await store.createGoal(site, { actorId: AGENT, period: 'daily', target: 1, renew: true });
    await store.assignCredit(site, OTHER_LEAD, AGENT);
    await expect(store.assignCredit(site, OTHER_LEAD, AGENT)).rejects.toMatchObject({
      status: 404,
    });
    expect(await store.getMyPerformance(person)).toMatchObject({
      goal: { terms: { amountMinor: 200 }, conversions: 0 },
      estimatedMinor: 0,
      top: [{ conversions: 1 }],
    });
    await admin`update app.agent_goals set start_day=start_day-2,end_day=end_day-2,starts_at=starts_at-interval '2 days',ends_at=ends_at-interval '2 days' where workspace_id=${ELSEWHERE}`;
    const renewed = await store.getTeamGoals(site);
    expect(renewed.goals).toHaveLength(3);
    expect(renewed.goals.filter((g) => g.renew)).toHaveLength(1);
  }, 30000);

  it('does not count a sale made before its stages were set up', async () => {
    const store = new AgentPerformanceStore(db);
    const lead = '36000000-0000-4000-8000-00000000f805';
    await admin`delete from app.agent_performance_settings where workspace_id = ${SITE}`;
    await admin`
      insert into app.leads (id, workspace_id, lead_type, status, stage, consent_version)
      values (${lead}, ${SITE}, 'internet', 'submitted', 'won', 'test')
    `;
    await store.saveSettings(owner, {
      rules: { internet: { qualifying: ['won', 'installed'], reversals: ['lost'] } },
      defaultCommission: { model: 'per_conversion', amountMinor: 500 },
    });
    const move = (stage: string) =>
      db.withTenantTx(owner, (tx) =>
        tx.execute(sql`update app.leads set stage = ${stage} where id = ${lead}`),
      );
    const conversions = () => admin`
      select lead_id from app.agent_conversions where workspace_id = ${SITE} and lead_id = ${lead}
    `;
    await move('installed');
    expect(await conversions()).toHaveLength(0);
    // Leaving the sale and making it again is a new conversion.
    await move('lost');
    await move('won');
    expect(await conversions()).toHaveLength(1);
  });
});

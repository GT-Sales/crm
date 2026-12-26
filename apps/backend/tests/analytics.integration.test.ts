import { sql } from 'drizzle-orm';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { createDatabaseClient, statementTimeoutMs, type DatabaseClient } from '@gt-sales/db';
import { applyMigrations } from '@gt-sales/db/migrations';

import { DatabaseAnalyticsStore, comparisonRange } from '../src/analytics/store.js';
import { getDisposableTestDatabaseUrl, TEST_RUNTIME_PASSWORD } from '@gt-sales/db/test-helpers';

const migrationUrl = getDisposableTestDatabaseUrl();
const databaseTest = migrationUrl ? describe : describe.skip;

// A distinct id range from every other integration test file sharing this database.
const SITE = '16000000-0000-4000-8000-000000000b01';
const OTHER_SITE = '16000000-0000-4000-8000-000000000b02';
const ACTOR = '26000000-0000-4000-8000-000000000b01';
const TEAMMATE = '26000000-0000-4000-8000-000000000b02';
const PLAN_PERCENT = '76000000-0000-4000-8000-000000000b01';
const PLAN_FIXED = '76000000-0000-4000-8000-000000000b02';
const PLAN_NONE = '76000000-0000-4000-8000-000000000b03';

const MIXED_SITE = '16000000-0000-4000-8000-000000000b03';
const PLAN_USD = '76000000-0000-4000-8000-000000000b04';

const DAY = 86_400_000;
const day = (offset: number) => new Date(Date.now() + offset * DAY).toISOString().slice(0, 10);
/** The ten days ending today; the previous range is the ten before. */
const FROM = day(-9);
const TO = day(0);

databaseTest('the analytics dashboard (analytics store)', () => {
  let admin: ReturnType<typeof postgres>;
  let database: DatabaseClient;
  let store: DatabaseAnalyticsStore;

  const snapshot = (planId: string, commission?: unknown) => ({
    planId,
    name: 'Unlimited 50',
    priceMinor: 5000,
    currency: 'CAD',
    billingPeriod: 'month',
    paymentRequired: true,
    requiredDocuments: [],
    properties: {},
    ...(commission === undefined ? {} : { commission }),
    frozenAt: '2026-10-01T00:00:00.000Z',
  });

  /** A lead `daysAgo` days old (noon UTC); returns its id. */
  const lead = async (options: {
    daysAgo: number;
    leadType?: string;
    stage?: string;
    order?: unknown;
    form?: Record<string, unknown>;
    custom?: Record<string, unknown>;
    attribution?: Record<string, unknown>;
    assignee?: string;
    trashed?: boolean;
    workspaceId?: string;
  }): Promise<string> => {
    const [row] = await admin<{ id: string }[]>`
      insert into app.leads (
        workspace_id, lead_type, status, stage, consent_version, attribution, payload,
        custom_values, order_details, assigned_actor_id, deleted_at, created_at, updated_at
      ) values (
        ${options.workspaceId ?? SITE}, ${options.leadType ?? 'sim_order'}, 'submitted',
        ${options.stage ?? 'pending'}, 'ci', ${JSON.stringify(options.attribution ?? {})}::text::jsonb,
        ${JSON.stringify({ schemaVersion: 1, payload: options.form ?? {} })}::text::jsonb,
        ${JSON.stringify(options.custom ?? {})}::text::jsonb,
        ${JSON.stringify(options.order ?? {})}::text::jsonb,
        ${options.assignee ?? null}, ${options.trashed ? new Date() : null},
        date_trunc('day', now() at time zone 'UTC') at time zone 'UTC'
          - make_interval(days => ${options.daysAgo}) + interval '12 hours',
        now()
      ) returning id
    `;
    if (!row) throw new Error('lead not inserted');
    return row.id;
  };

  const movedTo = async (leadId: string, to: string, daysAgo: number) => {
    await admin`
      insert into app.lead_activities (workspace_id, lead_id, actor_id, kind, data, created_at)
      values (${SITE}, ${leadId}, ${ACTOR}, 'status_change', ${admin.json({ from: 'pending', to })},
        date_trunc('day', now() at time zone 'UTC') at time zone 'UTC'
          - make_interval(days => ${daysAgo}) + interval '13 hours')
    `;
  };

  const analytics = (overrides: Record<string, unknown> = {}) =>
    store.analytics({
      workspaceId: SITE,
      actorId: ACTOR,
      from: FROM,
      to: TO,
      compare: 'previous',
      group: 'day',
      today: TO,
      ...overrides,
    });

  beforeAll(async () => {
    if (!migrationUrl) throw new Error('TEST_MIGRATION_DATABASE_URL is required');
    await applyMigrations({ connectionString: migrationUrl, ssl: false });
    admin = postgres(migrationUrl, { max: 1, prepare: false, ssl: false, onnotice: () => {} });
    await admin.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(745284914)`;
      await tx.unsafe(`ALTER ROLE app_runtime PASSWORD '${TEST_RUNTIME_PASSWORD}'`);
    });
    // Deleting the sites removes every row of theirs, so a rerun starts clean.
    await admin`delete from app.workspaces where id in (${SITE}, ${OTHER_SITE})`;
    for (const [id, slug] of [
      [SITE, 'analytics-b01'],
      [OTHER_SITE, 'analytics-b02'],
    ] as const) {
      await admin`insert into app.workspaces (id, slug, name) values (${id}, ${slug}, ${slug})`;
    }
    await admin`
      insert into app.plans (
        id, workspace_id, lead_type, name, price_minor, billing_period, payment_required,
        custom_values, commission_type, commission_rate_bps, commission_minor
      ) values
        (${PLAN_PERCENT}, ${SITE}, 'sim_order', 'Unlimited 50', 5000, 'month', true,
          '{}'::jsonb, 'percent', 1000, null),
        (${PLAN_FIXED}, ${SITE}, 'internet', 'Fibre 500', 7000, 'month', false,
          ${admin.json({ custom_website_slug: 'fibre-500' })}, 'fixed', null, 2500),
        (${PLAN_NONE}, ${SITE}, 'sim_order', 'Tourist', 3000, 'one_time', true,
          '{}'::jsonb, 'none', null, null)
    `;

    // Current range.
    // L1: frozen with 10 %, two of them, paid, activated yesterday: 1000 earned.
    const l1 = await lead({
      daysAgo: 2,
      stage: 'completed',
      order: {
        planId: PLAN_PERCENT,
        plan: snapshot(PLAN_PERCENT, { type: 'percent', rateBps: 1000 }),
        quantity: 2,
        paymentStatus: 'paid',
        carrierCommission: 'received',
      },
      form: { delivery: 'esim' },
      attribution: { utmSource: 'google', partnerCode: 'PT-7' },
      assignee: TEAMMATE,
    });
    await movedTo(l1, 'activated', 1);
    await movedTo(l1, 'completed', 0);
    // L3: an internet lead matched by its website slug, won: fixed 2500.
    await lead({
      daysAgo: 3,
      leadType: 'internet',
      stage: 'won',
      form: { planId: 'fibre-500', city: '  saskatoon ' },
      custom: { custom_payment_status: 'Paid', custom_commission: 'Received' },
      attribution: { utmSource: 'facebook' },
    });
    // L4: open, linked to the 10 % plan without a frozen copy: 500 expected.
    const l4 = await lead({
      daysAgo: 1,
      order: { planId: PLAN_PERCENT, quantity: 1, paymentStatus: 'pending' },
      form: { delivery: 'pickup' },
      attribution: { utmSource: 'google' },
      assignee: TEAMMATE,
    });
    // L5: cancelled: not new, lost.
    await lead({ daysAgo: 1, stage: 'cancelled', form: { delivery: 'esim' } });
    // L7: internet won, its slug matches no plan: won without a commission.
    await lead({
      daysAgo: 4,
      leadType: 'internet',
      stage: 'won',
      form: { planId: 'gone-slug', city: 'SASKATOON' },
    });

    // Previous range.
    // L2: created in the previous range, frozen before plans had commissions
    // (no `commission` on the copy): the plan's current 10 %, won 3 days ago.
    const l2 = await lead({
      daysAgo: 15,
      stage: 'activated',
      order: { planId: PLAN_PERCENT, plan: snapshot(PLAN_PERCENT), quantity: 1 },
      form: { delivery: 'esim' },
    });
    await movedTo(l2, 'activated', 3);
    // L6: won in the previous range, a plan with no commission (no activity: created date).
    await lead({
      daysAgo: 12,
      stage: 'completed',
      order: { planId: PLAN_NONE, plan: snapshot(PLAN_NONE, { type: 'none' }), quantity: 1 },
    });

    // Never counted: archived, another site.
    await lead({ daysAgo: 1, trashed: true, stage: 'completed' });
    await lead({ daysAgo: 1, workspaceId: OTHER_SITE });

    // Follow-ups: one overdue (TEAMMATE), one due today (nobody).
    await admin`
      insert into app.lead_tasks (workspace_id, lead_id, title, due_at, assigned_actor_id, created_by)
      values
        (${SITE}, ${l4}, 'Call back', now() - interval '2 days', ${TEAMMATE}, ${ACTOR}),
        (${SITE}, ${l4}, 'Check visa', ${`${TO}T12:00:00.000Z`}, null, ${ACTOR})
    `;

    const runtimeUrl = new URL(migrationUrl);
    runtimeUrl.username = 'app_runtime';
    runtimeUrl.password = TEST_RUNTIME_PASSWORD;
    database = createDatabaseClient({ connectionString: runtimeUrl.toString(), ssl: false });
    store = new DatabaseAnalyticsStore(database);
  });

  afterAll(async () => {
    if (admin) await admin`delete from app.workspaces where id in (${SITE}, ${OTHER_SITE})`;
    await database?.close();
    await admin?.end();
  });

  test('keeps the shorter timeout local to the transaction, even on rollback', async () => {
    const scope = { workspaceId: SITE, actorId: ACTOR };
    const short = { ...scope, [statementTimeoutMs]: 10_000 };
    await expect(
      database.withTenantTx(short, async (tx) => {
        const [row] = await tx.execute(sql`show statement_timeout`);
        expect(row?.['statement_timeout']).toBe('10s');
        throw new Error('test rollback');
      }),
    ).rejects.toThrow('test rollback');
    await database.withTenantTx(scope, async (tx) => {
      const [row] = await tx.execute(sql`show statement_timeout`);
      expect(row?.['statement_timeout']).toBe('15s');
    });
    for (const queryTimeoutMs of [0, -1, 1.5, 15_001, Infinity]) {
      await expect(analytics({ queryTimeoutMs })).rejects.toThrow(
        'invalid tenant statement timeout',
      );
    }
  });

  // Disposable database only. Report aggregate plan and transaction costs, never SQL or rows.
  test('compares both analytics setups on identical reports', async () => {
    const scope = { workspaceId: SITE, actorId: ACTOR };
    const shorter = { ...scope, [statementTimeoutMs]: 10_000 };
    const reports = [
      { label: 'all', from: FROM },
      { label: 'filtered', from: day(-89), leadType: 'sim_order', delivery: 'pickup' },
    ];
    for (const report of reports) {
      const { statement } = DatabaseAnalyticsStore.buildQuery({
        ...scope,
        ...report,
        to: TO,
        today: TO,
        compare: 'previous',
        group: 'day',
      });
      const plan = await database.withTenantTx(shorter, async (tx) => {
        await tx.execute(sql`set transaction read only`);
        const rows = await tx.execute(sql`explain (analyze, timing off) ${statement}`);
        const nodes = rows.map((row) => String(row['QUERY PLAN']));
        return {
          sequential: nodes.filter((line) => line.includes('Seq Scan')).length,
          indexed: nodes.filter((line) => /Index (Only )?Scan/.test(line)).length,
          sorts: nodes.filter((line) => line.includes('Sort Method')).length,
        };
      });
      const run = (separate: boolean) =>
        database.withTenantTx(separate ? scope : shorter, async (tx) => {
          await tx.execute(sql`set transaction read only`);
          if (separate) {
            await tx.execute(sql`select set_config('statement_timeout', ${'10000'}, true)`);
          }
          const [row] = await tx.execute(statement);
          return row;
        });
      const original = await run(true);
      expect(original).toBeDefined();
      expect(await run(false)).toEqual(original);
      const before: number[] = [];
      const after: number[] = [];
      for (let pair = 0; pair < 100; pair++) {
        for (const separate of [pair % 2 === 0, pair % 2 !== 0]) {
          const start = performance.now();
          await run(separate);
          const samples = separate ? before : after;
          samples.push(Math.round((performance.now() - start) * 100) / 100);
        }
      }
      const summarize = (values: number[]) => {
        values.sort((a, b) => a - b);
        return { n: values.length, p50Ms: values[49], p95Ms: values[94] };
      };
      const result = { plan, before: summarize(before), after: summarize(after) };
      console.info('Synthetic analytics', report.label, JSON.stringify(result));
    }
  }, 60_000);

  test('counts new, won and paid against the previous range', async () => {
    const figures = await analytics();
    expect(figures.range).toEqual({ from: FROM, to: TO, days: 10 });
    expect(figures.comparison).toEqual({ from: day(-19), to: day(-10) });
    expect(figures.kpis.newLeads).toEqual({ current: 4, previous: 2 });
    // Won by won date: L1, L2 (created earlier, activated 3 days ago), L3, L7; before: L6.
    expect(figures.kpis.won).toEqual({ current: 4, previous: 1 });
    // L1's paid, and L3's custom `Paid` read case-insensitively.
    expect(figures.kpis.paid).toEqual({ current: 2, previous: 0 });
    expect(figures.kpis.followUps).toEqual({ due: 2, overdue: 1 });
    expect(figures.trend).toHaveLength(10);
    expect(figures.trend.reduce((sum, entry) => sum + entry.current, 0)).toBe(4);
    expect(figures.trend.reduce((sum, entry) => sum + (entry.previous ?? 0), 0)).toBe(2);
  });

  test('earns commission by percent of the frozen price and by fixed amount, by won date', async () => {
    const figures = await analytics();
    // L1: 5000 × 10 % × 2 = 1000; L2: the plan's current 10 % of 5000 = 500; L3: fixed 2500.
    expect(figures.commission).toMatchObject({
      earnedMinor: { current: 4000, previous: 0 },
      expectedMinor: 500,
      wonWithoutCommission: 1,
      anyPlanHasCommission: true,
      wonDateBasis: 'status_change_else_created',
    });
    expect(figures.commissionTrend?.reduce((sum, entry) => sum + entry.earnedMinor, 0)).toBe(4000);
    // L1's earning lands on the day it was first activated (yesterday), not its creation.
    expect(figures.commissionTrend?.find((entry) => entry.bucket === day(-1))?.earnedMinor).toBe(
      1000,
    );
  });

  test('never adds two currencies together', async () => {
    // A site that sold in Canadian dollars and then moved its plan to US dollars.
    await admin`delete from app.workspaces where id = ${MIXED_SITE}`;
    await admin`insert into app.workspaces (id, slug, name) values (${MIXED_SITE}, 'analytics-b03', 'b03')`;
    await admin`
      insert into app.plans (
        id, workspace_id, lead_type, name, price_minor, currency, billing_period, payment_required,
        custom_values, commission_type, commission_rate_bps, commission_minor
      ) values
        (${PLAN_USD}, ${MIXED_SITE}, 'sim_order', 'US 50', 5000, 'USD', 'month', true,
          '{}'::jsonb, 'fixed', null, 700)
    `;
    const percent = { type: 'percent', rateBps: 1000 };
    const sold = (order: unknown, daysAgo = 1, stage = 'completed') =>
      lead({ workspaceId: MIXED_SITE, daysAgo, stage, order });
    // Frozen in each currency: CAD 5.00 and USD 5.00.
    await sold({ planId: PLAN_USD, plan: snapshot(PLAN_USD, percent) });
    await sold({ planId: PLAN_USD, plan: { ...snapshot(PLAN_USD, percent), currency: 'USD' } });
    // A CAD copy with no commission on it takes the plan's fixed USD 7.00: US dollars.
    await sold({ planId: PLAN_USD, plan: snapshot(PLAN_USD) });
    // Open with no copy: the plan's own USD 7.00 is expected.
    await sold({ planId: PLAN_USD }, 1, 'pending');
    // The range before: USD 5.00.
    await sold({ planId: PLAN_USD, plan: { ...snapshot(PLAN_USD, percent), currency: 'USD' } }, 12);

    const figures = await analytics({ workspaceId: MIXED_SITE });
    expect(figures.commission).toMatchObject({
      earnedMinor: { current: 500, previous: 0 },
      expectedMinor: 0,
      byCurrency: [
        { currency: 'CAD', earnedMinor: { current: 500, previous: 0 }, expectedMinor: 0 },
        { currency: 'USD', earnedMinor: { current: 1200, previous: 500 }, expectedMinor: 700 },
      ],
    });
    expect(figures.commissionTrend?.find((entry) => entry.bucket === day(-1))).toEqual({
      bucket: day(-1),
      earnedMinor: 500,
      byCurrency: [
        { currency: 'CAD', earnedMinor: 500 },
        { currency: 'USD', earnedMinor: 1200 },
      ],
    });
  });

  test('resolves plans by frozen copy, link and website slug; unmatched slugs count apart', async () => {
    const figures = await analytics();
    expect(figures.mix.plans).toEqual(
      expect.arrayContaining([
        { planId: PLAN_PERCENT, name: 'Unlimited 50', total: 2 },
        { planId: PLAN_FIXED, name: 'Fibre 500', total: 1 },
        { planId: null, name: 'No plan matched', total: 1 },
      ]),
    );
    const fixed = await analytics({ planId: PLAN_FIXED });
    expect(fixed.kpis.newLeads.current).toBe(1);
    expect(fixed.commission?.earnedMinor.current).toBe(2500);
  });

  test('applies the type, source, partner, assignee, payment and delivery filters', async () => {
    const internet = await analytics({ leadType: 'internet' });
    expect(internet.kpis.newLeads.current).toBe(2);
    expect(internet.kpis.won.current).toBe(2);
    // Address cities are trimmed and case-folded into one; leads with no city are left out.
    expect(internet.cities).toEqual([{ key: 'Saskatoon', total: 2, won: 2 }]);
    // L3 (facebook) and L7 (no source), both won.
    expect(internet.sourceSales).toEqual(
      expect.arrayContaining([
        { key: 'facebook', total: 1, won: 1 },
        { key: '(none)', total: 1, won: 1 },
      ]),
    );
    expect(internet.timeToWin.won).toBe(2);
    expect(internet.timeToWin.buckets.reduce((sum, entry) => sum + entry.total, 0)).toBe(2);
    // Neither has an entry by a person: not worked, which is not "answered at once".
    expect(internet.firstResponse).toEqual({
      leads: 2,
      medianHours: null,
      withinHour: 0,
      withinDay: 0,
      never: 2,
    });
    expect(internet.commission?.earnedMinor.current).toBe(2500);
    expect(internet.statuses.payment).toEqual(expect.arrayContaining([{ key: 'paid', total: 1 }]));
    expect(internet.statuses.commission).toEqual(
      expect.arrayContaining([{ key: 'received', total: 1 }]),
    );

    expect((await analytics({ source: 'google' })).kpis.newLeads.current).toBe(2);
    expect((await analytics({ partner: 'PT-7' })).kpis.newLeads.current).toBe(1);
    const mine = await analytics({ assignee: TEAMMATE });
    expect(mine.kpis.newLeads.current).toBe(2);
    expect(mine.kpis.followUps).toEqual({ due: 2, overdue: 1 });
    expect((await analytics({ assignee: 'none' })).kpis.newLeads.current).toBe(2);
    expect((await analytics({ paymentStatus: 'paid' })).kpis.newLeads.current).toBe(2);
    const pickup = await analytics({ leadType: 'sim_order', delivery: 'pickup' });
    expect(pickup.kpis.newLeads.current).toBe(1);

    const sim = await analytics({ leadType: 'sim_order' });
    // L1 was moved a day after it arrived (noon to 13:00 the next day); L4 by nobody.
    expect(sim.firstResponse).toEqual({
      leads: 2,
      medianHours: 25,
      withinHour: 0,
      withinDay: 0,
      never: 1,
    });
    expect(sim.mix.delivery).toEqual(
      expect.arrayContaining([
        { key: 'esim', total: 1 },
        { key: 'pickup', total: 1 },
      ]),
    );
    expect(sim.stages).toEqual(
      expect.arrayContaining([
        { leadType: 'sim_order', stage: 'cancelled', total: 1 },
        { leadType: 'sim_order', stage: 'completed', total: 1 },
        { leadType: 'sim_order', stage: 'pending', total: 1 },
      ]),
    );
    expect(sim.sources).toEqual([{ key: 'google', total: 2 }]);
    expect(sim.partners).toEqual([{ code: 'PT-7', name: null, total: 1 }]);
  });

  test('counts arrivals by weekday and hour, and open leads by how long they waited', async () => {
    const figures = await analytics();
    // The five created in the range, the cancelled order aside: noon UTC is morning in Toronto.
    expect(figures.arrivals.reduce((sum, entry) => sum + entry.total, 0)).toBe(4);
    expect(figures.arrivals.every((entry) => entry.hour === 7 || entry.hour === 8)).toBe(true);
    expect(figures.arrivals.every((entry) => entry.weekday >= 1 && entry.weekday <= 7)).toBe(true);
    // Only L4 is neither won nor closed; it is about a day old.
    expect(figures.openAge.map((entry) => entry.key)).toEqual([
      'under_1',
      '1_2',
      '3_6',
      '7_13',
      '14_29',
      'over_30',
    ]);
    const recent = figures.openAge.slice(0, 2).reduce((sum, entry) => sum + entry.total, 0);
    expect(recent).toBe(1);
    expect(figures.openAge.reduce((sum, entry) => sum + entry.total, 0)).toBe(1);
    // The range does not narrow the open leads; a filter does.
    const today = await analytics({ from: TO, to: TO });
    expect(today.openAge).toEqual(figures.openAge);
    const internet = await analytics({ leadType: 'internet' });
    expect(internet.openAge.every((entry) => entry.total === 0)).toBe(true);
  });

  test('reports the team, the comparison modes and a type with no plan commission', async () => {
    const figures = await analytics();
    expect(figures.team).toEqual(
      expect.arrayContaining([
        { actorId: TEAMMATE, assigned: 2, won: 1, overdue: 1 },
        // L3, L5 (cancelled) and L7.
        { actorId: null, assigned: 3, won: 2, overdue: 0 },
      ]),
    );
    const none = await analytics({ compare: 'none' });
    expect(none.comparison).toBeNull();
    expect(none.kpis.newLeads.previous).toBeNull();
    expect(none.trend.every((entry) => entry.previous === null)).toBe(true);
    const lastYear = await analytics({ compare: 'last_year', group: 'month' });
    expect(lastYear.kpis.newLeads.previous).toBe(0);
    expect(lastYear.trend.length).toBeGreaterThanOrEqual(1);
    const mobility = await analytics({ leadType: 'mobility' });
    expect(mobility.commission?.anyPlanHasCommission).toBe(false);
    expect(mobility.kpis.newLeads.current).toBe(0);
  });

  test('works out the comparison ranges', () => {
    expect(comparisonRange('2026-11-01', '2026-11-07', 'previous')).toEqual({
      from: '2026-10-25',
      to: '2026-10-31',
    });
    expect(comparisonRange('2026-01-01', '2026-03-31', 'last_year')).toEqual({
      from: '2025-01-01',
      to: '2025-03-31',
    });
    expect(comparisonRange('2026-01-01', '2026-01-31', 'none')).toBeNull();
  });
});

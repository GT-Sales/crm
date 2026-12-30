import { randomUUID } from 'node:crypto';

import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  FLOW_LEAD_COUNT_DAYS,
  automationKeySchema,
  flowDefinitionSchemaFor,
  flowLeadCountsResponseSchema,
  type FlowLeadCounts,
} from '@gt-sales/contracts';
import { createDatabaseClient, type DatabaseClient } from '@gt-sales/db';
import { applyMigrations } from '@gt-sales/db/migrations';
import { TEST_RUNTIME_PASSWORD } from '@gt-sales/db/test-helpers';

import { DatabaseCampaignStore } from '../src/automations/campaign-store.js';
import { DatabaseFlowStore } from '../src/automations/flow-store.js';
import { lastDays } from '../src/automations/lead-counts.js';
import { runAutomationTick } from '../src/automations/tick.js';
import { DatabaseInboundReplyStore } from '../src/email/inbound.js';
import { customerEmailEnvironmentFromEnv } from '../src/email/senders.js';
import { disposableTestDatabaseUrl, flowKey, insertActiveFlow } from './support/flows.js';

/** How many leads each flow holds and took in, day by day (automations/lead-counts.ts). */

describe('the days counted', () => {
  it('are the site’s own calendar days, today last', () => {
    // 05:30 UTC on Dec 28 is still the evening of Dec 27 in Vancouver.
    const days = lastDays(new Date('2026-12-28T05:30:00Z'), 'America/Vancouver');
    expect(days).toHaveLength(FLOW_LEAD_COUNT_DAYS);
    expect(days[0]?.date).toBe('2026-12-14');
    expect(days.at(-1)?.date).toBe('2026-12-27');
    expect(lastDays(new Date('2026-12-28T05:30:00Z'), 'UTC').at(-1)?.date).toBe('2026-12-28');
  });

  it('keep their length in hours when the clocks change', () => {
    const days = lastDays(new Date('2026-11-05T12:00:00Z'), 'America/Toronto');
    const change = days.findIndex(({ date }) => date === '2026-11-01');
    const hours = (Number(days[change + 1]?.from) - Number(days[change]?.from)) / 3_600_000;
    expect(hours).toBe(25);
  });
});

const migrationUrl = disposableTestDatabaseUrl();
const databaseTest = migrationUrl ? describe : describe.skip;

const SITE = '18000000-0000-4000-8000-000000008821';
const OTHER_SITE = '18000000-0000-4000-8000-000000008822';
const STAFF = '28000000-0000-4000-8000-000000008821';
const RUNNER = '28000000-0000-4000-8000-000000008823';
const DAY = 86_400_000;
const SERIES = flowKey('8821', 1);
const OFF_LATER = flowKey('8821', 2);
const PLAIN = flowKey('8821', 3);
const QUIET = flowKey('8821', 4);
const ARCHIVED = flowKey('8821', 5);
const LATER = flowKey('8821', 6);

const ENV: NodeJS.ProcessEnv = {
  EMAIL_PROVIDER: 'fake',
  NODE_ENV: 'test',
  EMAIL_CONTACT_HASH_SECRET: 'ci-email-contact-hash-secret-0123456789',
};
const RULES = {
  stopOnReply: true,
  stopOnStatusChange: true,
  goalStages: ['won'],
  allowAgain: true,
};
const written = (id: string) => ({
  id,
  kind: 'write_email',
  subject: 'Hello',
  body: 'Hello {first name}',
});
const wait = (id: string) => ({ id, kind: 'wait', for: { amount: 1, unit: 'days' } });
const picked = { kind: 'campaign_picked', leadTypes: ['internet'], when: null };

databaseTest('lead counts', () => {
  let admin: ReturnType<typeof postgres>;
  let database: DatabaseClient;
  let campaigns: DatabaseCampaignStore;
  let flows: DatabaseFlowStore;
  const environment = customerEmailEnvironmentFromEnv(ENV);
  const scope = (workspaceId = SITE) => ({
    workspaceId,
    actorId: STAFF,
    requestId: randomUUID(),
  });

  const insertLead = async (): Promise<string> => {
    const id = randomUUID();
    await admin`
      insert into app.leads (
        id, workspace_id, lead_type, status, stage, consent_version, attribution, payload,
        full_name, email
      ) values (
        ${id}, ${SITE}, 'internet', 'submitted', 'qualified', 'ci', '{}'::jsonb,
        ${admin.json({ schemaVersion: 1, payload: { streetAddress: '1 Main St', city: 'Surrey' } })},
        'Made Up', ${`${id}@example.test`}
      )
    `;
    return id;
  };
  const pick = async (leadId: string, key: string) => {
    const outcome = await campaigns.pick(scope(), leadId, automationKeySchema.parse(key));
    if (outcome.status !== 'ok') throw new Error(`pick refused: ${JSON.stringify(outcome)}`);
  };
  /** `count` new leads put into the campaign, as if `daysAgo` days ago at noon on the site's clock. */
  const enter = async (key: string, count: number, daysAgo: number): Promise<string[]> => {
    const leads: string[] = [];
    for (let index = 0; index < count; index += 1) {
      const leadId = await insertLead();
      await pick(leadId, key);
      await backdate(key, leadId, daysAgo);
      leads.push(leadId);
    }
    return leads;
  };
  const backdate = async (key: string, leadId: string, daysAgo: number) => {
    const from = lastDays(new Date(), 'America/Toronto').at(-1 - daysAgo)?.from;
    if (!from) throw new Error('outside the days counted');
    const at = daysAgo === 0 ? from : new Date(from.getTime() + DAY / 2);
    await admin`
      update app.automation_runs set created_at = ${at}
      where workspace_id = ${SITE} and automation_key = ${key} and lead_id = ${leadId}
    `;
  };
  const tick = async (at: number) => {
    for (let round = 0; round < 3; round += 1) {
      await runAutomationTick(
        { database, environment, now: () => new Date(at) },
        { authorizedWorkspaceIds: [SITE], actorId: RUNNER },
      );
    }
  };
  const countsOf = async (key: string): Promise<FlowLeadCounts> => {
    const answer = flowLeadCountsResponseSchema.parse({
      ...(await flows.leadCounts(scope())),
      requestId: randomUUID(),
    });
    const counts = answer.flows.find((flow) => flow.key === key);
    if (!counts) throw new Error('the flow is not counted');
    const { inside, finished, nothingDone, switchedOff, leftEarly, failed } = counts.outcomes;
    expect(inside + finished + nothingDone + switchedOff + leftEarly + failed).toBe(counts.total);
    return counts;
  };
  const recent = (counts: FlowLeadCounts, days: number) => counts.cameIn.slice(-days);
  const addFlow = (key: string, name: string, definition: unknown) =>
    insertActiveFlow(admin, {
      workspaceId: SITE,
      key,
      name,
      enabled: true,
      definition: flowDefinitionSchemaFor('custom').parse(definition),
      actorId: STAFF,
    });

  beforeAll(async () => {
    vi.stubEnv('BACKEND_PUBLIC_URL', 'https://api.campaign.example');
    vi.stubEnv('EMAIL_CONTACT_HASH_SECRET', ENV['EMAIL_CONTACT_HASH_SECRET']);
    if (!migrationUrl) throw new Error('TEST_MIGRATION_DATABASE_URL is required');
    await applyMigrations({ connectionString: migrationUrl, ssl: false });
    admin = postgres(migrationUrl, { max: 2, prepare: false, ssl: false, onnotice: () => {} });
    await admin.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(745284914)`;
      await tx.unsafe(`ALTER ROLE app_runtime PASSWORD '${TEST_RUNTIME_PASSWORD}'`);
    });
    await admin`delete from app.outbox_jobs where workspace_id = ${SITE}`;
    await admin`delete from app.workspaces where id in (${SITE}, ${OTHER_SITE})`;
    await admin`
      insert into app.workspaces (id, slug, name) values
        (${SITE}, 'lead-counts-8821', 'Counted Site'),
        (${OTHER_SITE}, 'lead-counts-8822', 'Other Site')
    `;
    await admin`
      insert into app.memberships (workspace_id, user_id, membership_type, status)
      values (${SITE}, ${STAFF}, 'staff', 'active')
    `;
    await admin`insert into app.roles (workspace_id, name) values (${SITE}, 'owner')`;
    await admin`
      insert into app.membership_roles (workspace_id, membership_id, role_id)
      select m.workspace_id, m.id, r.id from app.memberships m
      join app.roles r on r.workspace_id = m.workspace_id and r.name = 'owner'
      where m.workspace_id = ${SITE}
    `;
    await admin`
      insert into app.workspace_email_settings (
        workspace_id, from_name, from_address, reply_to, logo_url, brand_color, footer_text,
        site_url, updated_by
      ) values (${SITE}, 'Counted', 'hello@campaign.example', null, null, '#123abc', '',
        'https://campaign.example', ${STAFF})
    `;
    const runtimeUrl = new URL(migrationUrl);
    runtimeUrl.username = 'app_runtime';
    runtimeUrl.password = TEST_RUNTIME_PASSWORD;
    database = createDatabaseClient({
      connectionString: runtimeUrl.toString(),
      ssl: false,
      maxConnections: 6,
    });
    campaigns = new DatabaseCampaignStore(database, environment);
    flows = new DatabaseFlowStore(database);
    await campaigns.saveSettings(scope(), {
      timeZone: 'America/Toronto',
      sendFromHour: 0,
      sendUntilHour: 24,
      maxEmailsPerDay: 10,
    });

    const series = {
      schemaVersion: 1,
      trigger: picked,
      campaign: RULES,
      steps: [written('s_one'), wait('s_wait'), written('s_two')],
    };
    await addFlow(SERIES, 'Series', series);
    await addFlow(OFF_LATER, 'Switched off later', series);
    await addFlow(ARCHIVED, 'Archived later', series);
    await addFlow(LATER, 'In daily groups', series);
    await addFlow(PLAIN, 'One email, no wait', {
      schemaVersion: 1,
      trigger: picked,
      campaign: RULES,
      steps: [written('s_one')],
    });
    // The question is never true, so nothing is ever sent.
    await addFlow(QUIET, 'Never says a word', {
      schemaVersion: 1,
      trigger: picked,
      campaign: RULES,
      steps: [
        {
          id: 's_if',
          kind: 'if_else',
          condition: { match: 'all', items: [{ kind: 'stage', op: 'in', stages: ['lost'] }] },
          then: [written('s_never')],
          else: [],
        },
      ],
    });
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await database?.close();
    await admin?.end();
  });

  it('counts the leads inside now and those that came in on each day', async () => {
    await enter(SERIES, 10, 2);
    await enter(SERIES, 20, 1);
    await enter(SERIES, 5, 0);
    const counts = await countsOf(SERIES);
    expect(counts).toMatchObject({ inside: 35, startingLater: 0, total: 35 });
    expect(recent(counts, 4)).toEqual([0, 10, 20, 5]);
  });

  it('says how those leads ended, and a lead that comes back is one lead', async () => {
    const [answered] = await enter(SERIES, 1, 0);
    if (!answered) throw new Error('no lead');
    await new DatabaseInboundReplyStore(database).record({
      workspaceId: SITE,
      leadId: answered,
      inboundId: randomUUID(),
      subject: 'Re: hello',
      text: 'Yes please',
      from: `${answered}@example.test`,
    });
    expect(await countsOf(SERIES)).toMatchObject({
      inside: 35,
      total: 36,
      outcomes: { inside: 35, leftEarly: 1 },
    });
    // Twice on one day is one lead that day; on two days it counts on each, and once in all.
    await pick(answered, SERIES);
    const again = await countsOf(SERIES);
    expect(again).toMatchObject({ inside: 36, total: 36, outcomes: { inside: 36, leftEarly: 0 } });
    expect(recent(again, 3)).toEqual([10, 20, 6]);

    await tick(Date.now() + DAY + 60_000);
    expect(await countsOf(SERIES)).toMatchObject({
      inside: 0,
      total: 36,
      outcomes: { inside: 0, finished: 36, nothingDone: 0 },
    });
  });

  it('tells leads taken out by the switch from leads that finished', async () => {
    await enter(OFF_LATER, 4, 1);
    const key = automationKeySchema.parse(OFF_LATER);
    const off = await flows.setEnabled(scope(), key, false);
    expect(off.status).toBe('ok');
    const counts = await countsOf(OFF_LATER);
    // They did come in, so the day keeps them; none is inside and none finished.
    expect(recent(counts, 2)).toEqual([4, 0]);
    expect(counts).toMatchObject({
      inside: 0,
      total: 4,
      outcomes: { finished: 0, switchedOff: 4, leftEarly: 0 },
    });
    const summary = (await campaigns.list(scope())).campaigns.find((entry) => entry.key === key);
    expect(summary?.counts).toMatchObject({ stopped: 4, switchedOff: 4, finished: 0 });
  });

  it('does not call a run that sent nothing finished like the others', async () => {
    await enter(PLAIN, 2, 0);
    await enter(QUIET, 3, 0);
    expect(await countsOf(PLAIN)).toMatchObject({ outcomes: { finished: 2, nothingDone: 0 } });
    expect(await countsOf(QUIET)).toMatchObject({
      inside: 0,
      outcomes: { finished: 0, nothingDone: 3 },
    });
    const { campaigns: listed } = await campaigns.list(scope());
    const quiet = listed.find((entry) => entry.key === QUIET);
    expect(quiet?.counts).toMatchObject({ finished: 3, finishedNoEmail: 3 });
  });

  it('does not count a lead the start turned away, nor one from before these days', async () => {
    const before = await countsOf(PLAIN);
    const turnedAway = await insertLead();
    const old = await insertLead();
    await admin`
      insert into app.automation_runs
        (workspace_id, automation_key, automation_id, lead_id, status, reason, created_at, finished_at)
      select workspace_id, key, id, ${turnedAway}, 'skipped', 'in_other_campaign', now(), now()
      from app.automations where workspace_id = ${SITE} and key = ${PLAIN}
    `;
    await admin`
      insert into app.automation_runs
        (workspace_id, automation_key, automation_id, lead_id, status, created_at, finished_at)
      select workspace_id, key, id, ${old}, 'completed', now() - interval '20 days', now()
      from app.automations where workspace_id = ${SITE} and key = ${PLAIN}
    `;
    expect(await countsOf(PLAIN)).toEqual(before);
  });

  it('keeps leads that start on a later day apart from those inside', async () => {
    const leads = [await insertLead(), await insertLead(), await insertLead()];
    await admin`update app.leads set stage = 'old_due' where id = any(${leads})`;
    const added = await campaigns.addMany(scope(), automationKeySchema.parse(LATER), {
      leadType: 'internet',
      stage: 'old_due',
      perDay: 1,
      preview: false,
    });
    expect(added).toMatchObject({ status: 'ok', value: { added: 3, days: 3 } });
    expect(await countsOf(LATER)).toMatchObject({ inside: 0, startingLater: 3, total: 0 });
    await tick(Date.now() + 1000);
    const counts = await countsOf(LATER);
    expect(counts).toMatchObject({ inside: 1, startingLater: 2, total: 1 });
    expect(recent(counts, 1)).toEqual([1]);
  });

  it('leaves out archived flows, and shows a site only its own', async () => {
    await enter(ARCHIVED, 1, 0);
    await flows.archive(scope(), automationKeySchema.parse(ARCHIVED));
    const own = await flows.leadCounts(scope());
    expect(own.timeZone).toBe('America/Toronto');
    expect(own.flows.map((flow) => flow.key)).not.toContain(ARCHIVED);
    expect((await flows.leadCounts(scope(OTHER_SITE))).flows).toEqual([]);
  });
});

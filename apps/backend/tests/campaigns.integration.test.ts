import { randomUUID } from 'node:crypto';

import postgres from 'postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  automationKeySchema,
  buildPropertyCatalog,
  flowDefinitionSchemaFor,
  leadStageSchema,
  noAnswerCampaign,
  untilInstalledCampaign,
  zonedClock,
  zonedInstant,
  type CampaignRules,
  type PropertyCatalog,
} from '@gt-sales/contracts';
import { createDatabaseClient, type DatabaseClient } from '@gt-sales/db';
import { applyMigrations } from '@gt-sales/db/migrations';
import { TEST_RUNTIME_PASSWORD } from '@gt-sales/db/test-helpers';

import { DatabaseCampaignStore } from '../src/automations/campaign-store.js';
import { DatabaseFlowStore } from '../src/automations/flow-store.js';
import { runAutomationTick } from '../src/automations/tick.js';
import { DatabaseInboundReplyStore } from '../src/email/inbound.js';
import { customerEmailEnvironmentFromEnv } from '../src/email/senders.js';
import { DatabaseEmailStore } from '../src/email/store.js';
import { DatabaseLeadStore } from '../src/leads/store.js';
import { DatabaseLeadWorkStore } from '../src/leads/work-store.js';
import { loadPropertyRows } from '../src/properties/catalog.js';
import { disposableTestDatabaseUrl, flowKey, insertActiveFlow } from './support/flows.js';

const migrationUrl = disposableTestDatabaseUrl();
const databaseTest = migrationUrl ? describe : describe.skip;

const SITE = '18000000-0000-4000-8000-000000008801';
const STAFF = '28000000-0000-4000-8000-000000008801';
const RUNNER = '28000000-0000-4000-8000-000000008803';
const ZONE = 'America/Vancouver';
const DAY = 86_400_000;
const NO_ANSWER = flowKey('8801', 1);
const UNTIL_INSTALLED = flowKey('8801', 2);
const OFFER = flowKey('8801', 3);
const SHIPPED = flowKey('8801', 4);
const SECOND = flowKey('8801', 5);
const DATES = flowKey('8801', 6);
const REMINDER = flowKey('8801', 7);
const ANSWERED = flowKey('8801', 8);
const PATIENT = flowKey('8801', 9);
const EXPRESS = flowKey('8801', 10);
const TAG_SERIES = flowKey('8801', 31);
const TAG_OFFER = flowKey('8801', 32);
const TAG_CHAIN = flowKey('8801', 33);
const onlyIn = (stage: string) => ({
  match: 'all',
  items: [{ kind: 'stage', op: 'in', stages: [stage] }],
});

const ENV: NodeJS.ProcessEnv = {
  EMAIL_PROVIDER: 'fake',
  NODE_ENV: 'test',
  EMAIL_CONTACT_HASH_SECRET: 'ci-email-contact-hash-secret-0123456789',
};
const RULES: CampaignRules = {
  stopOnReply: true,
  stopOnStatusChange: true,
  goalStages: [],
  allowAgain: false,
};
const written = (id: string, subject: string, body = 'Hello {first name}') => ({
  id,
  kind: 'write_email',
  subject,
  body,
});
const pickedIn = (stage: string) => ({
  kind: 'campaign_picked',
  leadTypes: ['internet'],
  when: { match: 'all', items: [{ kind: 'stage', op: 'in', stages: [stage] }] },
});

databaseTest('campaigns', () => {
  let admin: ReturnType<typeof postgres>;
  let database: DatabaseClient;
  let work: DatabaseLeadWorkStore;
  let campaigns: DatabaseCampaignStore;
  let catalog: PropertyCatalog;
  const environment = customerEmailEnvironmentFromEnv(ENV);
  const scope = () => ({ workspaceId: SITE, actorId: STAFF, requestId: randomUUID() });

  const tick = async (at: number) => {
    // One tick moves a run to its next wait; a wait due at the same moment is the next tick's.
    for (let round = 0; round < 3; round += 1) {
      await runAutomationTick(
        { database, environment, now: () => new Date(at) },
        { authorizedWorkspaceIds: [SITE], actorId: RUNNER },
      );
    }
  };

  const insertLead = async (stage = 'qualified', email: string | null = 'x'): Promise<string> => {
    const id = randomUUID();
    await admin`
      insert into app.leads (
        id, workspace_id, lead_type, status, stage, consent_version, attribution, payload,
        full_name, email
      ) values (
        ${id}, ${SITE}, 'internet', 'submitted', ${stage}, 'ci', '{}'::jsonb,
        ${admin.json({ schemaVersion: 1, payload: { streetAddress: '1 Main St', city: 'Surrey' } })},
        'Nadia Khan', ${email && `${id}@example.test`}
      )
    `;
    return id;
  };

  const update = async (leadId: string, change: Record<string, unknown>) => {
    const outcome = await work.updateLead({ ...scope(), leadId, catalog, ...change });
    if (outcome.status !== 'updated') throw new Error(`update refused: ${outcome.status}`);
  };
  const details = (leadId: string, values: Record<string, unknown>) =>
    update(leadId, { customValues: values });

  const mails = async (leadId: string) => {
    const rows = await admin<{ subject: string; text: string }[]>`
      select payload -> 'rendered' ->> 'subject' as subject,
        payload -> 'rendered' ->> 'text' as text
      from app.outbox_jobs
      where workspace_id = ${SITE} and payload ->> 'leadId' = ${leadId}
        and job_type = 'lead_customer_email'
      order by created_at, id
    `;
    return rows;
  };
  const subjects = async (leadId: string) => (await mails(leadId)).map((mail) => mail.subject);
  const place = async (leadId: string) => {
    const rows = await admin<{ key: string; status: string; reason: string | null }[]>`
      select a.key, c.status, c.reason from app.campaign_leads c
      join app.automations a on a.id = c.automation_id
      where c.lead_id = ${leadId} order by c.created_at desc, c.id
    `;
    return rows.map((row) => ({ ...row }));
  };
  /** A mail from the customer, as the provider's webhook hands it on. */
  const reply = async (leadId: string) => {
    const recorded = await new DatabaseInboundReplyStore(database).record({
      workspaceId: SITE,
      leadId,
      inboundId: randomUUID(),
      subject: 'Re: your order',
      text: 'Signed, thanks',
      from: `${leadId}@example.test`,
    });
    expect(recorded).toBe('recorded');
  };
  const pick = (leadId: string, key: string | null) =>
    campaigns.pick(scope(), leadId, key === null ? null : automationKeySchema.parse(key));

  const addFlow = (key: string, name: string, definition: unknown) =>
    insertActiveFlow(admin, {
      workspaceId: SITE,
      key,
      name,
      enabled: true,
      definition: flowDefinitionSchemaFor('custom').parse(definition),
      actorId: STAFF,
    });

  const setHours = (from: number, until: number, most = 10) =>
    campaigns.saveSettings(scope(), {
      timeZone: ZONE,
      sendFromHour: from,
      sendUntilHour: until,
      maxEmailsPerDay: most,
    });
  /** `days` from today at `hour` on the site's clock, and that day as staff type it. */
  const siteDay = (days: number, hour = 9) => {
    const clock = zonedClock(new Date(), ZONE);
    const at = zonedInstant(clock.year, clock.month, clock.day + days, hour, ZONE).getTime();
    const day = new Date(Date.UTC(clock.year, clock.month - 1, clock.day + days))
      .toISOString()
      .slice(0, 10);
    return { at, day };
  };

  beforeAll(async () => {
    // The unsubscribe link of every campaign mail.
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
    await admin`delete from app.workspaces where id = ${SITE}`;
    await admin`insert into app.workspaces (id, slug, name) values (${SITE}, 'campaigns-8801', 'Campaign Site')`;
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
      ) values (${SITE}, 'Campaign Net', 'hello@campaign.example', null, null, '#123abc', '',
        'https://campaign.example', ${STAFF})
    `;
    await admin`
      insert into app.properties (workspace_id, object, key, origin, label, kind, position)
      values
        (${SITE}, 'lead', 'custom_delivery_date', 'custom', 'Delivery date', 'date', 1),
        (${SITE}, 'lead', 'custom_installation_date', 'custom', 'Installation date', 'date', 2),
        (${SITE}, 'lead', 'custom_tracking_number', 'custom', 'Tracking number', 'text', 3)
    `;
    const runtimeUrl = new URL(migrationUrl);
    runtimeUrl.username = 'app_runtime';
    runtimeUrl.password = TEST_RUNTIME_PASSWORD;
    database = createDatabaseClient({
      connectionString: runtimeUrl.toString(),
      ssl: false,
      maxConnections: 6,
    });
    work = new DatabaseLeadWorkStore(database, environment);
    campaigns = new DatabaseCampaignStore(database, environment);
    catalog = await database.withTenantTx({ workspaceId: SITE, actorId: STAFF }, async (tx) =>
      buildPropertyCatalog(await loadPropertyRows(tx, 'lead'), 'lead', { plans: [] }),
    );

    await addFlow(NO_ANSWER, 'No answer', {
      ...noAnswerCampaign({ leadTypes: ['internet'] }),
      trigger: pickedIn('qualified'),
    });
    await addFlow(
      UNTIL_INSTALLED,
      'Until installed',
      untilInstalledCampaign({
        leadType: 'internet',
        wonStage: 'won',
        installedStage: 'installed',
        deliveryKey: 'custom_delivery_date',
        installationKey: 'custom_installation_date',
      }),
    );
    await addFlow(OFFER, 'Offer', {
      schemaVersion: 1,
      trigger: pickedIn('old_due'),
      campaign: RULES,
      steps: [written('s_offer', 'Unlimited internet for $48/month')],
    });
    await addFlow(SHIPPED, 'On its way', {
      schemaVersion: 1,
      trigger: {
        kind: 'property_changed',
        leadTypes: ['internet'],
        key: 'custom_tracking_number',
        value: null,
        when: { match: 'all', items: [{ kind: 'stage', op: 'in', stages: ['won'] }] },
      },
      steps: [written('s_way', 'On its way', 'Tracking number: {prop:custom_tracking_number}')],
    });
    await addFlow(SECOND, 'Second', {
      schemaVersion: 1,
      trigger: { kind: 'campaign_picked', leadTypes: ['internet'], when: null },
      campaign: RULES,
      steps: [
        { id: 's_wait', kind: 'wait', for: { amount: 1, unit: 'days' } },
        { id: 's_move', kind: 'move_campaign', flowKey: DATES },
      ],
    });
    await addFlow(DATES, 'Two at once', {
      schemaVersion: 1,
      trigger: { kind: 'campaign_picked', leadTypes: ['internet'], when: null },
      campaign: RULES,
      steps: [written('s_one', 'One'), written('s_two', 'Two')],
    });
    await addFlow(REMINDER, 'Technician reminder', {
      schemaVersion: 1,
      trigger: {
        kind: 'date_near',
        leadTypes: ['internet'],
        key: 'custom_installation_date',
        days: -1,
        hour: 9,
        when: onlyIn('old_due'),
      },
      steps: [written('s_soon', 'See you tomorrow')],
    });
    await addFlow(ANSWERED, 'Customer answered', {
      schemaVersion: 1,
      trigger: { kind: 'customer_replied', leadTypes: ['internet'], when: onlyIn('old_due') },
      steps: [written('s_thanks', 'Thanks for your answer')],
    });
    await addFlow(EXPRESS, 'Express', {
      schemaVersion: 1,
      trigger: {
        kind: 'property_changed',
        leadTypes: ['internet'],
        key: 'custom_tracking_number',
        value: 'EXPRESS',
        when: onlyIn('old_due'),
      },
      steps: [written('s_fast', 'Express delivery')],
    });
    await addFlow(PATIENT, 'Waits five days', {
      schemaVersion: 1,
      trigger: { kind: 'campaign_picked', leadTypes: ['internet'], when: null },
      campaign: RULES,
      steps: [
        { id: 's_for', kind: 'wait_for', keys: ['custom_delivery_date'], maxDays: 5 },
        written('s_then', 'After the wait'),
      ],
    });
    const onTag = (tag: string) => ({
      kind: 'tag_added',
      leadTypes: ['internet'],
      tag,
      when: null,
    });
    await addFlow(TAG_SERIES, 'Tag series', {
      schemaVersion: 1,
      trigger: onTag('Call back'),
      campaign: { ...RULES, stopOnStatusChange: false },
      steps: [
        written('s_first', 'First from the tag'),
        { id: 's_day', kind: 'wait', for: { amount: 1, unit: 'days' } },
        written('s_next', 'Second from the tag'),
      ],
    });
    await addFlow(TAG_OFFER, 'Tag offer', {
      schemaVersion: 1,
      trigger: onTag('call BACK'),
      campaign: RULES,
      steps: [
        written('s_offer', 'Offer from the tag'),
        { id: 's_day', kind: 'wait', for: { amount: 1, unit: 'days' } },
        written('s_more', 'More from the offer'),
      ],
    });
    // Its own steps change tags: one starts nothing, one would start itself again.
    await addFlow(TAG_CHAIN, 'Tag chain', {
      schemaVersion: 1,
      trigger: onTag('Loop'),
      steps: [
        { id: 's_off', kind: 'update_lead', change: { kind: 'remove_tag', tag: 'Loop' } },
        { id: 's_on', kind: 'update_lead', change: { kind: 'add_tag', tag: 'Loop' } },
      ],
    });
  });

  beforeEach(async () => {
    await setHours(0, 24);
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await database?.close();
    await admin?.end();
  });

  describe('no answer', () => {
    it('mails on day 0, 2, 5 and 10, then makes a call task', async () => {
      const leadId = await insertLead();
      const start = Date.now();
      expect(await pick(leadId, NO_ANSWER)).toEqual({ status: 'ok' });
      expect(await subjects(leadId)).toHaveLength(1);
      const [first] = await mails(leadId);
      expect(first?.text).toContain('Hi Nadia Khan,');
      expect(first?.text).toMatch(/unsubscribe/i);
      // The lead ordered no plan: its line is left out, not shown empty.
      expect(first?.text).not.toContain('Plan:');

      const sentBy: number[] = [];
      for (const day of [1, 2, 4, 5, 9, 10, 11]) {
        await tick(start + day * DAY + 60_000);
        sentBy.push((await subjects(leadId)).length);
      }
      expect(sentBy).toEqual([1, 2, 2, 3, 3, 4, 4]);
      await tick(start + 12 * DAY + 300_000);
      const tasks = await admin`
        select title from app.lead_tasks where lead_id = ${leadId}
      `;
      expect(tasks.map((task) => task['title'])).toEqual(['Call Nadia: no answer to the emails']);
      expect(await place(leadId)).toEqual([{ key: NO_ANSWER, status: 'finished', reason: null }]);
    });

    it('stops when the customer replies', async () => {
      const leadId = await insertLead();
      await pick(leadId, NO_ANSWER);
      await reply(leadId);
      await tick(Date.now() + 3 * DAY);
      expect(await subjects(leadId)).toHaveLength(1);
      expect(await place(leadId)).toEqual([
        { key: NO_ANSWER, status: 'stopped', reason: 'customer_replied' },
      ]);
    });

    it('stops when staff change the status', async () => {
      const leadId = await insertLead();
      await pick(leadId, NO_ANSWER);
      await update(leadId, { stage: 'lost' });
      await tick(Date.now() + 3 * DAY);
      expect(await subjects(leadId)).toHaveLength(1);
      expect(await place(leadId)).toEqual([
        { key: NO_ANSWER, status: 'stopped', reason: 'status_changed' },
      ]);
    });

    it('stops when the customer unsubscribes, and later campaigns send nothing', async () => {
      const leadId = await insertLead();
      await pick(leadId, NO_ANSWER);
      await new DatabaseEmailStore(database).recordUnsubscribe({
        workspaceId: SITE,
        version: 'ci',
        contactHash: environment.contactHash(`${leadId}@example.test`),
        leadId,
        now: new Date(),
      });
      expect(await place(leadId)).toEqual([
        { key: NO_ANSWER, status: 'stopped', reason: 'unsubscribed' },
      ]);
      await tick(Date.now() + 3 * DAY);
      await pick(leadId, DATES);
      expect(await subjects(leadId)).toHaveLength(1);
      expect((await place(leadId))[0]).toMatchObject({ key: DATES, reason: 'unsubscribed' });
    });

    it('is refused on a lead with another status, and the lead keeps the campaign it has', async () => {
      const leadId = await insertLead('old_due');
      await pick(leadId, SECOND);
      expect(await pick(leadId, NO_ANSWER)).toEqual({
        status: 'refused',
        why: 'conditions_not_met',
      });
      expect(await place(leadId)).toEqual([{ key: SECOND, status: 'active', reason: null }]);
    });
  });

  it('does not put a lead by hand where its status does not fit', async () => {
    const leadId = await insertLead('qualified');
    expect(await pick(leadId, UNTIL_INSTALLED)).toEqual({
      status: 'refused',
      why: 'conditions_not_met',
    });
    expect(await subjects(leadId)).toEqual([]);
    const add = (key: string, stage: string) =>
      campaigns.addMany(scope(), automationKeySchema.parse(key), {
        leadType: 'internet',
        stage: leadStageSchema.parse(stage),
        perDay: 5,
        preview: true,
      });
    for (const key of [UNTIL_INSTALLED, OFFER]) {
      expect(await add(key, 'qualified')).toEqual({ status: 'refused', why: 'conditions_not_met' });
    }
    expect(await add(OFFER, 'old_due')).toMatchObject({ status: 'ok' });
    // A won lead may be put in by hand: it starts at the first email.
    const won = await insertLead('won');
    expect(await pick(won, UNTIL_INSTALLED)).toEqual({ status: 'ok' });
    expect(await subjects(won)).toHaveLength(1);
  });

  describe('until installed', () => {
    const sign = 'Please sign your agreement';

    it('goes by the delivery date, and a new date moves the emails', async () => {
      const leadId = await insertLead('contacted');
      await update(leadId, { stage: 'won' });
      expect(await subjects(leadId)).toEqual([sign]);
      // A reply ("signed") does not stop it.
      await reply(leadId);
      await details(leadId, { custom_delivery_date: siteDay(5).day });
      await tick(siteDay(1).at);
      await details(leadId, { custom_delivery_date: siteDay(8).day });
      await tick(siteDay(4).at + 60_000);
      expect(await subjects(leadId)).toEqual([sign]);
      await tick(siteDay(7).at + 60_000);
      expect(await subjects(leadId)).toEqual([sign, 'Your equipment arrives tomorrow']);
      await tick(siteDay(8).at + 60_000);
      await tick(siteDay(11).at + 60_000);
      expect((await subjects(leadId)).slice(2)).toEqual([
        'Your equipment arrives today. Here is how to set it up',
        'Is your internet set up?',
      ]);
      expect(await place(leadId)).toEqual([
        { key: UNTIL_INSTALLED, status: 'finished', reason: null },
      ]);
    });

    it('goes by the installation date for a technician, and stops at Installed', async () => {
      const leadId = await insertLead('contacted');
      await update(leadId, { stage: 'won' });
      await details(leadId, { custom_installation_date: siteDay(3).day });
      await tick(siteDay(2).at + 60_000);
      await tick(siteDay(3).at + 60_000);
      expect(await subjects(leadId)).toEqual([
        sign,
        'Your installation is tomorrow',
        'Your installation is today',
      ]);
      await update(leadId, { stage: 'installed' });
      await tick(siteDay(6).at + 60_000);
      expect(await subjects(leadId)).toHaveLength(3);
      expect(await place(leadId)).toEqual([
        { key: UNTIL_INSTALLED, status: 'finished', reason: 'goal_reached' },
      ]);
    });

    it('leaves out an email whose day is gone when the date is typed in late', async () => {
      const leadId = await insertLead('contacted');
      await update(leadId, { stage: 'won' });
      await details(leadId, { custom_delivery_date: siteDay(-1).day });
      await tick(siteDay(0, 23).at);
      await tick(siteDay(2).at + 60_000);
      expect(await subjects(leadId)).toEqual([sign, 'Is your internet set up?']);
    });

    it('sends only the first email while no date is filled in', async () => {
      const leadId = await insertLead('contacted');
      await update(leadId, { stage: 'won' });
      await tick(Date.now() + 30 * DAY);
      expect(await subjects(leadId)).toEqual([sign]);
      expect((await place(leadId))[0]).toMatchObject({ status: 'active' });
    });

    it('tells the customer the tracking number when staff add it, beside the campaign', async () => {
      const leadId = await insertLead('contacted');
      await update(leadId, { stage: 'won' });
      await details(leadId, { custom_tracking_number: '1Z-88' });
      expect(await subjects(leadId)).toEqual([sign, 'On its way']);
      expect((await mails(leadId))[1]?.text).toContain('Tracking number: 1Z-88');
      expect((await place(leadId))[0]).toMatchObject({ key: UNTIL_INSTALLED, status: 'active' });
    });
  });

  it('sends the offer once, on the status it is for', async () => {
    const leadId = await insertLead('old_due');
    expect(await pick(leadId, OFFER)).toEqual({ status: 'ok' });
    await tick(Date.now() + 5 * DAY);
    expect(await subjects(leadId)).toEqual(['Unlimited internet for $48/month']);
    expect(await place(leadId)).toEqual([{ key: OFFER, status: 'finished', reason: null }]);
  });

  it('keeps a lead in one campaign: a new pick switches it, and staff can take it out', async () => {
    const leadId = await insertLead();
    await pick(leadId, NO_ANSWER);
    await pick(leadId, SECOND);
    expect(await place(leadId)).toEqual([
      { key: SECOND, status: 'active', reason: null },
      { key: NO_ANSWER, status: 'stopped', reason: 'switched_campaign' },
    ]);
    await pick(leadId, null);
    expect((await place(leadId))[0]).toMatchObject({ reason: 'removed_by_staff' });
    await tick(Date.now() + 5 * DAY);
    expect(await subjects(leadId)).toHaveLength(1);
  });

  it('a step moves the lead to another campaign', async () => {
    const leadId = await insertLead();
    await pick(leadId, SECOND);
    await tick(Date.now() + DAY + 60_000);
    expect(await place(leadId)).toEqual([
      { key: DATES, status: 'finished', reason: null },
      { key: SECOND, status: 'finished', reason: 'switched_campaign' },
    ]);
    // Both go out in one transaction, so their stored order is not fixed.
    expect((await subjects(leadId)).sort()).toEqual(['One', 'Two']);
  });

  it('waits for the sending hours', async () => {
    await setHours(9, 20);
    const night = new DatabaseCampaignStore(
      database,
      environment,
      () => new Date(siteDay(1, 22).at),
    );
    const leadId = await insertLead('old_due');
    await night.pick(scope(), leadId, automationKeySchema.parse(OFFER));
    expect(await subjects(leadId)).toEqual([]);
    await tick(siteDay(2, 8).at);
    expect(await subjects(leadId)).toEqual([]);
    await tick(siteDay(2, 9).at + 60_000);
    expect(await subjects(leadId)).toHaveLength(1);
  });

  it('holds mail over the daily limit until the next day', async () => {
    await setHours(0, 24, 1);
    const leadId = await insertLead();
    await pick(leadId, DATES);
    expect(await subjects(leadId)).toEqual(['One']);
    await tick(siteDay(1, 0).at + 60_000);
    expect(await subjects(leadId)).toEqual(['One', 'Two']);
  });

  it('adds many leads in daily groups, leaving out those it may not mail', async () => {
    await admin`update app.leads set deleted_at = now() where workspace_id = ${SITE}`;
    const start = Date.now();
    const leads: string[] = [];
    for (let index = 0; index < 5; index += 1) leads.push(await insertLead('old_due'));
    await insertLead('old_due', null);
    const busy = await insertLead('old_due');
    await pick(busy, SECOND);
    const add = (preview: boolean) =>
      campaigns.addMany(scope(), automationKeySchema.parse(OFFER), {
        leadType: 'internet',
        stage: 'old_due',
        perDay: 2,
        preview,
      });
    const expected = {
      matched: 7,
      added: 5,
      leftOut: { noEmail: 1, unsubscribed: 0, inCampaign: 1, alreadyIn: 0, sameCustomer: 0 },
      days: 3,
    };
    expect(await add(true)).toEqual({ status: 'ok', value: expected });
    expect(
      (
        await campaigns.leads(
          scope(),
          automationKeySchema.parse(OFFER),
          {},
          { includeLeadNames: true },
        )
      )?.leads.filter((lead) => lead.status === 'scheduled'),
    ).toEqual([]);
    expect(await add(false)).toEqual({ status: 'ok', value: expected });

    const sent = async () =>
      (await Promise.all(leads.map((lead) => subjects(lead)))).filter((list) => list.length > 0)
        .length;
    await tick(start + 60_000);
    expect(await sent()).toBe(2);
    await tick(siteDay(1, 1).at);
    expect(await sent()).toBe(4);
    await tick(siteDay(2, 1).at);
    expect(await sent()).toBe(5);
    // The busy lead finished its own campaign meanwhile, so it is free now.
    expect(await add(true)).toMatchObject({ value: { added: 1, leftOut: { alreadyIn: 5 } } });
    const summary = (await campaigns.list(scope())).campaigns.find((entry) => entry.key === OFFER);
    expect(summary).toMatchObject({ name: 'Offer', emails: 1, enabled: true });
  });

  it('shows staff the campaign of a lead and those it may join', async () => {
    const leadId = await insertLead();
    await pick(leadId, NO_ANSWER);
    const shown = await campaigns.ofLead(scope(), leadId, { includeLeadNames: true });
    expect(shown?.current).toMatchObject({
      campaignKey: NO_ANSWER,
      status: 'active',
      emailsSent: 1,
      leadName: 'Nadia Khan',
    });
    expect(shown?.current?.nextAt).not.toBeNull();
    expect(shown?.choices.map((choice) => choice.name)).toContain('No answer');
    expect(shown?.choices.map((choice) => choice.name)).not.toContain('On its way');
  });

  it('starts the day before a date staff filled in, and follows the date when it moves', async () => {
    const leadId = await insertLead('old_due');
    await details(leadId, { custom_installation_date: siteDay(4).day });
    await details(leadId, { custom_installation_date: siteDay(6).day });
    await tick(siteDay(3).at + 60_000);
    expect(await subjects(leadId)).toEqual([]);
    await tick(siteDay(5).at + 60_000);
    await tick(siteDay(6).at + 60_000);
    expect(await subjects(leadId)).toEqual(['See you tomorrow']);
    // A date that is cleared again starts nothing.
    const cleared = await insertLead('old_due');
    await details(cleared, { custom_installation_date: siteDay(4).day });
    await details(cleared, { custom_installation_date: null });
    await tick(siteDay(4).at);
    expect(await subjects(cleared)).toEqual([]);
  });

  it('starts when the customer replies, and only on the value a detail is watched for', async () => {
    const leadId = await insertLead('old_due');
    await reply(leadId);
    await tick(Date.now() + 60_000);
    expect(await subjects(leadId)).toEqual(['Thanks for your answer']);
    await details(leadId, { custom_tracking_number: 'STANDARD' });
    expect(await subjects(leadId)).toHaveLength(1);
    await details(leadId, { custom_tracking_number: 'EXPRESS' });
    expect((await subjects(leadId)).slice(1)).toEqual(['Express delivery']);
  });

  it('goes on when a detail is filled in, and ends when nobody fills it in', async () => {
    const filled = await insertLead();
    const never = await insertLead();
    await pick(filled, PATIENT);
    await pick(never, PATIENT);
    await details(filled, { custom_delivery_date: siteDay(20).day });
    await tick(Date.now() + 60_000);
    expect(await subjects(filled)).toEqual(['After the wait']);
    await tick(Date.now() + 4 * DAY);
    expect((await place(never))[0]).toMatchObject({ status: 'active' });
    await tick(Date.now() + 5 * DAY + 60_000);
    expect(await subjects(never)).toEqual([]);
    expect((await place(never))[0]?.status).not.toBe('active');

    const waiting = await insertLead();
    await pick(waiting, PATIENT);
    const stats = await new DatabaseFlowStore(database).getStats(
      scope(),
      automationKeySchema.parse(PATIENT),
    );
    expect(stats?.started).toBe(3);
    const byStep = Object.fromEntries((stats?.steps ?? []).map((step) => [step.stepId, step]));
    expect(byStep['s_for']).toMatchObject({ waiting: 1 });
    expect(byStep['s_then']).toMatchObject({ done: 1, waiting: 0, missed: 0 });
  });

  it('sends nothing that was still queued when the customer unsubscribed', async () => {
    const { sendRenderedCustomerEmail } = await import('@gt-sales/jobs');
    const leadId = await insertLead();
    await pick(leadId, NO_ANSWER);
    expect(await subjects(leadId)).toHaveLength(1);
    const eligibility = new DatabaseEmailStore(database);
    await eligibility.recordUnsubscribe({
      workspaceId: SITE,
      leadId,
      version: 'ci',
      now: new Date(),
      contactHash: environment.contactHash(leadId + '@example.test'),
    });
    const [job] = await admin<
      { id: string; payload: unknown; status: string }[]
    >`select id, payload, status from app.outbox_jobs where payload ->> 'leadId' = ${leadId} and job_type='lead_customer_email'`;
    if (!job) throw new Error('the campaign queued no email');
    const { customerEmailJobPayloadSchema } = await import('@gt-sales/contracts');
    const payload = customerEmailJobPayloadSchema.parse(job.payload);
    const send = vi.fn(async () => ({ status: 'delivered' as const, providerId: 'fake' }));

    await sendRenderedCustomerEmail(
      { eligibility, email: { send } },
      {
        id: job.id,
        workspaceId: SITE,
        actorId: RUNNER,
        messageId: job.id,
        jobType: 'lead_customer_email',
        payloadVersion: 1,
        attempts: 1,
        leaseOwnerId: RUNNER,
        payload,
      },
      payload,
    );
    expect(send.mock.calls.length).toBe(0);
  });

  it('does not move a lead once the member who switched it on is gone', async () => {
    const leadId = await insertLead();
    await pick(leadId, SECOND);
    await admin`update app.memberships set status='revoked',revoked_at=now() where workspace_id=${SITE} and user_id=${STAFF}`;
    try {
      await tick(Date.now() + DAY + 60000);
      expect(await subjects(leadId)).toEqual([]);
    } finally {
      await admin`update app.memberships set status='active',revoked_at=null where workspace_id=${SITE} and user_id=${STAFF}`;
    }
  });

  it('by hand, takes only a lead in the status a waiting-time campaign is for', async () => {
    const key = flowKey('8801', 11);
    await addFlow(key, 'Time in won', {
      schemaVersion: 1,
      trigger: {
        kind: 'time_in_stage',
        leadType: 'internet',
        stage: 'won',
        after: { amount: 1, unit: 'days' },
        when: null,
      },
      campaign: RULES,
      steps: [written('s_one', 'Thanks for your order')],
    });
    const leadId = await insertLead('lost');
    const result = await pick(leadId, key);
    expect(result.status).toBe('refused');
  });

  it('leaves out an email in a branch when its date is long gone', async () => {
    const key = flowKey('8801', 12);
    await addFlow(key, 'Branch after date', {
      schemaVersion: 1,
      trigger: pickedIn('qualified'),
      campaign: RULES,
      steps: [
        { id: 's_date', kind: 'wait_until', key: 'custom_delivery_date', days: 0, hour: 9 },
        {
          id: 's_branch',
          kind: 'if_else',
          condition: onlyIn('qualified'),
          then: [written('s_one', 'Delivery today')],
          else: [],
        },
      ],
    });
    const leadId = await insertLead();
    await details(leadId, { custom_delivery_date: siteDay(-3).day });
    await pick(leadId, key);

    expect(await subjects(leadId)).toEqual([]);
  });

  it('the AI card names the emails a changed detail sets off, and Confirm needs them signed', async () => {
    const { DatabaseAiCardStore } = await import('../src/ai/card-store.js');
    const cards = new DatabaseAiCardStore(database, environment);
    const leadId = await insertLead('won');
    const input = {
      ...scope(),
      leadId,
      catalog,
      changes: { customValues: { custom_tracking_number: 'ABC' } },
    };
    const preview = await cards.previewLeadEdit(input);
    if (preview.status !== 'ready') throw new Error(preview.status);
    expect(preview.sideEffects).toEqual([expect.stringContaining('“On its way”')]);
    const unsigned = await cards.confirmLeadEdit({
      ...input,
      creationId: randomUUID(),
      version: preview.version,
    });
    expect(unsigned.status).toBe('conflict');
    expect(await subjects(leadId)).toEqual([]);

    // The same value again changes nothing, so the card promises nothing.
    await details(leadId, { custom_tracking_number: 'ABC' });
    const again = await cards.previewLeadEdit(input);
    expect(again.status === 'ready' ? again.sideEffects : []).toEqual([]);

    const waiting = await insertLead();
    await pick(waiting, PATIENT);
    const date = await cards.previewLeadEdit({
      ...input,
      leadId: waiting,
      changes: { customValues: { custom_delivery_date: siteDay(3).day } },
    });
    if (date.status !== 'ready') throw new Error(date.status);
    expect(date.sideEffects).toEqual([expect.stringContaining('“Waits five days” is waiting')]);
  });

  it('adds groups after closing hours one day apart', async () => {
    await admin`update app.leads set deleted_at = now() where workspace_id = ${SITE}`;
    await setHours(9, 20);
    const night = new DatabaseCampaignStore(
      database,
      environment,
      () => new Date(siteDay(1, 22).at),
    );
    const leads = [await insertLead('old_due'), await insertLead('old_due')];
    await night.addMany(scope(), automationKeySchema.parse(OFFER), {
      leadType: 'internet',
      stage: 'old_due',
      perDay: 1,
      preview: false,
    });
    await tick(siteDay(1, 22).at + 60000);
    await tick(siteDay(2, 9).at + 60000);
    expect((await Promise.all(leads.map(subjects))).flat()).toHaveLength(1);
  });

  it('does not start a group on a newer version for other leads', async () => {
    const { addActiveVersion } = await import('./support/flows.js');
    const key = flowKey('8801', 13);
    const definition = {
      schemaVersion: 1,
      trigger: pickedIn('old_due'),
      campaign: RULES,
      steps: [written('s_one', 'Before')],
    };
    const flow = await addFlow(key, 'Type changed', definition);
    const leadId = await insertLead('old_due');
    await campaigns.addMany(scope(), automationKeySchema.parse(key), {
      leadType: 'internet',
      stage: 'old_due',
      perDay: 10,
      preview: false,
    });
    await addActiveVersion(admin, {
      workspaceId: SITE,
      automationId: flow.id,
      actorId: STAFF,
      activatedBy: STAFF,
      version: 2,
      definition: flowDefinitionSchemaFor('custom').parse({
        ...definition,
        trigger: { kind: 'campaign_picked', leadTypes: ['sim_order'], when: null },
        steps: [written('s_sim', 'Your SIM order')],
      }),
    });
    await tick(Date.now() + 60000);
    expect(await subjects(leadId)).not.toContain('Your SIM order');
  });

  it('does not send a reminder days late when the scheduler was down', async () => {
    const leadId = await insertLead('old_due');
    await details(leadId, { custom_installation_date: siteDay(3).day });
    await tick(siteDay(5).at);
    expect(await subjects(leadId)).toEqual([]);
  });

  it('an email held at the start of a branch follows the date when it moves', async () => {
    const key = flowKey('8801', 14);
    await addFlow(key, 'Held in a branch', {
      schemaVersion: 1,
      trigger: pickedIn('qualified'),
      campaign: RULES,
      steps: [
        { id: 's_date', kind: 'wait_until', key: 'custom_delivery_date', days: 0, hour: 9 },
        {
          id: 's_branch',
          kind: 'if_else',
          condition: onlyIn('qualified'),
          then: [written('s_one', 'Delivery today')],
          else: [],
        },
      ],
    });
    await setHours(20, 24);
    const leadId = await insertLead();
    await details(leadId, { custom_delivery_date: siteDay(2).day });
    await pick(leadId, key);
    await tick(siteDay(2, 9).at + 60_000);
    expect(await subjects(leadId)).toEqual([]);
    await details(leadId, { custom_delivery_date: siteDay(5).day });
    await tick(siteDay(2, 20).at + 60_000);
    expect(await subjects(leadId)).toEqual([]);
    await tick(siteDay(5, 9).at + 60_000);
    await tick(siteDay(5, 20).at + 60_000);
    expect(await subjects(leadId)).toEqual(['Delivery today']);
  });

  it('a date reminder held for sending hours goes out the same day, or not at all', async () => {
    await addFlow(flowKey('8801', 15), 'Reminder campaign', {
      schemaVersion: 1,
      trigger: {
        kind: 'date_near',
        leadTypes: ['internet'],
        key: 'custom_installation_date',
        days: -1,
        hour: 9,
        when: onlyIn('lost'),
      },
      campaign: RULES,
      steps: [written('s_soon', 'Tomorrow is the day')],
    });
    await setHours(20, 24);
    const evening = await insertLead('lost');
    await details(evening, { custom_installation_date: siteDay(3).day });
    await tick(siteDay(2, 9).at + 60_000);
    expect(await subjects(evening)).toEqual([]);
    await tick(siteDay(2, 20).at + 60_000);
    expect(await subjects(evening)).toEqual(['Tomorrow is the day']);

    await setHours(23, 24);
    const night = await insertLead('lost');
    await details(night, { custom_installation_date: siteDay(3).day });
    await tick(siteDay(2, 9).at + 60_000);
    await tick(siteDay(2, 23).at + 60_000);
    expect(await subjects(night)).toEqual([]);
  });

  it('discloses the email triggered by a normalized custom value on the AI card', async () => {
    const { DatabaseAiCardStore } = await import('../src/ai/card-store.js');
    const { sideEffectsDigest } = await import('../src/ai/card-safeguards.js');
    const cards = new DatabaseAiCardStore(database, environment);
    const leadId = await insertLead('old_due');
    const input = {
      ...scope(),
      leadId,
      catalog,
      changes: { customValues: { custom_tracking_number: ' EXPRESS ' } },
    };
    const preview = await cards.previewLeadEdit(input);
    if (preview.status !== 'ready') throw new Error(preview.status);
    const outcome = await cards.confirmLeadEdit({
      ...input,
      changes: preview.changes,
      creationId: randomUUID(),
      version: preview.version,
      ...(preview.sideEffects.length
        ? { sideEffects: sideEffectsDigest(preview.sideEffects) }
        : {}),
    });
    expect(outcome.status).toBe('saved');
    expect(await subjects(leadId)).toEqual(['Express delivery']);
    expect(preview.sideEffects.join(' ')).toContain('Express delivery');
  });

  it('rechecks a date_near trigger when the appointment moves during sending hours delay', async () => {
    await addFlow(flowKey('8801', 16), 'Date changed after timer fired', {
      schemaVersion: 1,
      trigger: {
        kind: 'date_near',
        leadTypes: ['internet'],
        key: 'custom_installation_date',
        days: -1,
        hour: 9,
        when: onlyIn('qualified'),
      },
      campaign: RULES,
      steps: [written('s_soon', 'Your appointment is tomorrow')],
    });
    await setHours(12, 20);
    const leadId = await insertLead();
    await details(leadId, { custom_installation_date: siteDay(3).day });
    await tick(siteDay(2, 9).at + 60_000);
    expect(await subjects(leadId)).toEqual([]);
    expect((await place(leadId))[0]?.status).toBe('active');
    await details(leadId, { custom_installation_date: siteDay(7).day });
    await tick(siteDay(2, 12).at + 60_000);
    const early = await subjects(leadId);
    await tick(siteDay(6, 9).at + 60_000);
    await tick(siteDay(6, 12).at + 60_000);
    expect({ early, atNewDate: (await subjects(leadId)).slice(early.length) }).toEqual({
      early: [],
      atNewDate: ['Your appointment is tomorrow'],
    });
  });

  it('checks the date of a held email even with a task between wait_until and email', async () => {
    const key = flowKey('8801', 17);
    await addFlow(key, 'Delivery and task', {
      schemaVersion: 1,
      trigger: pickedIn('qualified'),
      campaign: RULES,
      steps: [
        { id: 's_date', kind: 'wait_until', key: 'custom_delivery_date', days: 0, hour: 9 },
        {
          id: 's_task',
          kind: 'create_task',
          title: 'Call about delivery',
          dueInDays: 1,
          assignee: { kind: 'none' },
        },
        written('s_one', 'Delivery today'),
      ],
    });
    await setHours(12, 20);
    const leadId = await insertLead();
    await details(leadId, { custom_delivery_date: siteDay(2).day });
    await pick(leadId, key);
    await tick(siteDay(2, 9).at + 60_000);
    expect(await subjects(leadId)).toEqual([]);
    await details(leadId, { custom_delivery_date: siteDay(5).day });
    await tick(siteDay(2, 12).at + 60_000);
    expect(await subjects(leadId)).toEqual([]);
    await tick(siteDay(5, 12).at + 60_000);
    expect(await subjects(leadId)).toEqual(['Delivery today']);
    expect(await admin`select id from app.lead_tasks where lead_id=${leadId}`).toHaveLength(1);
  });

  /** Hands every queued mail of the lead to the sender; the subjects that really left. */
  const deliver = async (leadId: string) => {
    const { sendRenderedCustomerEmail } = await import('@gt-sales/jobs');
    const { customerEmailJobPayloadSchema } = await import('@gt-sales/contracts');
    const jobs = await admin<{ id: string; payload: unknown }[]>`
      select id, payload from app.outbox_jobs
      where payload ->> 'leadId' = ${leadId} and job_type = 'lead_customer_email'
        and status = 'pending'
      order by created_at, id
    `;
    const sent: string[] = [];
    for (const job of jobs) {
      const payload = customerEmailJobPayloadSchema.parse(job.payload);
      await sendRenderedCustomerEmail(
        {
          eligibility: new DatabaseEmailStore(database),
          email: {
            send: async (mail) => {
              sent.push(mail.rendered?.subject ?? '');
              return { status: 'delivered', providerId: 'fake' };
            },
          },
        },
        {
          id: job.id,
          workspaceId: SITE,
          actorId: RUNNER,
          messageId: job.id,
          jobType: 'lead_customer_email',
          payloadVersion: 1,
          attempts: 1,
          leaseOwnerId: RUNNER,
          payload,
        },
        payload,
      );
    }
    return sent;
  };

  it('does not deliver a queued email once the customer replied', async () => {
    const leadId = await insertLead();
    await pick(leadId, NO_ANSWER);
    expect(await subjects(leadId)).toHaveLength(1);
    await reply(leadId);
    expect((await place(leadId))[0]?.reason).toBe('customer_replied');
    expect(await deliver(leadId)).toEqual([]);
  });

  it('the last email of a campaign is withdrawn too, but not by the campaign ending itself', async () => {
    const offer = 'Unlimited internet for $48/month';
    const quiet = await insertLead('old_due');
    await pick(quiet, OFFER);
    expect((await place(quiet))[0]?.status).toBe('finished');
    expect(await deliver(quiet)).toEqual([offer]);

    const replied = await insertLead('old_due');
    await pick(replied, OFFER);
    await reply(replied);
    expect(await deliver(replied)).toEqual([]);

    const moved = await insertLead('old_due');
    await pick(moved, OFFER);
    await update(moved, { stage: 'qualified' });
    expect(await deliver(moved)).toEqual([]);
  });

  it('delivers the email queued before the campaign itself moved the lead to its goal', async () => {
    const key = flowKey('8801', 19);
    await addFlow(key, 'Mail, then move', {
      schemaVersion: 1,
      trigger: pickedIn('old_due'),
      campaign: { ...RULES, goalStages: ['qualified'] },
      steps: [
        written('s_one', 'We reopened your order'),
        { id: 's_up', kind: 'update_lead', change: { kind: 'stage', stage: 'qualified' } },
      ],
    });
    const leadId = await insertLead('old_due');
    await pick(leadId, key);
    expect((await place(leadId))[0]?.reason).toBe('goal_reached');
    expect(await deliver(leadId)).toEqual(['We reopened your order']);
  });

  it('a held date reminder goes out once for the new date, and not at all when the date is cleared', async () => {
    await setHours(12, 20);
    await addFlow(flowKey('8801', 20), 'Reminder, again allowed', {
      schemaVersion: 1,
      trigger: {
        kind: 'date_near',
        leadTypes: ['internet'],
        key: 'custom_installation_date',
        days: -1,
        hour: 9,
        when: onlyIn('won'),
      },
      campaign: { ...RULES, allowAgain: true },
      steps: [written('s_soon', 'Tomorrow, once')],
    });
    const leadId = await insertLead('won');
    const cleared = await insertLead('won');
    for (const id of [leadId, cleared]) {
      await details(id, { custom_installation_date: siteDay(3).day });
    }
    await tick(siteDay(2, 9).at + 60_000);
    await details(leadId, { custom_installation_date: siteDay(7).day });
    await details(cleared, { custom_installation_date: null });
    for (const [day, hour] of [
      [2, 12],
      [6, 9],
      [6, 12],
      [6, 13],
      [7, 12],
    ] as const) {
      await tick(siteDay(day, hour).at + 60_000);
    }
    expect(await subjects(leadId)).toEqual(['Tomorrow, once']);
    expect(await subjects(cleared)).toEqual([]);
  });

  it('still sends the second email for a date when only the daily limit held it back', async () => {
    const key = flowKey('8801', 21);
    await addFlow(key, 'Two for one date', {
      schemaVersion: 1,
      trigger: pickedIn('qualified'),
      campaign: RULES,
      steps: [
        { id: 's_date', kind: 'wait_until', key: 'custom_delivery_date', days: 0, hour: 9 },
        written('s_one', 'Delivery today'),
        written('s_two', 'Setup guide'),
      ],
    });
    await setHours(9, 20, 1);
    const leadId = await insertLead();
    await details(leadId, { custom_delivery_date: siteDay(0).day });
    // Picked before the date's hour, whatever the time is when the test runs.
    const early = new DatabaseCampaignStore(
      database,
      environment,
      () => new Date(siteDay(0, 8).at),
    );
    await early.pick(scope(), leadId, automationKeySchema.parse(key));
    await tick(siteDay(0, 10).at);
    expect(await subjects(leadId)).toEqual(['Delivery today']);
    await tick(siteDay(1, 9).at + 60_000);
    expect(await subjects(leadId)).toEqual(['Delivery today', 'Setup guide']);
  });

  it('sends one daily group a day after the scheduler was down for days', async () => {
    await admin`update app.leads set deleted_at = now() where workspace_id = ${SITE}`;
    await setHours(9, 20);
    const morning = new DatabaseCampaignStore(
      database,
      environment,
      () => new Date(siteDay(1, 10).at),
    );
    const leads = await Promise.all([1, 2, 3].map(() => insertLead('old_due')));
    await morning.addMany(scope(), automationKeySchema.parse(OFFER), {
      leadType: 'internet',
      stage: 'old_due',
      perDay: 1,
      preview: false,
    });
    const sentBy = async (day: number) => {
      await tick(siteDay(day, 11).at);
      return (await Promise.all(leads.map(subjects))).flat().length;
    };
    expect([await sentBy(4), await sentBy(4), await sentBy(5), await sentBy(6)]).toEqual([
      1, 1, 2, 3,
    ]);
  });

  it('keeps groups separate if the next scheduler tick falls just after closing', async () => {
    await admin`update app.leads set deleted_at=now() where workspace_id=${SITE}`;
    await setHours(9, 20);
    const late = new DatabaseCampaignStore(
      database,
      environment,
      () => new Date(siteDay(1, 20).at - 60_000),
    );
    const leads = [await insertLead('old_due'), await insertLead('old_due')];
    const added = await late.addMany(scope(), automationKeySchema.parse(OFFER), {
      leadType: 'internet',
      stage: 'old_due',
      perDay: 1,
      preview: false,
    });
    expect(added).toMatchObject({ status: 'ok', value: { added: 2, days: 2 } });
    await tick(siteDay(1, 20).at + 60_000);
    await tick(siteDay(2, 9).at + 60_000);
    expect((await Promise.all(leads.map(subjects))).flat()).toHaveLength(1);
  });

  it('warns that switching on a flow that moves a lead to a campaign can send email', async () => {
    const { automationOnEffects } = await import('../src/ai/card-store.js');
    const key = flowKey('8801', 18);
    const definition = flowDefinitionSchemaFor('custom').parse({
      schemaVersion: 1,
      trigger: pickedIn('old_due'),
      campaign: RULES,
      steps: [{ id: 's_move', kind: 'move_campaign', flowKey: OFFER }],
    });
    const effects = automationOnEffects({
      name: 'Offer handoff',
      definition,
      publishes: true,
      alreadyOn: false,
    });
    await addFlow(key, 'Offer handoff', definition);
    const leadId = await insertLead('old_due');
    await pick(leadId, key);
    expect(await subjects(leadId)).toEqual(['Unlimited internet for $48/month']);
    expect(effects).not.toContain('It sends the customer no email.');
    expect(effects.join(' ')).toContain(
      'another email sequence, which may then email the customer',
    );
  });

  describe('tags', () => {
    const tagsOf = async (leadId: string) =>
      (await admin<{ tags: string[] }[]>`select tags from app.leads where id = ${leadId}`)[0]?.tags;

    it('keeps each tag once, in its first spelling, and writes one line of history', async () => {
      const leadId = await insertLead();
      await update(leadId, { addTags: ['VIP', 'Moving'] });
      await update(leadId, { addTags: ['vip'], removeTags: ['MOVING'] });
      await update(leadId, { addTags: ['Vip'] });
      expect(await tagsOf(leadId)).toEqual(['VIP']);
      const history = await admin<{ data: unknown }[]>`
        select data from app.lead_activities
        where lead_id = ${leadId} and data ->> 'event' = 'tags_changed' order by created_at
      `;
      expect(history.map((row) => row.data)).toEqual([
        { event: 'tags_changed', tagsAdded: ['VIP', 'Moving'] },
        { event: 'tags_changed', tagsRemoved: ['Moving'] },
      ]);
    });

    it('refuses more tags than a lead may have', async () => {
      const leadId = await insertLead();
      await update(leadId, { addTags: Array.from({ length: 20 }, (_, n) => `Tag ${n}`) });
      const outcome = await work.updateLead({ ...scope(), leadId, catalog, addTags: ['Extra'] });
      expect(outcome).toMatchObject({ status: 'invalid_field', field: 'tags' });
      expect(await tagsOf(leadId)).toHaveLength(20);
    });

    it('runs every automation set for the tag, beside a campaign that already runs', async () => {
      const leadId = await insertLead();
      await pick(leadId, NO_ANSWER);
      await update(leadId, { addTags: ['Call back'] });
      const open = (await place(leadId)).filter((row) => row.status === 'active');
      expect(open.map((row) => row.key).sort()).toEqual([NO_ANSWER, TAG_SERIES, TAG_OFFER].sort());
      expect(await subjects(leadId)).toEqual(
        expect.arrayContaining(['First from the tag', 'Offer from the tag']),
      );
      const shown = await campaigns.ofLead(scope(), leadId, { includeLeadNames: true });
      expect(shown?.running).toHaveLength(3);
      // Taken out of one, the others go on; "Stop these emails" ends them all.
      await campaigns.pick(scope(), leadId, null, automationKeySchema.parse(TAG_OFFER));
      const left = (await place(leadId)).filter((row) => row.status === 'active');
      expect(left.map((row) => row.key).sort()).toEqual([NO_ANSWER, TAG_SERIES].sort());
      await pick(leadId, null);
      expect((await place(leadId)).filter((row) => row.status === 'active')).toEqual([]);
    });

    it('stops what the tag started when it comes off, and starts again when it is back', async () => {
      const leadId = await insertLead();
      await update(leadId, { addTags: ['Call back'] });
      await update(leadId, { removeTags: ['call back'] });
      expect(await place(leadId)).toEqual(
        expect.arrayContaining([
          { key: TAG_SERIES, status: 'stopped', reason: 'removed_by_staff' },
          { key: TAG_OFFER, status: 'stopped', reason: 'removed_by_staff' },
        ]),
      );
      await tick(Date.now() + 5 * DAY);
      expect(await subjects(leadId)).not.toContain('Second from the tag');
      await update(leadId, { addTags: ['Call back'] });
      expect((await place(leadId)).filter((row) => row.status === 'active')).toHaveLength(2);
    });

    it('a tag that is already there, or an unfinished form, starts nothing', async () => {
      const leadId = await insertLead();
      await update(leadId, { addTags: ['Call back'] });
      await update(leadId, { addTags: ['CALL BACK'] });
      expect(await place(leadId)).toHaveLength(2);
      const unfinished = await insertLead();
      await admin`update app.leads set status = 'incomplete', stage = 'incomplete' where id = ${unfinished}`;
      await update(unfinished, { addTags: ['Call back'] });
      expect(await tagsOf(unfinished)).toEqual(['Call back']);
      expect(await place(unfinished)).toEqual([]);
    });

    it('does not run in circles when a flow adds its own tag', async () => {
      const leadId = await insertLead();
      await update(leadId, { addTags: ['Loop'] });
      await tick(Date.now() + 60_000);
      const [runs] = await admin<{ count: number }[]>`
        select count(*)::int as count from app.automation_runs where lead_id = ${leadId}
      `;
      expect(runs?.count).toBeGreaterThan(0);
      expect(runs?.count).toBeLessThanOrEqual(4);
    });

    it('lists the tags in use with what each one starts', async () => {
      const leadId = await insertLead();
      await update(leadId, { addTags: ['Listed'] });
      const tags = await campaigns.tags(scope());
      expect(tags.find((entry) => entry.tag === 'Listed')).toEqual({
        tag: 'Listed',
        leads: 1,
        automations: [],
      });
      const callBack = tags.filter((entry) => entry.tag.toLowerCase() === 'call back');
      expect(callBack).toHaveLength(1);
      expect([...(callBack[0]?.automations ?? [])].sort()).toEqual(['Tag offer', 'Tag series']);
      expect(tags.some((entry) => entry.tag === 'Loop')).toBe(true);
    });

    it('keeps a made tag on the list with no lead, once whatever its capitals', async () => {
      expect(await campaigns.createTag(scope(), 'Kept tag')).toEqual({
        status: 'created',
        tag: 'Kept tag',
      });
      expect(await campaigns.createTag(scope(), 'KEPT TAG')).toEqual({ status: 'exists' });
      // One that only an automation names is there already.
      expect(await campaigns.createTag(scope(), 'loop')).toEqual({ status: 'exists' });
      // A tag first put on a lead stays after it comes off.
      const leadId = await insertLead();
      await update(leadId, { addTags: ['Came and went'] });
      await update(leadId, { removeTags: ['Came and went'] });
      const tags = await campaigns.tags(scope());
      expect(tags.filter((entry) => /^(kept tag|came and went)$/i.test(entry.tag))).toEqual([
        { tag: 'Came and went', leads: 0, automations: [] },
        { tag: 'Kept tag', leads: 0, automations: [] },
      ]);
    });

    it('lets an agent put on only the tags the site has', async () => {
      await campaigns.createTag(scope(), 'For agents');
      await admin`
        insert into app.roles (workspace_id, name) values (${SITE}, 'leads') on conflict do nothing
      `;
      await admin`
        update app.membership_roles set role_id =
          (select id from app.roles where workspace_id = ${SITE} and name = 'leads')
        where workspace_id = ${SITE} and membership_id =
          (select id from app.memberships where workspace_id = ${SITE} and user_id = ${STAFF})
      `;
      try {
        const leadId = await insertLead();
        const refused = await work.updateLead({
          ...scope(),
          leadId,
          catalog,
          addTags: ['For agents', 'Made up'],
        });
        expect(refused).toEqual({ status: 'tag_not_allowed' });
        expect(await tagsOf(leadId)).toEqual([]);
        await update(leadId, { addTags: ['FOR AGENTS'] });
        expect(await tagsOf(leadId)).toHaveLength(1);
        // One an automation names counts as there.
        await update(leadId, { addTags: ['Loop'] });
        expect(await tagsOf(leadId)).toHaveLength(2);
      } finally {
        await admin`
          update app.membership_roles set role_id =
            (select id from app.roles where workspace_id = ${SITE} and name = 'owner')
          where workspace_id = ${SITE} and membership_id =
            (select id from app.memberships where workspace_id = ${SITE} and user_id = ${STAFF})
        `;
      }
    });

    it('deletes a tag from the list and every lead, with a line of history', async () => {
      const [one, two] = [await insertLead(), await insertLead()];
      await update(one, { addTags: ['Stays', 'Goes'] });
      await update(two, { addTags: ['goes'] });
      const [before] = await admin<{ at: Date }[]>`
        select updated_at as at from app.leads where id = ${one}
      `;
      expect(await campaigns.deleteTag(scope(), 'GOES')).toEqual({ status: 'deleted', leads: 2 });
      expect(await tagsOf(one)).toEqual(['Stays']);
      expect(await tagsOf(two)).toEqual([]);
      const [after] = await admin<{ at: Date }[]>`
        select updated_at as at from app.leads where id = ${one}
      `;
      expect(after?.at).toEqual(before?.at);
      const [history] = await admin<{ data: unknown }[]>`
        select data from app.lead_activities
        where lead_id = ${two} and data -> 'tagsRemoved' is not null
      `;
      expect(history?.data).toEqual({ event: 'tags_changed', tagsRemoved: ['GOES'] });
      const tags = await campaigns.tags(scope());
      expect(tags.some((entry) => entry.tag.toLowerCase() === 'goes')).toBe(false);
    });

    it('will not delete a tag an automation names, on or off', async () => {
      const refused = await campaigns.deleteTag(scope(), 'CALL BACK');
      expect(refused).toEqual({ status: 'in_use', automations: ['Tag series', 'Tag offer'] });
      const leadId = await insertLead();
      await update(leadId, { addTags: ['Call back'] });
      await admin`update app.automations set enabled = false where workspace_id = ${SITE} and key = ${TAG_CHAIN}`;
      try {
        expect(await campaigns.deleteTag(scope(), 'Loop')).toEqual({
          status: 'in_use',
          automations: ['Tag chain'],
        });
        const listed = (await campaigns.tags(scope())).find((entry) => entry.tag === 'Loop');
        expect(listed?.usedBy).toEqual(['Tag chain']);
      } finally {
        await admin`update app.automations set enabled = true where workspace_id = ${SITE} and key = ${TAG_CHAIN}`;
      }
    });

    it('finds leads by any of the tags, whatever their capitals', async () => {
      const [one, two, other] = [await insertLead(), await insertLead(), await insertLead()];
      await update(one, { addTags: ['Findable'] });
      await update(two, { addTags: ['Also findable'] });
      await update(other, { addTags: ['Not this'] });
      const found = await new DatabaseLeadStore(database).listLeads({
        workspaceId: SITE,
        actorId: STAFF,
        leadType: 'internet',
        where: [{ key: 'tag', op: 'in', value: ['FINDABLE', 'also findable'] }],
        catalog,
      });
      expect(found.leads.map((lead) => lead.id).sort()).toEqual([one, two].sort());
      expect(found.leads.find((lead) => lead.id === one)?.tags).toEqual(['Findable']);
    });

    it('the AI card shows the tags and names what they start and stop', async () => {
      const { DatabaseAiCardStore } = await import('../src/ai/card-store.js');
      const { sideEffectsDigest } = await import('../src/ai/card-safeguards.js');
      const cards = new DatabaseAiCardStore(database, environment);
      const leadId = await insertLead();
      await update(leadId, { addTags: ['VIP'] });
      const input = { ...scope(), leadId, catalog, changes: { addTags: ['Call back'] } };
      const preview = await cards.previewLeadEdit(input);
      if (preview.status !== 'ready') throw new Error(preview.status);
      expect(preview.context.rows).toEqual([
        { key: 'tags', label: 'Tags', before: 'VIP', after: 'VIP, Call back' },
      ]);
      expect(preview.sideEffects).toHaveLength(2);
      expect(preview.sideEffects.join(' ')).toMatch(/“Tag series”/);
      expect(preview.sideEffects.join(' ')).toMatch(/“Tag offer”/);
      const done = await cards.confirmLeadEdit({
        ...input,
        creationId: randomUUID(),
        version: preview.version,
        sideEffects: sideEffectsDigest(preview.sideEffects),
      });
      expect(done.status).toBe('saved');
      expect(await tagsOf(leadId)).toEqual(['VIP', 'Call back']);

      const off = await cards.previewLeadEdit({ ...input, changes: { removeTags: ['Call back'] } });
      if (off.status !== 'ready') throw new Error(off.status);
      expect(off.sideEffects.join(' ')).toMatch(/Stops “Tag (series|offer)”/);
      expect(off.sideEffects).toHaveLength(2);
    });

    describe('a status change filtered by tags', () => {
      const FILTERED = flowKey('8801', 40);
      const TAG_THEN_STAGE = flowKey('8801', 41);
      const TAG_PAIR = flowKey('8801', 42);
      const CHAIN = [flowKey('8801', 43), flowKey('8801', 44), flowKey('8801', 45)] as const;
      beforeAll(async () => {
        await addFlow(FILTERED, 'Qualified hot leads', {
          schemaVersion: 1,
          trigger: {
            kind: 'stage_entered',
            leadType: 'internet',
            fromStage: 'any',
            stage: 'qualified',
            when: {
              match: 'all',
              items: [
                { kind: 'tag', op: 'has', tags: ['Hot', 'Warm'] },
                { kind: 'tag', op: 'has_not', tags: ['Do not email'] },
              ],
            },
          },
          campaign: RULES,
          steps: [
            written('s_one', 'Hot first'),
            { id: 's_wait', kind: 'wait', for: { amount: 2, unit: 'days' } },
            written('s_two', 'Hot second'),
          ],
        });
        await addFlow(TAG_THEN_STAGE, 'Tagged and qualified', {
          schemaVersion: 1,
          trigger: {
            kind: 'tag_added',
            leadTypes: ['internet'],
            tag: 'Later',
            when: { match: 'all', items: [{ kind: 'stage', op: 'in', stages: ['qualified'] }] },
          },
          campaign: RULES,
          steps: [written('s_one', 'Later first')],
        });
        await addFlow(TAG_PAIR, 'Both tags', {
          schemaVersion: 1,
          trigger: {
            kind: 'tag_added',
            leadTypes: ['internet'],
            tag: 'Pair',
            when: { match: 'all', items: [{ kind: 'tag', op: 'has', tags: ['Second half'] }] },
          },
          campaign: RULES,
          steps: [written('s_one', 'Both first')],
        });
        const tagged = (tag: string, when: unknown, step: unknown) => ({
          schemaVersion: 1,
          trigger: { kind: 'tag_added', leadTypes: ['internet'], tag, when },
          steps: [step],
        });
        const adds = (tag: string) => ({
          id: 's_tag',
          kind: 'update_lead',
          change: { kind: 'add_tag', tag },
        });
        await addFlow(CHAIN[0], 'Chain one', tagged('Chain go', null, adds('Chain P')));
        await addFlow(CHAIN[1], 'Chain two', tagged('Chain P', null, adds('Chain S')));
        await addFlow(
          CHAIN[2],
          'Chain three',
          tagged(
            'Chain P',
            { match: 'all', items: [{ kind: 'tag', op: 'has', tags: ['Chain S'] }] },
            written('s_one', 'Chain end'),
          ),
        );
      });
      afterAll(async () => {
        await admin`update app.automations set enabled = false
          where workspace_id = ${SITE}
          and key in ${admin([FILTERED, TAG_THEN_STAGE, TAG_PAIR, ...CHAIN])}`;
      });
      const of = async (leadId: string, key: string) =>
        (await place(leadId)).filter((row) => row.key === key);

      it('starts when the tag comes to a lead already in the status, once', async () => {
        const leadId = await insertLead('qualified');
        await update(leadId, { addTags: ['hot'] });
        expect(await of(leadId, FILTERED)).toEqual([
          { key: FILTERED, status: 'active', reason: null },
        ]);
        // A second tag of the filter changes nothing: the lead passed it already.
        await update(leadId, { addTags: ['Warm'] });
        expect(await of(leadId, FILTERED)).toHaveLength(1);
        expect((await subjects(leadId)).filter((subject) => subject === 'Hot first')).toHaveLength(
          1,
        );
      });

      it('starts when the status comes to a lead that has the tag', async () => {
        const leadId = await insertLead('new');
        await update(leadId, { addTags: ['Warm'] });
        expect(await of(leadId, FILTERED)).toEqual([]);
        await update(leadId, { stage: 'contacted' });
        await update(leadId, { stage: 'qualified' });
        expect(await of(leadId, FILTERED)).toHaveLength(1);
      });

      it('leaves out a lead with an excluded tag, and stops one that gets it', async () => {
        const out = await insertLead('new');
        await update(out, { addTags: ['Hot', 'Do not email'] });
        await update(out, { stage: 'contacted' });
        await update(out, { stage: 'qualified' });
        expect(await of(out, FILTERED)).toEqual([]);

        const leadId = await insertLead('qualified');
        await update(leadId, { addTags: ['Hot'] });
        await update(leadId, { addTags: ['do not email'] });
        expect(await of(leadId, FILTERED)).toEqual([
          { key: FILTERED, status: 'stopped', reason: 'removed_by_staff' },
        ]);
        await tick(Date.now() + 5 * DAY);
        expect(await subjects(leadId)).not.toContain('Hot second');
      });

      it('goes on while one of the asked tags is left, and stops without any', async () => {
        const leadId = await insertLead('qualified');
        await update(leadId, { addTags: ['Hot'] });
        await update(leadId, { addTags: ['Warm'] });
        await update(leadId, { removeTags: ['Hot'] });
        expect((await of(leadId, FILTERED))[0]?.status).toBe('active');
        await update(leadId, { removeTags: ['Warm'] });
        expect((await of(leadId, FILTERED))[0]?.status).toBe('stopped');
      });

      it('a tag start with a tag filter starts when the second tag comes', async () => {
        const leadId = await insertLead('qualified');
        await update(leadId, { addTags: ['Pair'] });
        expect(await of(leadId, TAG_PAIR)).toEqual([]);
        await update(leadId, { addTags: ['Second half'] });
        expect(await of(leadId, TAG_PAIR)).toHaveLength(1);
      });

      it('starts once when a chain and the change itself both complete its filter', async () => {
        const leadId = await insertLead('qualified');
        await update(leadId, { addTags: ['Chain go'] });
        await tick(Date.now() + 60_000);
        expect(await subjects(leadId)).toEqual(['Chain end']);
      });

      it('a tag start with a status filter also waits for the status', async () => {
        const leadId = await insertLead('new');
        await update(leadId, { addTags: ['Later'] });
        expect(await of(leadId, TAG_THEN_STAGE)).toEqual([]);
        await update(leadId, { stage: 'contacted' });
        await update(leadId, { stage: 'qualified' });
        expect(await of(leadId, TAG_THEN_STAGE)).toHaveLength(1);
        expect(await subjects(leadId)).toContain('Later first');
      });
    });
  });
});

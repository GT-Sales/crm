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

    await addFlow(
      NO_ANSWER,
      'No answer',
      noAnswerCampaign({ leadTypes: ['internet'], stage: 'qualified' }),
    );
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
      leftOut: { noEmail: 1, unsubscribed: 0, inCampaign: 1, alreadyIn: 0 },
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
});

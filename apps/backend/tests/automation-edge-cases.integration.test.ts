import { randomUUID } from 'node:crypto';

import postgres from 'postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  automationKeySchema,
  buildPropertyCatalog,
  flowDefinitionSchemaFor,
  flowDraftSchema,
  leadStageSchema,
  runDidNothing,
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
import { runAutomationTick, type AutomationTickDependencies } from '../src/automations/tick.js';
import { DatabaseInboundReplyStore } from '../src/email/inbound.js';
import { customerEmailEnvironmentFromEnv } from '../src/email/senders.js';
import { DatabaseEmailStore } from '../src/email/store.js';
import { DatabaseLeadWorkStore } from '../src/leads/work-store.js';
import { loadPropertyRows } from '../src/properties/catalog.js';
import { disposableTestDatabaseUrl, flowKey, insertActiveFlow } from './support/flows.js';

const migrationUrl = disposableTestDatabaseUrl();
const databaseTest = migrationUrl ? describe : describe.skip;

const SITE = '18000000-0000-4000-8000-000000008802';
const STAFF = '28000000-0000-4000-8000-000000008802';
const RUNNER = '28000000-0000-4000-8000-000000008803';
const ZONE = 'America/Vancouver';
const DAY = 86_400_000;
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

/**
 * What happens to a flow, and to the customers on their way through it, when
 * something changes underneath: the steps, the switch, the lead, a teammate,
 * the clock, the scheduler, the mail provider. `it.fails` marks what does not
 * hold yet; each is a known gap with the wanted behaviour written down, and
 * the test turns red (so it is noticed) the day the gap is closed.
 */
databaseTest('automation edge cases', () => {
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

  const stubMailEnv = () => {
    vi.stubEnv('BACKEND_PUBLIC_URL', 'https://api.campaign.example');
    vi.stubEnv('EMAIL_CONTACT_HASH_SECRET', ENV['EMAIL_CONTACT_HASH_SECRET']);
  };

  beforeAll(async () => {
    // The unsubscribe link of every campaign mail.
    stubMailEnv();
    if (!migrationUrl) throw new Error('TEST_MIGRATION_DATABASE_URL is required');
    await applyMigrations({ connectionString: migrationUrl, ssl: false });
    admin = postgres(migrationUrl, { max: 2, prepare: false, ssl: false, onnotice: () => {} });
    await admin.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(745284914)`;
      await tx.unsafe(`ALTER ROLE app_runtime PASSWORD '${TEST_RUNTIME_PASSWORD}'`);
    });
    await admin`delete from app.outbox_jobs where workspace_id = ${SITE}`;
    await admin`delete from app.workspaces where id = ${SITE}`;
    await admin`insert into app.workspaces (id, slug, name) values (${SITE}, 'automation-edges-8802', 'Edge Site')`;
    await admin`
      insert into app.memberships
        (workspace_id, user_id, membership_type, status, notification_email)
      values (${SITE}, ${STAFF}, 'staff', 'active', 'owner@staff.example')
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
  });

  beforeEach(async () => {
    await setHours(0, 24);
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await database?.close();
    await admin?.end();
  });

  let counter = 0;
  /** A flow of its own for one test, so tests never meet in one. */
  const flow = async (name: string, definition: unknown): Promise<string> => {
    counter += 1;
    const key = flowKey('8802', counter);
    await addFlow(key, name, definition);
    return key;
  };
  const wait = (id: string, days: number) => ({
    id,
    kind: 'wait',
    for: { amount: days, unit: 'days' },
  });
  const series = (extra: Record<string, unknown> = {}, steps?: unknown[]) => ({
    schemaVersion: 1,
    trigger: pickedIn('qualified'),
    campaign: RULES,
    steps: steps ?? [
      written('s_one', 'First'),
      wait('s_w1', 2),
      written('s_two', 'Second'),
      wait('s_w2', 3),
      written('s_three', 'Third'),
    ],
    ...extra,
  });
  const flows = () => new DatabaseFlowStore(database);
  const parse = (key: string) => automationKeySchema.parse(key);
  /** What the flow page does: save the draft, make it live. */
  const publish = async (key: string, definition: unknown) => {
    const now = await flows().get(scope(), parse(key));
    const saved = await flows().saveDraft(scope(), parse(key), {
      expectedRevision: now!.revision,
      definition: flowDraftSchema.parse(definition),
    });
    if (saved.status !== 'ok') return saved;
    return flows().activate(scope(), parse(key), {
      expectedRevision: saved.value.flow.revision,
      mayChangeLeads: true,
    });
  };
  const turn = (key: string, on: boolean) => flows().setEnabled(scope(), parse(key), on);
  /** How many of the lead's queued mails would really leave now, through the job's own checks. */
  const sends = async (leadId: string): Promise<number> => {
    const { sendRenderedCustomerEmail } = await import('@gt-sales/jobs');
    const { customerEmailJobPayloadSchema } = await import('@gt-sales/contracts');
    const jobs = await admin<{ id: string; payload: unknown }[]>`
      select id, payload from app.outbox_jobs where payload ->> 'leadId' = ${leadId} and job_type='lead_customer_email' and status='pending' order by created_at`;
    const send = vi.fn(async () => ({ status: 'delivered' as const, providerId: 'fake' }));
    for (const job of jobs) {
      const payload = customerEmailJobPayloadSchema.parse(job.payload);
      await sendRenderedCustomerEmail(
        { eligibility: new DatabaseEmailStore(database), email: { send } },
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
    return send.mock.calls.length;
  };

  describe('changes in the middle of a campaign', () => {
    it('leads on the way finish on the version they started; new leads get the new one', async () => {
      const key = await flow('A1', series());
      const old = await insertLead();
      await pick(old, key);
      expect(
        (
          await publish(
            key,
            series({}, [
              written('s_one', 'New first'),
              wait('s_w1', 2),
              written('s_two', 'New second'),
            ]),
          )
        ).status,
      ).toBe('ok');
      const fresh = await insertLead();
      await pick(fresh, key);
      await tick(Date.now() + 2 * DAY + 60_000);
      await tick(Date.now() + 6 * DAY);
      expect(await subjects(old)).toEqual(['First', 'Second', 'Third']);
      expect(await subjects(fresh)).toEqual(['New first', 'New second']);
    });
    it('a deleted and reordered step does not strand leads on the way', async () => {
      const key = await flow('A2', series());
      const old = await insertLead();
      await pick(old, key);
      expect((await publish(key, series({}, [written('s_three', 'Third')]))).status).toBe('ok');
      await tick(Date.now() + 2 * DAY + 60_000);
      await tick(Date.now() + 6 * DAY);
      expect(await subjects(old)).toEqual(['First', 'Second', 'Third']);
      expect((await place(old))[0]).toMatchObject({ status: 'finished' });
    });
    it('a draft that is saved but not live changes nothing', async () => {
      const key = await flow('A3', series());
      const lead = await insertLead();
      await pick(lead, key);
      const now = await flows().get(scope(), parse(key));
      await flows().saveDraft(scope(), parse(key), {
        expectedRevision: now!.revision,
        definition: { schemaVersion: 1, trigger: null, steps: [] },
      });
      await tick(Date.now() + 2 * DAY + 60_000);
      expect(await subjects(lead)).toEqual(['First', 'Second']);
    });
    it.fails('switching off and on again: leads on the way can carry on', async () => {
      const key = await flow('A4', series());
      const lead = await insertLead();
      await pick(lead, key);
      await turn(key, false);
      await turn(key, true);
      await tick(Date.now() + 2 * DAY + 60_000);
      expect(await place(lead)).toEqual([{ key, status: 'active', reason: null }]);
      expect(await subjects(lead)).toEqual(['First', 'Second']);
    });
    it('switched off sends nothing, also what was still queued', async () => {
      const key = await flow('A6', series({}, [written('s_one', 'Only')]));
      const lead = await insertLead();
      await pick(lead, key);
      await turn(key, false);
      expect(await sends(lead)).toBe(0);
    });
    it('a teammate named in the last step leaves: the emails before it still go out', async () => {
      const mate = randomUUID();
      await admin`insert into app.memberships (workspace_id, user_id, membership_type, status) values (${SITE}, ${mate}, 'staff', 'active')`;
      const key = await flow(
        'A7',
        series({}, [
          written('s_one', 'First'),
          wait('s_w1', 2),
          written('s_two', 'Second'),
          wait('s_w2', 2),
          {
            id: 's_call',
            kind: 'create_task',
            title: 'Call',
            dueInDays: 1,
            assignee: { kind: 'member', actorId: mate },
          },
        ]),
      );
      const lead = await insertLead();
      await pick(lead, key);
      await admin`update app.memberships set status='revoked', revoked_at=now() where workspace_id=${SITE} and user_id=${mate}`;
      await tick(Date.now() + 2 * DAY + 60_000);
      expect(await subjects(lead)).toEqual(['First', 'Second']);
      expect((await place(lead))[0]).toMatchObject({ status: 'active' });
    });
    it('archiving a saved email used by a later step: the other emails still go out', async () => {
      const template = 'tpl_edge000000000001';
      await admin`insert into app.email_templates (workspace_id, key, name, subject, body, version, updated_by) values (${SITE}, ${template}, 'Later', 'Later mail', 'Hello', 1, ${STAFF})`;
      const key = await flow(
        'A8',
        series({}, [
          written('s_one', 'First'),
          wait('s_w1', 2),
          written('s_two', 'Second'),
          wait('s_w2', 2),
          { id: 's_saved', kind: 'send_email', template },
        ]),
      );
      const lead = await insertLead();
      await pick(lead, key);
      await admin`update app.email_templates set archived_at=now() where workspace_id=${SITE} and key=${template}`;
      await tick(Date.now() + 2 * DAY + 60_000);
      expect(await subjects(lead)).toEqual(['First', 'Second']);
    });
    it('a saved email changed on the way: the next send has the new words', async () => {
      const template = 'tpl_edge000000000002';
      await admin`insert into app.email_templates (workspace_id, key, name, subject, body, version, updated_by) values (${SITE}, ${template}, 'Saved', 'Old words', 'Hello', 1, ${STAFF})`;
      const key = await flow(
        'A9',
        series({}, [
          written('s_one', 'First'),
          wait('s_w1', 2),
          { id: 's_saved', kind: 'send_email', template },
        ]),
      );
      const lead = await insertLead();
      await pick(lead, key);
      await admin`update app.email_templates set subject='New words', version=2 where workspace_id=${SITE} and key=${template}`;
      await tick(Date.now() + 2 * DAY + 60_000);
      expect(await subjects(lead)).toEqual(['First', 'New words']);
    });
    it('a field made staff-only on the way: other emails still go out', async () => {
      const key = await flow(
        'A10',
        series({}, [
          written('s_one', 'First'),
          wait('s_w1', 2),
          written('s_two', 'Second'),
          wait('s_w2', 2),
          written('s_three', 'Third', 'Tracking {prop:custom_tracking_number}\nBye'),
        ]),
      );
      const lead = await insertLead();
      await pick(lead, key);
      await admin`update app.properties set staff_only=true where workspace_id=${SITE} and key='custom_tracking_number'`;
      try {
        await tick(Date.now() + 2 * DAY + 60_000);
        expect(await subjects(lead)).toEqual(['First', 'Second']);
      } finally {
        await admin`update app.properties set staff_only=false where workspace_id=${SITE} and key='custom_tracking_number'`;
      }
    });
    it('archive the automation: leads stop, restore does not start them again', async () => {
      const key = await flow('A11', series());
      const lead = await insertLead();
      await pick(lead, key);
      expect((await flows().archive(scope(), parse(key))).status).toBe('ok');
      expect((await flows().restore(scope(), parse(key))).status).toBe('ok');
      await turn(key, true);
      await tick(Date.now() + 9 * DAY);
      expect(await subjects(lead)).toEqual(['First']);
      expect((await place(lead))[0]).toMatchObject({
        status: 'stopped',
        reason: 'flow_switched_off',
      });
    });
    it('a new wait, trigger, group and rules only count for new leads', async () => {
      const key = await flow('A12', series());
      const lead = await insertLead();
      await pick(lead, key);
      expect(
        (
          await publish(
            key,
            series({ trigger: pickedIn('old_due'), campaign: { ...RULES, stopOnReply: false } }, [
              written('s_one', 'First'),
              wait('s_w1', 30),
              written('s_two', 'Second'),
            ]),
          )
        ).status,
      ).toBe('ok');
      expect((await pick(await insertLead(), key)).status).toBe('refused');
      await tick(Date.now() + 2 * DAY + 60_000);
      expect(await subjects(lead)).toEqual(['First', 'Second']);
      await reply(lead);
      expect((await place(lead))[0]).toMatchObject({ reason: 'customer_replied' });
    });
    it('publishing while the flow is off, then on', async () => {
      const key = await flow('A13', series());
      await turn(key, false);
      expect((await publish(key, series({}, [written('s_one', 'Newest')]))).status).toBe('ok');
      expect(await pick(await insertLead(), key)).toEqual({
        status: 'refused',
        why: 'campaign_unavailable',
      });
      await turn(key, true);
      const lead = await insertLead();
      await pick(lead, key);
      expect(await subjects(lead)).toEqual(['Newest']);
    });
    it('two people edit at once: the second is told, nothing is lost', async () => {
      const key = await flow('A14', series());
      const now = await flows().get(scope(), parse(key));
      const save = (subject: string) =>
        flows().saveDraft(scope(), parse(key), {
          expectedRevision: now!.revision,
          definition: flowDraftSchema.parse(series({}, [written('s_one', subject)])),
        });
      const results = await Promise.all([save('Mine'), save('Yours')]);
      expect(results.map((r) => r.status).sort()).toEqual(['ok', 'revision_conflict']);
    });
    it('new sending hours apply to mail already held', async () => {
      const key = await flow('A15', series({}, [written('s_one', 'Only')]));
      await setHours(9, 20);
      const lead = await insertLead();
      const night = new DatabaseCampaignStore(
        database,
        environment,
        () => new Date(siteDay(1, 22).at),
      );
      await night.pick(scope(), lead, parse(key));
      expect(await subjects(lead)).toEqual([]);
      await setHours(11, 20);
      await tick(siteDay(2, 9).at + 60_000);
      expect(await subjects(lead)).toEqual([]);
      await tick(siteDay(2, 11).at + 60_000);
      expect(await subjects(lead)).toEqual(['Only']);
    });
    it.fails(
      'a date reminder flow switched off and on keeps the reminders of leads that have a date',
      async () => {
        const key = await flow('A16', {
          schemaVersion: 1,
          trigger: {
            kind: 'date_near',
            leadTypes: ['internet'],
            key: 'custom_installation_date',
            days: -1,
            hour: 9,
            when: onlyIn('installed'),
          },
          steps: [written('s_one', 'Tomorrow')],
        });
        const lead = await insertLead('installed');
        await details(lead, { custom_installation_date: siteDay(5).day });
        await turn(key, false);
        await turn(key, true);
        await tick(siteDay(4, 9).at + 60_000);
        expect(await subjects(lead)).toEqual(['Tomorrow']);
      },
    );
    it('archived property used in a condition', async () => {
      const key = await flow(
        'A17',
        series({}, [
          written('s_one', 'First'),
          wait('s_w1', 2),
          written('s_two', 'Second'),
          wait('s_w2', 2),
          {
            id: 's_if',
            kind: 'if_else',
            condition: {
              match: 'all',
              items: [{ kind: 'property', filter: { key: 'custom_edge', op: 'notEmpty' } }],
            },
            then: [written('s_y', 'Yes')],
            else: [written('s_n', 'No')],
          },
        ]),
      );
      const lead = await insertLead();
      await admin`insert into app.properties (workspace_id, object, key, origin, label, kind, position) values (${SITE}, 'lead', 'custom_edge', 'custom', 'Edge', 'text', 9)`;
      await pick(lead, key);
      await admin`delete from app.properties where workspace_id=${SITE} and key='custom_edge'`;
      await tick(Date.now() + 2 * DAY + 60_000);
      expect(await subjects(lead)).toEqual(['First', 'Second']);
    });
  });

  describe('the lead changes on the way', () => {
    const until = () =>
      untilInstalledCampaign({
        leadType: 'internet',
        wonStage: 'won',
        installedStage: 'installed',
        deliveryKey: 'custom_delivery_date',
        installationKey: 'custom_installation_date',
      });
    const sign = 'Please sign your agreement';
    const tomorrow = 'Your equipment arrives tomorrow';
    const today = 'Your equipment arrives today. Here is how to set it up';
    const only = async (name: string, definition: unknown, run: (key: string) => Promise<void>) => {
      const key = await flow(name, definition);
      try {
        await run(key);
      } finally {
        await turn(key, false);
      }
    };
    it('technician changed to self-installation before the day: the delivery emails go out', () =>
      only('B2', until(), async () => {
        const lead = await insertLead('contacted');
        await update(lead, { stage: 'won' });
        await details(lead, { custom_installation_date: siteDay(5).day });
        await tick(siteDay(1).at);
        await details(lead, {
          custom_installation_date: null,
          custom_delivery_date: siteDay(6).day,
        });
        await tick(siteDay(2).at);
        await tick(siteDay(5).at + 60_000);
        await tick(siteDay(6).at + 60_000);
        expect(await subjects(lead)).toEqual([
          sign,
          'Your equipment arrives tomorrow',
          'Your equipment arrives today. Here is how to set it up',
        ]);
      }));
    it('the date moves after "tomorrow" went out: the customer hears of the new day before it', () =>
      only('B4', until(), async () => {
        const lead = await insertLead('contacted');
        await update(lead, { stage: 'won' });
        await details(lead, { custom_delivery_date: siteDay(3).day });
        await tick(siteDay(2).at + 60_000);
        await details(lead, { custom_delivery_date: siteDay(8).day });
        await tick(siteDay(3).at + 60_000);
        await tick(siteDay(7).at + 60_000);
        expect(
          (await subjects(lead)).filter((s) => s === 'Your equipment arrives tomorrow'),
        ).toHaveLength(2);
      }));
    it('the date moves after "today" went out: the new day is told', () =>
      only('B5', until(), async () => {
        const lead = await insertLead('contacted');
        await update(lead, { stage: 'won' });
        await details(lead, { custom_delivery_date: siteDay(3).day });
        await tick(siteDay(2).at + 60_000);
        await tick(siteDay(3).at + 60_000);
        await details(lead, { custom_delivery_date: siteDay(8).day });
        await tick(siteDay(7).at + 60_000);
        await tick(siteDay(8).at + 60_000);
        expect(await subjects(lead)).toEqual([sign, tomorrow, today, tomorrow, today]);
        const texts = (await mails(lead)).map((mail) => mail.text);
        expect(texts[1]).not.toBe(texts[3]);
        // Three days after the new day the campaign asks how it went, once, and ends.
        await tick(siteDay(11).at + 60_000);
        expect(await subjects(lead)).toEqual([
          sign,
          tomorrow,
          today,
          tomorrow,
          today,
          'Is your internet set up?',
        ]);
        expect((await place(lead))[0]?.status).toBe('finished');
      }));
    it('the date moves by one day on the day itself: told at once, and again on the new day', () =>
      only('B5b', until(), async () => {
        const lead = await insertLead('contacted');
        await update(lead, { stage: 'won' });
        await details(lead, { custom_delivery_date: siteDay(3).day });
        await tick(siteDay(2).at + 60_000);
        await tick(siteDay(3).at + 60_000);
        await details(lead, { custom_delivery_date: siteDay(4).day });
        await tick(siteDay(3, 11).at);
        expect(await subjects(lead)).toEqual([sign, tomorrow, today, tomorrow]);
        await tick(siteDay(4).at + 60_000);
        expect(await subjects(lead)).toEqual([sign, tomorrow, today, tomorrow, today]);
      }));
    it('a wrong date put right again repeats nothing', () =>
      only('B5c', until(), async () => {
        const lead = await insertLead('contacted');
        await update(lead, { stage: 'won' });
        await details(lead, { custom_delivery_date: siteDay(3).day });
        await tick(siteDay(2).at + 60_000);
        // Read by the scheduler in between, and put right within the same morning.
        await details(lead, { custom_delivery_date: siteDay(8).day });
        await tick(siteDay(2, 10).at);
        await details(lead, { custom_delivery_date: siteDay(3).day });
        await tick(siteDay(2, 11).at);
        await tick(siteDay(3).at + 60_000);
        expect(await subjects(lead)).toEqual([sign, tomorrow, today]);
      }));
    it('a date that moves closer is not announced twice', () =>
      only('B5d', until(), async () => {
        const lead = await insertLead('contacted');
        await update(lead, { stage: 'won' });
        await details(lead, { custom_delivery_date: siteDay(8).day });
        await tick(siteDay(7).at + 60_000);
        await details(lead, { custom_delivery_date: siteDay(7).day });
        await tick(siteDay(7, 10).at);
        await tick(siteDay(8).at + 60_000);
        expect(await subjects(lead)).toEqual([sign, tomorrow, today]);
      }));
    it('a date taken out and filled in later is told like a moved one', () =>
      only('B5e', until(), async () => {
        const lead = await insertLead('contacted');
        await update(lead, { stage: 'won' });
        await details(lead, { custom_installation_date: siteDay(3).day });
        await tick(siteDay(2).at + 60_000);
        await details(lead, { custom_installation_date: null });
        await tick(siteDay(3).at + 60_000);
        await details(lead, { custom_installation_date: siteDay(9).day });
        await tick(siteDay(4).at);
        await tick(siteDay(8).at + 60_000);
        await tick(siteDay(9).at + 60_000);
        expect(await subjects(lead)).toEqual([
          sign,
          'Your installation is tomorrow',
          'Your installation is tomorrow',
          'Your installation is today',
        ]);
      }));
    const at = (id: string, key: string, days: number) => ({
      id,
      kind: 'wait_until',
      key,
      days,
      hour: 9,
    });
    it('for a moved date the team is told again, and a task is made once', () =>
      only(
        'B5f',
        series({}, [
          at('s_before', 'custom_delivery_date', -1),
          written('s_mail', 'Tomorrow'),
          {
            id: 's_team',
            kind: 'notify_staff',
            toAssignee: false,
            actorIds: [],
            emails: ['team@staff.example'],
            note: 'Check the order',
          },
          {
            id: 's_task',
            kind: 'create_task',
            title: 'Check the order',
            dueInDays: null,
            assignee: { kind: 'none' },
          },
          at('s_on', 'custom_delivery_date', 0),
          written('s_mail_2', 'Today'),
        ]),
        async (key) => {
          const lead = await insertLead();
          await details(lead, { custom_delivery_date: siteDay(3).day });
          await pick(lead, key);
          vi.stubEnv('EMAIL_PROVIDER', 'fake');
          vi.stubEnv('ADMIN_ORIGIN', 'https://admin.example.test');
          try {
            await tick(siteDay(2).at + 60_000);
            await details(lead, { custom_delivery_date: siteDay(8).day });
            await tick(siteDay(3).at + 60_000);
            await tick(siteDay(7).at + 60_000);
            await tick(siteDay(8).at + 60_000);
          } finally {
            vi.unstubAllEnvs();
            stubMailEnv();
          }
          expect(await subjects(lead)).toEqual(['Tomorrow', 'Tomorrow', 'Today']);
          const team = await admin`
            select 1 from app.outbox_jobs
            where payload ->> 'leadId' = ${lead} and job_type = 'staff_notification_email'
          `;
          expect(team).toHaveLength(2);
          expect(await admin`select 1 from app.lead_tasks where lead_id = ${lead}`).toHaveLength(1);
        },
      ));
    it('a moved date does not cost the lead the reminders of another date', () =>
      only(
        'B5g',
        series({}, [
          at('s_del', 'custom_delivery_date', 0),
          written('s_mail', 'Delivery'),
          at('s_ins', 'custom_installation_date', 0),
          written('s_mail_2', 'Installation'),
        ]),
        async (key) => {
          const lead = await insertLead();
          await details(lead, {
            custom_delivery_date: siteDay(2).day,
            custom_installation_date: siteDay(5).day,
          });
          await pick(lead, key);
          await tick(siteDay(2).at + 60_000);
          await details(lead, { custom_delivery_date: siteDay(8).day });
          await tick(siteDay(5).at + 60_000);
          expect(await subjects(lead)).toEqual(['Delivery', 'Installation']);
        },
      ));
    it('a new email address is used from then on', async () => {
      const key = await flow('B6', series());
      const lead = await insertLead();
      await pick(lead, key);
      await admin`update app.leads set email='new-address@example.test' where id=${lead}`;
      await tick(Date.now() + 2 * DAY + 60_000);
      const rows =
        await admin`select payload->>'toAddress' as a from app.outbox_jobs where payload->>'leadId'=${lead} order by created_at`;
      expect(rows.map((r) => r['a'])).toEqual([`${lead}@example.test`, 'new-address@example.test']);
    });
    it('the same customer with two orders: a reply to one stops the follow-ups of both', async () => {
      const key = await flow('B7', series());
      const [a, b] = [await insertLead(), await insertLead()];
      await admin`update app.leads set email='twin@example.test' where id in (${a}, ${b})`;
      await pick(a, key);
      await pick(b, key);
      await reply(a);
      await tick(Date.now() + 2 * DAY + 60_000);
      expect(await subjects(b)).toEqual(['First']);
    });
    it('the same customer with two orders in a group add gets the offer once', async () => {
      const key = await flow(
        'B8',
        series({ trigger: pickedIn('existing_shaw') }, [written('s_offer', 'Offer')]),
      );
      const [a, b] = [await insertLead('existing_shaw'), await insertLead('existing_shaw')];
      await admin`update app.leads set email='twin8@example.test' where id in (${a}, ${b})`;
      await campaigns.addMany(scope(), parse(key), {
        leadType: 'internet',
        stage: leadStageSchema.parse('existing_shaw'),
        perDay: null,
        preview: false,
      });
      await tick(Date.now() + 60_000);
      expect([...(await subjects(a)), ...(await subjects(b))]).toEqual(['Offer']);
    });
    it('the daily limit counts the customer, not the order', async () => {
      const key = await flow('B9', series());
      await setHours(0, 24, 1);
      const [a, b] = [await insertLead(), await insertLead()];
      await admin`update app.leads set email='twin9@example.test' where id in (${a}, ${b})`;
      await pick(a, key);
      await pick(b, key);
      expect([...(await subjects(a)), ...(await subjects(b))]).toHaveLength(1);
    });
    it('the same customer unsubscribes on one order: the other sends nothing more', async () => {
      const key = await flow('B10', series());
      const [a, b] = [await insertLead(), await insertLead()];
      await admin`update app.leads set email='twin10@example.test' where id in (${a}, ${b})`;
      await pick(a, key);
      await pick(b, key);
      await new DatabaseEmailStore(database).recordUnsubscribe({
        workspaceId: SITE,
        version: 'ci',
        contactHash: environment.contactHash('twin10@example.test'),
        leadId: a,
        now: new Date(),
      });
      expect(await sends(b)).toBe(0);
      await tick(Date.now() + 2 * DAY + 60_000);
      expect(await subjects(b)).toEqual(['First']);
      expect((await place(b))[0]).toMatchObject({ reason: 'unsubscribed' });
    });
    it('archived, then restored', async () => {
      const key = await flow('B11', series());
      const lead = await insertLead();
      await pick(lead, key);
      await admin`update app.leads set deleted_at=now() where id=${lead}`;
      await tick(Date.now() + 2 * DAY + 60_000);
      expect(await subjects(lead)).toEqual(['First']);
      expect((await place(lead))[0]).toMatchObject({ status: 'stopped', reason: 'lead_archived' });
    });
    it('the email queued when the lead was archived does not leave', async () => {
      const key = await flow('B12', series({}, [written('s_one', 'Only')]));
      const lead = await insertLead();
      await pick(lead, key);
      await admin`update app.leads set deleted_at=now() where id=${lead}`;
      expect(await sends(lead)).toBe(0);
    });
    it('clearing a tracking number sends nothing; correcting it sends the new one', () =>
      only(
        'B13',
        {
          schemaVersion: 1,
          trigger: {
            kind: 'property_changed',
            leadTypes: ['internet'],
            key: 'custom_tracking_number',
            value: null,
            when: onlyIn('won'),
          },
          steps: [written('s_way', 'On its way', 'Tracking: {prop:custom_tracking_number}')],
        },
        async () => {
          const lead = await insertLead('won');
          await details(lead, { custom_tracking_number: 'A1' });
          await details(lead, { custom_tracking_number: null });
          expect(await subjects(lead)).toEqual(['On its way']);
          await details(lead, { custom_tracking_number: 'A2' });
          expect((await mails(lead)).map((m) => /Tracking: (\S+)/.exec(m.text)?.[1])).toEqual([
            'A1',
            'A2',
          ]);
        },
      ));
    it.fails(
      'picking the campaign the lead is already in does not send its first email again',
      async () => {
        const key = await flow('B14', series());
        const lead = await insertLead();
        await pick(lead, key);
        await admin`update app.outbox_jobs set status='completed' where payload->>'leadId'=${lead}`;
        await pick(lead, key);
        expect(await subjects(lead)).toEqual(['First']);
      },
    );
    it('two staff put the lead in two campaigns at the same moment: one wins', async () => {
      const [x, y] = [await flow('B15a', series()), await flow('B15b', series())];
      const lead = await insertLead();
      await Promise.all([pick(lead, x), pick(lead, y)]);
      expect((await place(lead)).filter((p) => p.status === 'active')).toHaveLength(1);
      expect(await sends(lead)).toBe(1);
    });
    it('a hard bounce ends the campaign', async () => {
      const key = await flow('B18', series());
      const lead = await insertLead();
      await pick(lead, key);
      await admin`insert into app.email_suppressions (workspace_id, contact_hash, reason) values (${SITE}, ${environment.contactHash(`${lead}@example.test`)}, 'hard_bounce')`;
      await tick(Date.now() + 2 * DAY + 60_000);
      expect(await subjects(lead)).toEqual(['First']);
      expect((await place(lead))[0]).toMatchObject({ reason: 'address_blocked' });
    });
    it('taken out by staff and the last email queued', async () => {
      const key = await flow('B19', series({}, [written('s_one', 'Only')]));
      const lead = await insertLead();
      await pick(lead, key);
      await pick(lead, null);
      expect(await sends(lead)).toBe(0);
    });
    it('a lead waiting in a group whose status changes is not mailed', async () => {
      const key = await flow(
        'B21',
        series({ trigger: pickedIn('lost'), campaign: { ...RULES, stopOnStatusChange: false } }, [
          written('s_offer', 'Offer'),
        ]),
      );
      const lead = await insertLead('lost');
      await campaigns.addMany(scope(), parse(key), {
        leadType: 'internet',
        stage: leadStageSchema.parse('lost'),
        perDay: 1,
        preview: false,
      });
      await update(lead, { stage: 'contacted' });
      await tick(Date.now() + 3 * DAY);
      expect(await subjects(lead)).toEqual([]);
    });
  });

  describe('a paused campaign', () => {
    const hold = (key: string, paused: boolean) => flows().setPaused(scope(), parse(key), paused);
    const live = async (key: string) => {
      const flow = await flows().get(scope(), parse(key));
      return { enabled: flow?.enabled, paused: flow?.paused };
    };

    it('sends nothing, keeps every lead in place, and goes on from there', async () => {
      const key = await flow('Pause 1', series());
      const lead = await insertLead();
      await pick(lead, key);
      expect((await hold(key, true)).status).toBe('ok');
      await tick(Date.now() + 5 * DAY);
      expect(await subjects(lead)).toEqual(['First']);
      expect(await place(lead)).toEqual([{ key, status: 'active', reason: null }]);
      expect((await hold(key, false)).status).toBe('ok');
      await tick(Date.now() + 5 * DAY);
      // One email, not all that were due meanwhile.
      expect(await subjects(lead)).toEqual(['First', 'Second']);
      await tick(Date.now() + 9 * DAY);
      expect(await subjects(lead)).toEqual(['First', 'Second', 'Third']);
      expect((await place(lead))[0]).toMatchObject({ status: 'finished' });
    });

    it('takes new leads in without a word, and starts them when it goes on', async () => {
      const key = await flow(
        'Pause 2',
        series({
          trigger: {
            kind: 'stage_entered',
            leadType: 'internet',
            stage: 'non_serviceable_address',
            fromStage: 'any',
            when: null,
          },
        }),
      );
      await hold(key, true);
      const lead = await insertLead('contacted');
      await update(lead, { stage: 'non_serviceable_address' });
      const picked = await insertLead('non_serviceable_address');
      expect(await pick(picked, key)).toEqual({ status: 'ok' });
      await tick(Date.now() + 60_000);
      expect([...(await subjects(lead)), ...(await subjects(picked))]).toEqual([]);
      expect((await place(lead))[0]).toMatchObject({ key, status: 'active' });
      await hold(key, false);
      await tick(Date.now() + 120_000);
      expect(await subjects(lead)).toEqual(['First']);
      expect(await subjects(picked)).toEqual(['First']);
      await turn(key, false);
    });

    it('still lets go of a lead that replies, unsubscribes or changes status', async () => {
      const key = await flow('Pause 3', series());
      const [replied, moved] = [await insertLead(), await insertLead()];
      await pick(replied, key);
      await pick(moved, key);
      await hold(key, true);
      await reply(replied);
      await update(moved, { stage: 'contacted' });
      await hold(key, false);
      await tick(Date.now() + 9 * DAY);
      expect((await place(replied))[0]).toMatchObject({ reason: 'customer_replied' });
      expect((await place(moved))[0]).toMatchObject({ reason: 'status_changed' });
      expect(await subjects(replied)).toEqual(['First']);
      expect(await subjects(moved)).toEqual(['First']);
    });

    it('holds the daily groups of a group add, still one a day afterwards', async () => {
      await admin`update app.leads set deleted_at = now() where workspace_id = ${SITE} and stage = 'lost'`;
      const key = await flow(
        'Pause 4',
        series({ trigger: pickedIn('lost') }, [written('s_offer', 'Offer')]),
      );
      const leads = [await insertLead('lost'), await insertLead('lost'), await insertLead('lost')];
      await hold(key, true);
      const added = await campaigns.addMany(scope(), parse(key), {
        leadType: 'internet',
        stage: leadStageSchema.parse('lost'),
        perDay: 1,
        preview: false,
      });
      expect(added).toMatchObject({ value: { added: 3 } });
      const sent = async () => (await Promise.all(leads.map(subjects))).flat().length;
      await tick(siteDay(5, 12).at);
      expect(await sent()).toBe(0);
      await hold(key, false);
      await tick(siteDay(5, 12).at);
      expect(await sent()).toBe(1);
      await tick(siteDay(6, 12).at);
      expect(await sent()).toBe(2);
    });

    it('leaves out a reminder whose day passed while it was paused', async () => {
      const key = await flow(
        'Pause 5',
        series({}, [
          { id: 's_at', kind: 'wait_until', key: 'custom_delivery_date', days: -1, hour: 9 },
          written('s_one', 'Tomorrow'),
          { id: 's_after', kind: 'wait_until', key: 'custom_delivery_date', days: 3, hour: 9 },
          written('s_two', 'How is it going?'),
        ]),
      );
      const lead = await insertLead();
      await details(lead, { custom_delivery_date: siteDay(3).day });
      await pick(lead, key);
      await hold(key, true);
      await tick(siteDay(4).at);
      await hold(key, false);
      await tick(siteDay(4).at + 60_000);
      await tick(siteDay(6).at + 60_000);
      expect(await subjects(lead)).toEqual(['How is it going?']);
    });

    it('is not a backlog and needs no attention', async () => {
      const key = await flow('Pause 6', series());
      const lead = await insertLead();
      await pick(lead, key);
      await hold(key, true);
      await admin`
        update app.automation_waits set resume_at = now() - interval '2 days'
        where workspace_id = ${SITE} and lead_id = ${lead} and status = 'pending'
      `;
      const list = await flows().list(scope(), { archived: false });
      expect(list.needsAttention.has(parse(key))).toBe(false);
      const shown = await campaigns.leads(scope(), parse(key), {}, { includeLeadNames: false });
      expect(shown?.leads[0]).toMatchObject({ status: 'active', paused: true, nextAt: null });
      await hold(key, false);
      const after = await flows().list(scope(), { archived: false });
      expect(after.needsAttention.get(parse(key))).toMatchObject({ code: 'work_overdue' });
    });

    it('paused while a tick holds a lead: that lead is left as it is', async () => {
      const key = await flow('Pause 7', series());
      const lead = await insertLead();
      await pick(lead, key);
      let paused: Promise<unknown> | undefined;
      const at = Date.now() + 2 * DAY + 60_000;
      const during = (hooks: AutomationTickDependencies['hooks']) =>
        runAutomationTick(
          { database, environment, now: () => new Date(at), ...(hooks ? { hooks } : {}) },
          { authorizedWorkspaceIds: [SITE], actorId: RUNNER },
        );
      await during({
        afterClaim: async () => {
          paused ??= hold(key, true);
          await new Promise((done) => setTimeout(done, 150));
        },
      });
      await paused;
      expect(await subjects(lead)).toEqual(['First']);
      expect((await place(lead))[0]).toMatchObject({ status: 'active' });
      await hold(key, false);
      await during(undefined);
      expect(await subjects(lead)).toEqual(['First', 'Second']);
    });

    it('stays paused when changes go live, and ends when it is turned off or archived', async () => {
      const key = await flow('Pause 8', series());
      const lead = await insertLead();
      await pick(lead, key);
      await hold(key, true);
      expect((await publish(key, series({}, [written('s_one', 'New first')]))).status).toBe('ok');
      expect(await live(key)).toEqual({ enabled: true, paused: true });
      await turn(key, false);
      expect(await live(key)).toEqual({ enabled: false, paused: false });
      expect((await place(lead))[0]).toMatchObject({ reason: 'flow_switched_off' });
      await turn(key, true);
      await hold(key, true);
      expect((await flows().archive(scope(), parse(key))).status).toBe('ok');
      expect(await live(key)).toEqual({ enabled: false, paused: false });
    });

    it('is only for a campaign that is on, on this site', async () => {
      const off = await flow('Pause 9', series());
      await turn(off, false);
      expect((await hold(off, true)).status).toBe('revision_conflict');
      const plain = await flow('Pause 10', {
        schemaVersion: 1,
        trigger: { kind: 'customer_replied', leadTypes: ['internet'], when: onlyIn('lost') },
        steps: [written('s_one', 'Thanks')],
      });
      expect((await hold(plain, true)).status).toBe('revision_conflict');
      const elsewhere = { ...scope(), workspaceId: randomUUID() };
      expect((await flows().setPaused(elsewhere, parse(plain), true)).status).toBe('not_found');
      await turn(plain, false);
    });
  });

  describe('errors, retries and duplicates', () => {
    const tickWith = (at: number, extra: Partial<AutomationTickDependencies> = {}) =>
      runAutomationTick(
        { database, environment, now: () => new Date(at), ...extra },
        { authorizedWorkspaceIds: [SITE], actorId: RUNNER },
      );
    it('two servers tick at once: every step runs once', async () => {
      const key = await flow('C1', series());
      const leads = await Promise.all(Array.from({ length: 12 }, () => insertLead()));
      for (const lead of leads) await pick(lead, key);
      const at = Date.now() + 2 * DAY + 60_000;
      await Promise.all([tickWith(at), tickWith(at), tickWith(at)]);
      for (const lead of leads) expect(await subjects(lead)).toEqual(['First', 'Second']);
    });
    it('a crash in the middle of a resume: nothing half done, then it carries on', async () => {
      const key = await flow('C2', series());
      const lead = await insertLead();
      await pick(lead, key);
      const at = Date.now() + 2 * DAY + 60_000;
      await tickWith(at, { hooks: { insideResume: () => Promise.reject(new Error('boom')) } });
      expect(await subjects(lead)).toEqual(['First']);
      await tickWith(at + 6 * 60_000);
      expect(await subjects(lead)).toEqual(['First', 'Second']);
    });
    it('a crash after the claim (the whole transaction lost)', async () => {
      const key = await flow('C3', series());
      const lead = await insertLead();
      await pick(lead, key);
      const at = Date.now() + 2 * DAY + 60_000;
      await tickWith(at, { hooks: { afterClaim: () => Promise.reject(new Error('gone')) } });
      await tickWith(at + 6 * 60_000);
      expect(await subjects(lead)).toEqual(['First', 'Second']);
    });
    /** The mails to the team that say a flow stopped for a lead. */
    const failureMails = async (key: string) => {
      const rows = await admin<{ payload: Record<string, unknown> }[]>`
        select payload from app.outbox_jobs
        where workspace_id = ${SITE} and job_type = 'staff_notification_email'
          and payload ->> 'flowKey' = ${key} and payload ? 'failure'
        order by created_at, id
      `;
      return rows.map((row) => row.payload);
    };
    const giveUp = async (from: number) => {
      let at = from;
      for (let i = 0; i < 6; i += 1) {
        await tickWith(at, {
          hooks: { insideResume: () => Promise.reject(new Error('boom')) },
        });
        at += 60 * 60_000;
      }
    };
    it('five failures in a row: given up after about 75 minutes, and the owner is told', async () => {
      const key = await flow('C4', series());
      const lead = await insertLead();
      await pick(lead, key);
      const at = Date.now() + 2 * DAY + 60_000;
      for (let i = 0; i < 4; i += 1) {
        await tickWith(at + i * 60 * 60_000, {
          hooks: { insideResume: () => Promise.reject(new Error('boom')) },
        });
      }
      // Still trying: nobody is bothered yet.
      expect(await failureMails(key)).toEqual([]);
      await giveUp(at + 4 * 60 * 60_000);
      expect((await place(lead))[0]).toMatchObject({ status: 'stopped', reason: 'resume_failed' });
      const told = await failureMails(key);
      expect(told).toHaveLength(1);
      expect(told[0]).toMatchObject({
        actorId: STAFF,
        leadId: lead,
        failure: 'resume_failed',
        leadPath: `/w/automation-edges-8802/leads/${lead}`,
      });
      // No customer detail travels in the job.
      expect(JSON.stringify(told[0])).not.toMatch(/Nadia|example\.test/);
    });
    it('a fault that hits many leads on one day is one mail for each owner', async () => {
      const key = await flow('C4b', series());
      const many = [await insertLead(), await insertLead(), await insertLead()];
      for (const lead of many) await pick(lead, key);
      await giveUp(siteDay(3, 9).at);
      for (const lead of many) {
        expect((await place(lead))[0]).toMatchObject({ reason: 'resume_failed' });
      }
      expect(await failureMails(key)).toHaveLength(1);
    });
    it('only active owners with a sign-in address are told', async () => {
      const key = await flow('C4c', series());
      const lead = await insertLead();
      await pick(lead, key);
      await admin`update app.memberships set notification_email = null
        where workspace_id = ${SITE} and user_id = ${STAFF}`;
      try {
        await giveUp(Date.now() + 2 * DAY + 60_000);
      } finally {
        await admin`update app.memberships set notification_email = 'owner@staff.example'
          where workspace_id = ${SITE} and user_id = ${STAFF}`;
      }
      // The failure is recorded all the same.
      expect((await place(lead))[0]).toMatchObject({ reason: 'resume_failed' });
      expect(await failureMails(key)).toEqual([]);
    });
    it('after ten days down, a lead gets one email, not all of them at once', async () => {
      const key = await flow('C6', series());
      const lead = await insertLead();
      await pick(lead, key);
      await tick(Date.now() + 10 * DAY);
      await tick(Date.now() + 10 * DAY + 3 * 3_600_000);
      expect(await subjects(lead)).toEqual(['First', 'Second']);
    });
    it('the same reply delivered twice counts once', async () => {
      const key = await flow('C7', {
        schemaVersion: 1,
        trigger: {
          kind: 'customer_replied',
          leadTypes: ['internet'],
          when: onlyIn('non_serviceable_address'),
        },
        steps: [written('s_one', 'Thanks for your reply')],
      });
      const lead = await insertLead('non_serviceable_address');
      const inboundId = randomUUID();
      const send = () =>
        new DatabaseInboundReplyStore(database).record({
          workspaceId: SITE,
          leadId: lead,
          inboundId,
          subject: 'x',
          text: 'y',
          from: `${lead}@example.test`,
        });
      expect(await send()).toBe('recorded');
      expect(await send()).toBe('duplicate');
      await tick(Date.now() + 60_000);
      expect(await subjects(lead)).toEqual(['Thanks for your reply']);
      await turn(key, false);
    });
    it('two flows that move a lead back and forth stop by themselves', async () => {
      const move = (id: string, stage: string) => ({
        id,
        kind: 'update_lead',
        change: { kind: 'stage', stage },
      });
      const a = await flow('C9a', {
        schemaVersion: 1,
        trigger: {
          kind: 'stage_entered',
          leadType: 'internet',
          stage: 'contacted',
          fromStage: 'any',
          when: null,
        },
        steps: [move('s_a', 'qualified')],
      });
      const b = await flow('C9b', {
        schemaVersion: 1,
        trigger: {
          kind: 'stage_entered',
          leadType: 'internet',
          stage: 'qualified',
          fromStage: 'any',
          when: null,
        },
        steps: [move('s_b', 'contacted')],
      });
      const lead = await insertLead('new');
      await update(lead, { stage: 'contacted' });
      const [n] =
        await admin`select count(*)::int as n from app.lead_activities where lead_id=${lead} and kind='status_change'`;
      expect(n!['n']).toBeLessThanOrEqual(4);
      await turn(a, false);
      await turn(b, false);
    });
    it('two campaigns that hand a lead to each other stop by themselves', async () => {
      const [ka, kb] = [flowKey('8802', counter + 1), flowKey('8802', counter + 2)];
      const a = await flow(
        'C10a',
        series({ campaign: { ...RULES, allowAgain: true } }, [
          written('s_one', 'A mail'),
          wait('s_w', 1),
          { id: 's_go', kind: 'move_campaign', flowKey: kb },
        ]),
      );
      const b = await flow(
        'C10b',
        series({ campaign: { ...RULES, allowAgain: true } }, [
          written('s_one', 'B mail'),
          wait('s_w', 1),
          { id: 's_go', kind: 'move_campaign', flowKey: ka },
        ]),
      );
      const lead = await insertLead();
      await pick(lead, a);
      for (let d = 1; d <= 12; d += 1) await tick(Date.now() + d * DAY + d * 60_000);
      expect((await subjects(lead)).length).toBeLessThanOrEqual(4);
      void b;
    });
    it('another site cannot touch this site’s campaign or lead', async () => {
      const key = await flow('C11', series());
      const lead = await insertLead();
      const other = randomUUID();
      await admin`insert into app.workspaces (id, slug, name) values (${other}, ${`edge-${other.slice(0, 8)}`}, 'Other')`;
      const there = { workspaceId: other, actorId: STAFF, requestId: randomUUID() };
      expect((await campaigns.pick(there, lead, parse(key))).status).toBe('not_found');
      expect(
        await campaigns.leads(there, parse(key), {}, { includeLeadNames: true }),
      ).toBeUndefined();
      expect((await flows().setEnabled(there, parse(key), false)).status).toBe('not_found');
      await admin`delete from app.workspaces where id=${other}`;
    });
    it('150 leads added at once start within one tick', async () => {
      const key = await flow(
        'C12',
        series({ trigger: pickedIn('lost') }, [written('s_one', 'Offer')]),
      );
      await admin`update app.leads set deleted_at=now() where workspace_id=${SITE} and stage='lost'`;
      await admin`insert into app.leads (id, workspace_id, lead_type, status, stage, consent_version, attribution, payload, full_name, email)
        select gen_random_uuid(), ${SITE}, 'internet', 'submitted', 'lost', 'ci', '{}'::jsonb, '{"schemaVersion":1,"payload":{}}'::jsonb, 'Bulk', 'bulk' || g || '@example.test' from generate_series(1,150) g`;
      const out = await campaigns.addMany(scope(), parse(key), {
        leadType: 'internet',
        stage: leadStageSchema.parse('lost'),
        perDay: null,
        preview: false,
      });
      expect(out).toMatchObject({ value: { added: 150 } });
      await tickWith(Date.now() + 60_000);
      const [n] =
        await admin`select count(*)::int as n from app.campaign_leads c join app.automations a on a.id=c.automation_id where a.workspace_id=${SITE} and a.key=${key} and c.status='finished'`;
      expect(n!['n']).toBe(150);
    }, 120_000);
    it('switching off while a tick is resuming: no email after the switch', async () => {
      const key = await flow('C13', series());
      const lead = await insertLead();
      await pick(lead, key);
      let off: Promise<unknown> | undefined;
      await tickWith(Date.now() + 2 * DAY + 60_000, {
        hooks: {
          afterClaim: async () => {
            off ??= turn(key, false);
            await new Promise((r) => setTimeout(r, 150));
          },
        },
      });
      await off;
      expect(await subjects(lead)).toEqual(['First']);
      expect((await place(lead))[0]).toMatchObject({ status: 'stopped' });
    });
    it('a reply arriving while a tick is resuming', async () => {
      const key = await flow('C14', series());
      const lead = await insertLead();
      await pick(lead, key);
      let said: Promise<unknown> | undefined;
      await tickWith(Date.now() + 2 * DAY + 60_000, {
        hooks: {
          afterClaim: async () => {
            said ??= reply(lead);
            await new Promise((r) => setTimeout(r, 150));
          },
        },
      });
      await said;
      expect((await place(lead))[0]).toMatchObject({
        status: 'stopped',
        reason: 'customer_replied',
      });
      await admin`update app.outbox_jobs set status='completed' where payload->>'leadId'=${lead} and payload->'rendered'->>'subject'='First'`;
      expect(await sends(lead)).toBe(0);
      await tick(Date.now() + 9 * DAY);
      expect((await subjects(lead)).length).toBeLessThanOrEqual(2);
    });
    it('a mail that cannot be made stops the campaign, and the owner is told', async () => {
      const key = await flow('C15b', series({}, [written('s_one', 'Hello {first name}')]));
      const lead = await insertLead();
      await admin`update app.leads set full_name=${'N'.repeat(400)} where id=${lead}`;
      await pick(lead, key);
      const [run] = await admin<{ status: string }[]>`
        select status from app.automation_runs where workspace_id = ${SITE} and lead_id = ${lead}
      `;
      expect(run?.status).toBe('failed');
      expect(await failureMails(key)).toMatchObject([{ leadId: lead, failure: 'step_failed' }]);
    });
    it.fails('one mail that cannot be made: the other emails still go out', async () => {
      const key = await flow(
        'C15',
        series({}, [
          written('s_one', 'Hello {first name}'),
          wait('s_w', 2),
          written('s_two', 'Second'),
        ]),
      );
      const lead = await insertLead();
      await admin`update app.leads set full_name=${'N'.repeat(400)} where id=${lead}`.catch(
        () => {},
      );
      await pick(lead, key);
      await tick(Date.now() + 2 * DAY + 60_000);
      expect(await subjects(lead)).toContain('Second');
    });
    it('a subject detail the lead lacks: skipped, the rest goes on, and it shows', async () => {
      const key = await flow(
        'C16',
        series({}, [
          written('s_one', 'Your plan {plan}'),
          wait('s_w', 2),
          written('s_two', 'Second'),
        ]),
      );
      const lead = await insertLead();
      await pick(lead, key);
      await tick(Date.now() + 2 * DAY + 60_000);
      expect(await subjects(lead)).toEqual(['Second']);
      const history = await flows().listRuns(scope(), parse(key), { includeLeadNames: false });
      expect(history!.runs[0]!.steps[0]).toMatchObject({
        outcome: 'skipped',
        reason: 'missing_fill_in',
      });
    });
  });

  describe('timing', () => {
    it('9 AM in British Columbia is 9 AM in winter too: its clocks stay at UTC-7 since 2026', async () => {
      const { dateMoment } = await import('@gt-sales/contracts');
      for (const day of ['2027-01-15', '2027-07-15']) {
        expect(
          dateMoment(day, { days: 0, hour: 9, timeZone: 'America/Vancouver' })?.toISOString(),
        ).toBe(`${day}T16:00:00.000Z`);
      }
      expect(
        dateMoment('2027-01-15', { days: 0, hour: 9, timeZone: 'America/Toronto' })?.toISOString(),
      ).toBe('2027-01-15T14:00:00.000Z');
    });
    it('an email that would leave at night waits for the morning', async () => {
      const key = await flow('D3', series());
      await setHours(9, 20);
      const lead = await insertLead();
      const evening = new DatabaseCampaignStore(
        database,
        environment,
        () => new Date(siteDay(1, 19).at),
      );
      await evening.pick(scope(), lead, parse(key));
      expect(await subjects(lead)).toEqual(['First']);
      await tick(siteDay(3, 21).at);
      expect(await subjects(lead)).toEqual(['First']);
      await tick(siteDay(4, 9).at + 60_000);
      expect(await subjects(lead)).toEqual(['First', 'Second']);
    });
    it('a queued email stuck until after closing does not leave at night', async () => {
      const key = await flow('D4', series({}, [written('s_one', 'Only')]));
      await setHours(9, 20);
      const lead = await insertLead();
      const day = new DatabaseCampaignStore(
        database,
        environment,
        () => new Date(siteDay(1, 12).at),
      );
      await day.pick(scope(), lead, parse(key));
      expect(await subjects(lead)).toEqual(['Only']);
    });
    it('a date typed the day before, after 9 AM: "tomorrow" still goes out the same day', async () => {
      const key = await flow(
        'D5',
        series({ trigger: { kind: 'campaign_picked', leadTypes: ['internet'], when: null } }, [
          { id: 's_for', kind: 'wait_for', keys: ['custom_delivery_date'], maxDays: 30 },
          { id: 's_at', kind: 'wait_until', key: 'custom_delivery_date', days: -1, hour: 9 },
          written('s_one', 'Tomorrow'),
        ]),
      );
      await setHours(9, 20);
      const lead = await insertLead();
      await pick(lead, key);
      await details(lead, { custom_delivery_date: siteDay(3).day });
      await tick(siteDay(2, 16).at);
      expect(await subjects(lead)).toEqual(['Tomorrow']);
    });
    it('"tomorrow" is never sent on the day itself', async () => {
      const key = await flow(
        'D6',
        series({ trigger: { kind: 'campaign_picked', leadTypes: ['internet'], when: null } }, [
          { id: 's_for', kind: 'wait_for', keys: ['custom_delivery_date'], maxDays: 30 },
          { id: 's_at', kind: 'wait_until', key: 'custom_delivery_date', days: -1, hour: 18 },
          written('s_one', 'Tomorrow'),
        ]),
      );
      await setHours(9, 17);
      const lead = await insertLead();
      await pick(lead, key);
      await details(lead, { custom_delivery_date: siteDay(3).day });
      await tick(siteDay(2, 18).at + 60_000);
      await tick(siteDay(3, 9).at + 60_000);
      expect(await subjects(lead)).toEqual([]);
    });
    it('the same, inside twelve hours of a night: a 9 PM reminder held to 9 AM', async () => {
      const key = await flow(
        'D7',
        series({ trigger: { kind: 'campaign_picked', leadTypes: ['internet'], when: null } }, [
          { id: 's_for', kind: 'wait_for', keys: ['custom_delivery_date'], maxDays: 30 },
          { id: 's_at', kind: 'wait_until', key: 'custom_delivery_date', days: -1, hour: 21 },
          written('s_one', 'Tomorrow'),
        ]),
      );
      await setHours(9, 20);
      const lead = await insertLead();
      await pick(lead, key);
      await details(lead, { custom_delivery_date: siteDay(3).day });
      await tick(siteDay(2, 21).at + 60_000);
      await tick(siteDay(3, 9).at + 60_000);
      expect(await subjects(lead)).toEqual([]);
    });
    it('the scheduler down over a night: a "today" reminder at 9 AM still goes at 3 PM, not the next day', async () => {
      const key = await flow('D8', {
        schemaVersion: 1,
        trigger: {
          kind: 'date_near',
          leadTypes: ['internet'],
          key: 'custom_installation_date',
          days: 0,
          hour: 9,
          when: onlyIn('non_serviceable_address'),
        },
        steps: [written('s_one', 'Today')],
      });
      const [a, b] = [
        await insertLead('non_serviceable_address'),
        await insertLead('non_serviceable_address'),
      ];
      await details(a, { custom_installation_date: siteDay(3).day });
      await details(b, { custom_installation_date: siteDay(4).day });
      await tick(siteDay(3, 15).at);
      expect(await subjects(a)).toEqual(['Today']);
      await tick(siteDay(5, 8).at);
      expect(await subjects(b)).toEqual([]);
      await turn(key, false);
    });
    it('a date far in the past or not a date', async () => {
      const key = await flow('D9', {
        schemaVersion: 1,
        trigger: {
          kind: 'date_near',
          leadTypes: ['internet'],
          key: 'custom_installation_date',
          days: 0,
          hour: 9,
          when: onlyIn('non_serviceable_address'),
        },
        steps: [written('s_one', 'Today')],
      });
      const lead = await insertLead('non_serviceable_address');
      await details(lead, { custom_installation_date: '2020-01-01' });
      const bad = await work.updateLead({
        ...scope(),
        leadId: lead,
        catalog,
        customValues: { custom_installation_date: 'soon' },
      });
      expect(bad.status).not.toBe('updated');
      await tick(Date.now() + 5 * DAY);
      expect(await subjects(lead)).toEqual([]);
      await turn(key, false);
    });
    it('a wait of two days sends at the same hour, never sooner', async () => {
      const key = await flow('D10', series());
      const lead = await insertLead();
      const t = Date.now();
      await pick(lead, key);
      await tick(t + 2 * DAY - 60_000);
      expect(await subjects(lead)).toEqual(['First']);
      await tick(t + 2 * DAY + 60_000);
      expect(await subjects(lead)).toEqual(['First', 'Second']);
    });
    it('a timer for a status the lead left and came back to counts from the return', async () => {
      const key = await flow('D11', {
        schemaVersion: 1,
        trigger: {
          kind: 'time_in_stage',
          leadType: 'internet',
          stage: 'contacted',
          after: { amount: 2, unit: 'days' },
          when: null,
        },
        steps: [written('s_one', 'Still there?')],
      });
      const lead = await insertLead('new');
      await update(lead, { stage: 'contacted' });
      await update(lead, { stage: 'qualified' });
      await update(lead, { stage: 'contacted' });
      await tick(Date.now() + 2 * DAY + 60_000);
      expect(await subjects(lead)).toEqual(['Still there?']);
      await turn(key, false);
    });
    it.fails('"tomorrow" in an email that went out late on the day before midnight', async () => {
      const key = await flow(
        'D12',
        series({}, [
          { id: 's_at', kind: 'wait_until', key: 'custom_delivery_date', days: -1, hour: 23 },
          written('s_one', 'Tomorrow'),
        ]),
      );
      const lead = await insertLead();
      await details(lead, { custom_delivery_date: siteDay(3).day });
      await pick(lead, key);
      await tick(siteDay(3, 1).at);
      expect(await subjects(lead)).toEqual([]);
    });
  });

  describe('the mail provider', () => {
    const runnerWith = async (answers: (() => Response | Promise<Response>)[], calls: string[]) => {
      const { OutboxRunner, createJobHandlerRegistry } = await import('@gt-sales/jobs');
      const { ResendEmailAdapter } = await import('@gt-sales/adapters');
      const { DatabaseOutboxStore } = await import('../src/jobs/store.js');
      vi.stubGlobal('fetch', async (_url: string, init: { headers: Record<string, string> }) => {
        calls.push(init.headers['Idempotency-Key']!);
        const next =
          answers.shift() ??
          (() => new Response(JSON.stringify({ id: `re_${randomUUID()}` }), { status: 200 }));
        return next();
      });
      let now = Date.now();
      const store = new DatabaseOutboxStore(database);
      const email = new ResendEmailAdapter({
        apiKey: 'x',
        sender: { fromName: 'x', fromAddress: 'x@example.test' },
      });
      const mailStore = new DatabaseEmailStore(database);
      const runner = new OutboxRunner({
        store,
        now: () => new Date(now),
        handlers: createJobHandlerRegistry({
          email,
          now: () => new Date(now),
          eligibility: mailStore,
          analytics: { capture: async () => ({ status: 'delivered', providerId: 'a' }) },
        }),
      });
      return {
        run: async () => {
          now += 20 * 60_000;
          await runner.run({ authorizedWorkspaceIds: [SITE], actorId: RUNNER });
        },
      };
    };
    const clean = () =>
      admin`update app.outbox_jobs set status='completed' where workspace_id=${SITE} and status in ('pending','processing')`;
    const state = async (lead: string) =>
      (
        await admin<
          { status: string; code: string | null }[]
        >`select status, last_error_code as code from app.outbox_jobs where payload->>'leadId'=${lead} order by created_at`
      ).map((r) => ({ ...r }));
    afterAll(() => {
      vi.unstubAllGlobals();
    });
    it('too many at once (429): tried again and sent once', async () => {
      await clean();
      const key = await flow('P1', series({}, [written('s_one', 'Only')]));
      const lead = await insertLead();
      await pick(lead, key);
      const calls: string[] = [];
      const r = await runnerWith([() => new Response('', { status: 429 })], calls);
      await r.run();
      await r.run();
      expect(await state(lead)).toMatchObject([{ status: 'completed' }]);
      expect(new Set(calls).size).toBe(1);
    });
    it('provider down (503) for a moment: the email still goes out', async () => {
      await clean();
      const key = await flow('P2', series({}, [written('s_one', 'Only')]));
      const lead = await insertLead();
      await pick(lead, key);
      const r = await runnerWith([() => new Response('', { status: 503 })], []);
      await r.run();
      await r.run();
      await r.run();
      expect(await state(lead)).toMatchObject([{ status: 'completed' }]);
    });
    it('no connection to the provider: the email still goes out', async () => {
      await clean();
      const key = await flow('P3', series({}, [written('s_one', 'Only')]));
      const lead = await insertLead();
      await pick(lead, key);
      const r = await runnerWith([() => Promise.reject(new TypeError('fetch failed'))], []);
      await r.run();
      await r.run();
      await r.run();
      expect(await state(lead)).toMatchObject([{ status: 'completed' }]);
    });
    it('the answer is lost after the provider took it: the customer gets one email', async () => {
      await clean();
      const key = await flow('P6', series({}, [written('s_one', 'Only')]));
      const lead = await insertLead();
      await pick(lead, key);
      // A provider that remembers its keys, as Resend does for 24 hours.
      const taken = new Map<string, string>();
      const calls: string[] = [];
      const take = () => {
        const id = taken.get(calls.at(-1)!) ?? `re_${randomUUID()}`;
        taken.set(calls.at(-1)!, id);
        return new Response(JSON.stringify({ id }), { status: 200 });
      };
      const r = await runnerWith(
        [
          () => {
            take();
            return Promise.reject(new DOMException('timed out', 'TimeoutError'));
          },
          () => new Response('{"name":"concurrent_idempotent_requests"}', { status: 409 }),
          take,
        ],
        calls,
      );
      await r.run();
      expect(await state(lead)).toMatchObject([
        { status: 'pending', code: 'provider_unavailable' },
      ]);
      await r.run();
      await r.run();
      expect(await state(lead)).toMatchObject([{ status: 'completed', code: null }]);
      expect(calls).toHaveLength(3);
      expect(taken.size).toBe(1);
    });
    it('a customer who replies during the outage gets nothing afterwards', async () => {
      await clean();
      const key = await flow('P7', series({}, [written('s_one', 'Only')]));
      const lead = await insertLead();
      await pick(lead, key);
      const calls: string[] = [];
      const r = await runnerWith([() => new Response('', { status: 503 })], calls);
      await r.run();
      await reply(lead);
      await r.run();
      expect(calls).toHaveLength(1);
      expect(await state(lead)).toMatchObject([{ status: 'completed' }]);
    });
    it('an outage that lasts for hours: it stops trying and waits for staff', async () => {
      await clean();
      const key = await flow('P8', series({}, [written('s_one', 'Only')]));
      const lead = await insertLead();
      await pick(lead, key);
      const calls: string[] = [];
      const down = Array.from({ length: 30 }, () => () => new Response('', { status: 503 }));
      const r = await runnerWith(down, calls);
      for (let run = 0; run < 14; run += 1) await r.run();
      expect(calls).toHaveLength(8);
      expect(new Set(calls).size).toBe(1);
      expect(await state(lead)).toMatchObject([{ status: 'uncertain', code: 'resend_http_503' }]);
    });
    it('one email refused as invalid (422): no retry, no second try at another customer', async () => {
      await clean();
      const key = await flow('P5', series({}, [written('s_one', 'Only')]));
      const [a, b] = [await insertLead(), await insertLead()];
      await pick(a, key);
      await pick(b, key);
      const r = await runnerWith([() => new Response('', { status: 422 })], []);
      await r.run();
      await r.run();
      expect((await state(b))[0]).toMatchObject({ status: 'completed' });
      expect((await state(a))[0]?.status).toMatch(/uncertain|failed/);
    });
  });

  describe('the flows prepared for the live site, as their fields are set there', () => {
    it('a check left empty cannot go live', async () => {
      const key = await flow('E2', series());
      const out = await publish(
        key,
        series({}, [
          written('s_one', 'First'),
          {
            id: 's_if',
            kind: 'if_else',
            condition: null,
            then: [written('s_two', 'Second')],
            else: [],
          },
        ]),
      );
      expect(out).toMatchObject({ status: 'invalid' });
    });
    it('a real archive (as the button does it): the last queued email does not leave', async () => {
      const key = await flow('E3', series({}, [written('s_one', 'Only')]));
      const lead = await insertLead();
      await pick(lead, key);
      await work.setArchived({ ...scope(), leadId: lead, archived: true });
      expect(await sends(lead)).toBe(0);
    });
    it('a real archive mid-series: the queued email does not leave, restore stays stopped', async () => {
      const key = await flow('E4', series());
      const lead = await insertLead();
      await pick(lead, key);
      await work.setArchived({ ...scope(), leadId: lead, archived: true });
      expect(await sends(lead)).toBe(0);
      await work.setArchived({ ...scope(), leadId: lead, archived: false });
      await tick(Date.now() + 9 * DAY);
      expect(await subjects(lead)).toEqual(['First']);
    });
    it('a skipped-only run says that nothing was sent, and why', async () => {
      const key = await flow('E5', {
        schemaVersion: 1,
        trigger: {
          kind: 'stage_entered',
          leadType: 'internet',
          stage: 'existing_shaw',
          fromStage: 'any',
          when: null,
        },
        steps: [written('s_one', 'Your plan {plan}')],
      });
      const lead = await insertLead('contacted');
      await update(lead, { stage: 'existing_shaw' });
      const history = await flows().listRuns(scope(), parse(key), { includeLeadNames: false });
      await turn(key, false);
      expect(await subjects(lead)).toEqual([]);
      expect(runDidNothing(history!.runs[0]!)).toMatchObject({
        stepId: 's_one',
        outcome: 'skipped',
        reason: 'missing_fill_in',
      });
    });
    it('one broken flow does not stop another in the same change', async () => {
      const trigger = {
        kind: 'stage_entered',
        leadType: 'internet',
        stage: 'existing_shaw',
        fromStage: 'any',
        when: null,
      };
      counter += 1;
      const bad = flowKey('8802', counter);
      await insertActiveFlow(admin, {
        workspaceId: SITE,
        key: bad,
        name: 'E6 bad',
        enabled: true,
        actorId: STAFF,
        definition: { schemaVersion: 1, trigger, steps: [{ id: 'x', kind: 'nonsense' }] },
      });
      const good = await flow('E6 good', {
        schemaVersion: 1,
        trigger,
        steps: [written('s_one', 'Good one')],
      });
      const lead = await insertLead('contacted');
      await update(lead, { stage: 'existing_shaw' });
      expect(await subjects(lead)).toEqual(['Good one']);
      expect(
        (await flows().list(scope(), { archived: false })).needsAttention.has(parse(bad)),
      ).toBe(true);
      await turn(bad, false);
      await turn(good, false);
    });
  });

  describe('a team alert', () => {
    it('one named member leaves: the others are still told', async () => {
      const [gone, stays] = [randomUUID(), randomUUID()];
      for (const id of [gone, stays])
        await admin`insert into app.memberships (workspace_id, user_id, membership_type, status) values (${SITE}, ${id}, 'staff', 'active')`;
      const key = await flow('E7', {
        schemaVersion: 1,
        trigger: { kind: 'stage_entered', leadType: 'internet', stage: 'contacted', when: null },
        steps: [
          {
            id: 's_n',
            kind: 'notify_staff',
            toAssignee: false,
            actorIds: [gone, stays],
            emails: ['team@example.test'],
            note: 'New one',
          },
        ],
      });
      await admin`update app.memberships set status='revoked', revoked_at=now() where workspace_id=${SITE} and user_id=${gone}`;
      vi.stubEnv('EMAIL_PROVIDER', 'fake');
      vi.stubEnv('ADMIN_ORIGIN', 'https://admin.example.test');
      const lead = await insertLead('lost');
      await update(lead, { stage: 'contacted' });
      const runs =
        await admin`select r.status, r.reason, r.detail from app.automation_runs r where lead_id=${lead} and automation_key=${key}`;
      const [step] =
        await admin`select s.outcome, s.detail from app.automation_step_runs s join app.automation_runs r on r.id=s.run_id where r.lead_id=${lead} and s.step_id='s_n'`;
      vi.unstubAllEnvs();
      stubMailEnv();
      await turn(key, false);
      expect(runs.map((r) => ({ ...r }))).toEqual([
        { status: 'completed', reason: null, detail: null },
      ]);
      expect({ ...step }).toEqual({
        outcome: 'done',
        detail: `member_unavailable:${gone},member_has_no_address:${stays}`,
      });
    });
    it('with "can start more than once" on, a status put back starts it again', async () => {
      const def = untilInstalledCampaign({
        leadType: 'internet',
        wonStage: 'won',
        installedStage: 'installed',
        deliveryKey: 'custom_delivery_date',
        installationKey: 'custom_installation_date',
      });
      const key = await flow('B1x', {
        ...def,
        campaign: { ...RULES, ...def.campaign, allowAgain: true },
      });
      const lead = await insertLead('contacted');
      await update(lead, { stage: 'won' });
      await update(lead, { stage: 'lost' });
      await update(lead, { stage: 'won' });
      await details(lead, { custom_delivery_date: siteDay(5).day });
      await tick(siteDay(4).at + 60_000);
      await turn(key, false);
      expect(await subjects(lead)).toEqual([
        'Please sign your agreement',
        'Please sign your agreement',
        'Your equipment arrives tomorrow',
      ]);
    });
  });
});

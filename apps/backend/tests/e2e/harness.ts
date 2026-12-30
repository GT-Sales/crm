/**
 * Browser-test harness for the admin's lead journeys
 * (apps/admin/e2e/leads.spec.ts). Runs the REAL backend (`createApp`, the real
 * staff routes, authorization store, lead stores and RLS) against a
 * disposable Postgres. One seam only: a stub staff-session verifier that
 * admits one seeded owner for a fixed bearer token, because CI has no Supabase
 * Auth project. Everything past the verifier is the production code path.
 *
 * Each start resets the e2e sites and seeds them: CanadaWide with two staff
 * (the signed-in owner and a colleague), internet and mobility leads in a few
 * stages, and one open task (every lead came through `utm:google/cpc`, Casey
 * Demo's under the campaign `fall_promo`, except Blake Sample's, which carries
 * no attribution and counts as direct in the source report); plus Get Canada Sim with SIM orders for property
 * filter, sort and column checks, two plans ("Rogers 60GB", payment required,
 * and "Fido 75GB", none) and one more SIM order that ordered Rogers 60GB, so
 * its order details carry the frozen plan. Rogers 60GB requires a passport,
 * and Nadia Khan's order has one, attached and not yet reviewed. Nadia Khan
 * also has a pending change request (#1) asking for a new phone and arrival
 * date, made through `DatabaseChangeRequestStore.requestChange` as the
 * website's credential (`WEBSITE_ACTOR_ID`), the store call the tracking route
 * `POST /website/tracking/orders/:reference/changes` makes once it has checked
 * the site's key and the customer's grant. Get Canada
 * Sim has its email settings saved and its Dispatched email saved once
 * (version 1); Leila Ahmadi, a second submitted order of Rogers 60GB; Omar
 * Haddad, an abandoned checkout (Incomplete, never submitted) with a name, an
 * email and the Fido plan; and one custom flow, "Verified follow-up", made,
 * drafted and activated through `DatabaseFlowStore` as the owner (when a SIM
 * order moves to Verified: if its plan is Rogers 60GB, a task "Call {first
 * name} about {order number}" due in a day for the lead's owner; else wait two
 * days, then the Activated email). No flow is switched on. All of it is written
 * through the real stores: the plans through the plan store, the ordered SIM
 * order through `createLead` with `order` and `submit: true`, the call the
 * website route `POST /website/leads` makes once it has checked the site's
 * key, and the email settings through the email settings store. Only the
 * passport's file row is inserted directly, as the upload's finalize leaves
 * it: no object store runs here, so documents are reviewed against an
 * in-memory one.
 *
 * Besides the verifier, one test-only route outside the app,
 * `POST /__e2e/colleague-role` (`{ "role": "leads" | "orders" }`), changes the
 * seeded colleague's role on CanadaWide in the database, as an owner would in
 * the admin, so a journey can take a permission away while a card is open.
 * It is mounted in front of the real app here and nowhere else. Beside it,
 * `POST /__e2e/mail` gives Get Canada Sim five customers with emails, three of
 * whom wrote back, through the stores the app itself uses; only the delivery
 * states a mail provider would report are inserted.
 *
 * Never imported by the deployed server: tsup bundles only `src/server.ts`.
 */
import express from 'express';
import postgres from 'postgres';
import { z } from 'zod';
import { createAiChatDependenciesFromEnv } from '../../src/ai/chat-factory.js';
import { DatabaseAiCardStore } from '../../src/ai/card-store.js';
import { DatabaseAiReadService } from '../../src/ai/read-service.js';
import { DatabaseAiSiteContextStore } from '../../src/ai/site-context.js';
import { DatabaseAiTurnStore } from '../../src/ai/turn-store.js';
import { createFakeEngine, type AssistantEngine } from '../../src/ai/engine.js';
import { InMemoryR2DocumentStore } from '@gt-sales/adapters';
import { codePropertyCatalog, type FlowDraft } from '@gt-sales/contracts';
import { createDatabaseClient } from '@gt-sales/db';
import { applyMigrations } from '@gt-sales/db/migrations';
import { assertDisposableDatabaseUrl, setTestRuntimePassword } from '@gt-sales/db/test-helpers';

import { createApp } from '../../src/app.js';
import type { StaffSessionVerifier, VerifiedStaffSession } from '../../src/auth/session.js';
import { DatabaseFlowStore } from '../../src/automations/flow-store.js';
import { DatabaseDocumentContextResolver } from '../../src/documents/resolver.js';
import { DocumentService } from '../../src/documents/service.js';
import { DatabaseDocumentStore } from '../../src/documents/store.js';
import { DatabaseInboundReplyStore } from '../../src/email/inbound.js';
import { DatabaseEmailSettingsStore } from '../../src/email/settings-store.js';
import { STARTER_TEMPLATES } from '../../src/email/starters.js';
import { DatabaseLeadStore } from '../../src/leads/store.js';
import { DatabaseLeadWorkStore } from '../../src/leads/work-store.js';
import { DatabasePlanStore } from '../../src/plans/store.js';
import { createDefaultStaffRouteDependencies } from '../../src/routes/staff.js';
import { DatabaseChangeRequestStore } from '../../src/tracking/change-requests.js';

const PORT = Number(process.env['E2E_HARNESS_PORT'] ?? 4100);
const WORKSPACE_ID = '10000000-0000-4000-8000-0000000e2e01';
const SIM_WORKSPACE_ID = '10000000-0000-4000-8000-0000000e2e02';
const OWNER_ID = '20000000-0000-4000-8000-0000000e2e01';
const COLLEAGUE_ID = '20000000-0000-4000-8000-0000000e2e02';
const WEBSITE_ACTOR_ID = '20000000-0000-4000-8000-0000000e2e09';
const PASSPORT_FILE_ID = '50000000-0000-4000-8000-0000000e2e01';
const STAFF_BEARER = process.env['E2E_STAFF_BEARER'] ?? 'e2e-staff-session-owner';
const COLLEAGUE_BEARER = process.env['E2E_COLLEAGUE_BEARER'] ?? 'e2e-staff-session-leads-sam';
const ADMIN_URL = process.env['TEST_MIGRATION_DATABASE_URL'];
const RUNTIME_URL = process.env['DATABASE_URL'];

if (!ADMIN_URL || !RUNTIME_URL) {
  process.stderr.write('TEST_MIGRATION_DATABASE_URL and DATABASE_URL are required.\n');
  process.exit(1);
}
try {
  // The harness deletes a site and resets app_runtime's password.
  assertDisposableDatabaseUrl(ADMIN_URL);
  assertDisposableDatabaseUrl(RUNTIME_URL);
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
}

// Customer email through the fake provider; the site's saved settings are its sender.
process.env['EMAIL_PROVIDER'] ??= 'fake';
process.env['EMAIL_CONTACT_HASH_SECRET'] ??= 'e2e-email-contact-hash-secret-0123';

const internetPayload = (planLabel: string, city: string) => ({
  planId: 'ab-1gbps',
  planLabel,
  dateOfBirth: '1990-04-12',
  streetAddress: '12 Example Street',
  city,
  postalCode: 'T2P 1J9',
  currentProvider: 'Shaw',
  consent: true,
  consentedAt: '2026-10-20T10:00:00.000Z',
});

const mobilityPayload = (firstName: string, lastName: string) => ({
  planId: 'cw-100gb',
  planLabel: '100 GB $40',
  lineCount: 2,
  firstName,
  lastName,
  keepNumber: true,
  simType: 'esim',
  currentProvider: 'Rogers',
  streetAddress: '9 Sample Road',
  city: 'Edmonton',
  postalCode: 'T5J 0N3',
});

/** Without a photo the admin asks the owner for one before it opens any page. */
async function setOwnerPhoto(admin: postgres.Sql, present: boolean): Promise<void> {
  if (present)
    await admin`
      insert into app.staff_photos (actor_id, photo_data) values (${OWNER_ID}, ${SAMPLE_PHOTO})
      on conflict (actor_id) do update set photo_data = excluded.photo_data
    `;
  else await admin`delete from app.staff_photos where actor_id = ${OWNER_ID}`;
}

const SAMPLE_PHOTO =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

async function seed(): Promise<void> {
  let nadiaLeadId: string | undefined;
  const admin = postgres(ADMIN_URL ?? '', { max: 1, prepare: false, ssl: false });
  try {
    await setTestRuntimePassword(admin);
    // The cascade clears the sites' leads, tasks, timeline and memberships.
    await admin`delete from app.workspaces where id in (${WORKSPACE_ID}, ${SIM_WORKSPACE_ID})`;
    await admin`
      insert into app.workspaces (id, slug, name, domain)
      values
        (${WORKSPACE_ID}, 'canadawide', 'CanadaWide', 'canadawideinternet.com'),
        (${SIM_WORKSPACE_ID}, 'getcanadasim', 'Get Canada Sim', 'getcanadasim.com')
    `;
    await admin`
      insert into app.roles (workspace_id, name)
      select ${WORKSPACE_ID}, r from unnest(enum_range(null::app.role_name)) as r
    `;
    await admin`
      insert into app.roles (workspace_id, name)
      select ${SIM_WORKSPACE_ID}, r from unnest(enum_range(null::app.role_name)) as r
    `;
    await admin`
      insert into app.memberships (workspace_id, user_id, membership_type, status, accepted_at, display_name)
      values
        (${WORKSPACE_ID}, ${OWNER_ID}, 'staff', 'active', now(), 'Takib'),
        (${WORKSPACE_ID}, ${COLLEAGUE_ID}, 'staff', 'active', now(), 'Sam'),
        (${SIM_WORKSPACE_ID}, ${OWNER_ID}, 'staff', 'active', now(), 'Takib')
    `;
    await admin`
      insert into app.membership_roles (workspace_id, membership_id, role_id)
      select m.workspace_id, m.id, r.id
      from app.memberships m
      join app.roles r on r.workspace_id = m.workspace_id
        and r.name = case when m.user_id = ${OWNER_ID} then 'owner'::app.role_name else 'leads'::app.role_name end
      where m.workspace_id in (${WORKSPACE_ID}, ${SIM_WORKSPACE_ID})
    `;
    await setOwnerPhoto(admin, true);
    await admin`
      insert into app.staff_photos (actor_id, photo_data) values (${COLLEAGUE_ID}, ${SAMPLE_PHOTO})
      on conflict (actor_id) do nothing
    `;
  } finally {
    await admin.end();
  }

  const database = createDatabaseClient({
    connectionString: RUNTIME_URL ?? '',
    maxConnections: 1,
    ssl: false,
  });
  try {
    const leads = new DatabaseLeadStore(database);
    const work = new DatabaseLeadWorkStore(database);
    const website = {
      workspaceId: WORKSPACE_ID,
      actorId: WEBSITE_ACTOR_ID,
      requestId: '40000000-0000-4000-8000-0000000e2e01',
    };
    const owner = { ...website, actorId: OWNER_ID, catalog: codePropertyCatalog };

    const people = [
      ['Avery Example', 'avery@example.test', '403 555 0101', 'internet', 'new'],
      ['Blake Sample', 'blake@example.test', '403 555 0102', 'internet', 'new'],
      ['Casey Demo', 'casey@example.test', '403 555 0103', 'internet', 'contacted'],
      ['Drew Testcase', 'drew@example.test', '403 555 0104', 'internet', 'won'],
      ['Ellis Mobile', 'ellis@example.test', '780 555 0105', 'mobility', 'new'],
    ] as const;
    for (const [fullName, email, phone, leadType, stage] of people) {
      const [first = fullName, last = fullName] = fullName.split(' ');
      const created = await leads.createLead({
        ...website,
        leadType,
        contact: { fullName, email, phone, countryCode: 'CA' },
        form: {
          schemaVersion: 1,
          payload:
            leadType === 'internet'
              ? internetPayload('1Gbps', 'Calgary')
              : mobilityPayload(first, last),
        },
        attribution:
          fullName === 'Blake Sample'
            ? {}
            : fullName === 'Casey Demo'
              ? { utmSource: 'google', utmMedium: 'cpc', utmCampaign: 'fall_promo' }
              : { utmSource: 'google', utmMedium: 'cpc' },
        consentVersion: 'cw-e2e-2026-10',
        submit: true,
      });
      if (stage !== 'new') {
        await work.updateLead({ ...owner, leadId: created.lead.id, stage });
      }
      if (fullName === 'Casey Demo') {
        await work.updateLead({ ...owner, leadId: created.lead.id, assignedActorId: OWNER_ID });
        await work.createTask({
          ...owner,
          leadId: created.lead.id,
          title: 'Confirm the install window',
          dueAt: '2026-10-20T12:00:00.000Z',
          assignedActorId: OWNER_ID,
        });
      }
    }

    const simWebsite = {
      workspaceId: SIM_WORKSPACE_ID,
      actorId: WEBSITE_ACTOR_ID,
      requestId: '40000000-0000-4000-8000-0000000e2e02',
    };
    const simOwner = { ...simWebsite, actorId: OWNER_ID, catalog: codePropertyCatalog };
    const simOrders = [
      ['Priya Sharma', 'priya@example.test', '647 555 0201', 'student', '2026-11-15'],
      ['Arjun Patel', 'arjun@example.test', '647 555 0202', 'student', '2026-11-05'],
      ['Marco Rossi', 'marco@example.test', '647 555 0203', 'worker', '2026-11-01'],
    ] as const;
    for (const [fullName, email, phone, permitType, arrivalDate] of simOrders) {
      const created = await leads.createLead({
        ...simWebsite,
        leadType: 'sim_order',
        contact: { fullName, email, phone, countryCode: 'IN' },
        form: {
          schemaVersion: 1,
          payload: {
            planId: 'rogers_60gb',
            planLabel: 'Rogers 60 GB ($40/mo)',
            permitType,
            arrivalDate,
            delivery: 'esim',
            flightBooked: true,
            gotVisa: true,
          },
        },
        attribution: { utmSource: 'google', utmMedium: 'cpc' },
        consentVersion: 'gcs-e2e-2026-10',
        submit: true,
      });
      // Submitted on the website, a SIM order is Pending at once.
      if (created.lead.status !== 'submitted') throw new Error('seed SIM order not submitted');
    }

    // Two plans, then one SIM order that names the first: submitted, so the
    // plan is frozen on it and its payment is pending.
    const plansStore = new DatabasePlanStore(database);
    const planIds: string[] = [];
    for (const [name, priceMinor, paymentRequired] of [
      ['Rogers 60GB', 4000, true],
      ['Fido 75GB', 3500, false],
    ] as const) {
      const outcome = await plansStore.create(simOwner, {
        leadType: 'sim_order',
        name,
        priceMinor,
        billingPeriod: 'month',
        paymentRequired,
        active: true,
        requiredDocuments: name === 'Rogers 60GB' ? ['passport'] : [],
        customValues: {},
      });
      if (outcome.kind !== 'created') throw new Error(`seed plan ${name}: ${outcome.kind}`);
      planIds.push(outcome.plan.id);
    }
    const [rogersPlanId] = planIds;
    if (!rogersPlanId) throw new Error('seed plan Rogers 60GB was not created');
    const ordered = await leads.createLead({
      ...simWebsite,
      leadType: 'sim_order',
      contact: {
        fullName: 'Nadia Khan',
        email: 'nadia@example.test',
        phone: '647 555 0204',
        countryCode: 'IN',
      },
      form: {
        schemaVersion: 1,
        payload: {
          planId: rogersPlanId,
          planLabel: 'Rogers 60GB',
          permitType: 'worker',
          arrivalDate: '2026-11-20',
          delivery: 'esim',
          flightBooked: true,
          gotVisa: true,
        },
      },
      order: { planId: rogersPlanId, quantity: 1 },
      attribution: { utmSource: 'google', utmMedium: 'cpc' },
      consentVersion: 'gcs-e2e-2026-10',
      submit: true,
    });
    nadiaLeadId = ordered.lead.id;

    // A second order of the first plan, submitted and Pending, for the custom flow's journey.
    const leila = await leads.createLead({
      ...simWebsite,
      leadType: 'sim_order',
      contact: {
        fullName: 'Leila Ahmadi',
        email: 'leila@example.test',
        phone: '647 555 0205',
        countryCode: 'IR',
      },
      form: {
        schemaVersion: 1,
        payload: {
          planId: rogersPlanId,
          planLabel: 'Rogers 60GB',
          permitType: 'worker',
          arrivalDate: '2026-12-01',
          delivery: 'esim',
          flightBooked: true,
          gotVisa: true,
        },
      },
      order: { planId: rogersPlanId, quantity: 1 },
      attribution: { utmSource: 'google', utmMedium: 'cpc' },
      consentVersion: 'gcs-e2e-2026-10',
      submit: true,
    });
    if (leila.lead.status !== 'submitted') throw new Error('seed Leila Ahmadi not submitted');

    // An abandoned checkout: a name, an email and a plan, never submitted (Incomplete).
    const [, fidoPlanId] = planIds;
    if (!fidoPlanId) throw new Error('seed plan Fido 75GB was not created');
    const omar = await leads.createLead({
      ...simWebsite,
      leadType: 'sim_order',
      contact: { fullName: 'Omar Haddad', email: 'omar@example.test', countryCode: 'LB' },
      order: { planId: fidoPlanId, quantity: 1 },
      consentVersion: 'gcs-e2e-2026-10',
    });
    if (omar.lead.status !== 'incomplete') throw new Error('seed Omar Haddad was submitted');

    // One custom flow, built through the flow store as the owner: when a SIM
    // order moves to Verified, if its plan is the first plan, a task for the
    // lead's owner; otherwise wait two days and send the Activated email.
    // Activated, and left off: the journey switches it on.
    const flows = new DatabaseFlowStore(database);
    const flowScope = {
      workspaceId: SIM_WORKSPACE_ID,
      actorId: OWNER_ID,
      requestId: '40000000-0000-4000-8000-0000000e2e03',
    };
    const created = await flows.create(flowScope, { name: 'Verified follow-up' });
    if (created.status !== 'ok') throw new Error(`seed flow: ${created.status}`);
    const definition: FlowDraft = {
      schemaVersion: 1,
      trigger: { kind: 'stage_entered', leadType: 'sim_order', stage: 'verified', when: null },
      steps: [
        {
          id: 's_plan',
          kind: 'if_else',
          condition: { match: 'all', items: [{ kind: 'plan', op: 'in', planIds: [rogersPlanId] }] },
          then: [
            {
              id: 's_task',
              kind: 'create_task',
              title: 'Call {first name} about {order number}',
              dueInDays: 1,
              assignee: { kind: 'lead_assignee' },
            },
          ],
          else: [
            { id: 's_wait', kind: 'wait', for: { amount: 2, unit: 'days' } },
            { id: 's_mail', kind: 'send_email', template: 'activated' },
          ],
        },
      ],
    };
    const drafted = await flows.saveDraft(flowScope, created.value.key, {
      expectedRevision: created.value.revision,
      definition,
    });
    if (drafted.status !== 'ok') throw new Error(`seed flow draft: ${drafted.status}`);
    const activated = await flows.activate(flowScope, created.value.key, {
      expectedRevision: drafted.value.flow.revision,
      mayChangeLeads: true,
    });
    if (activated.status !== 'ok') throw new Error(`seed flow activation: ${activated.status}`);

    // The customer asks, through tracking, for a new phone and arrival date: request #1.
    const asked = await new DatabaseChangeRequestStore(database).requestChange({
      ...simWebsite,
      leadId: ordered.lead.id,
      normalizedEmail: 'nadia@example.test',
      fields: { phone: '647 555 0299', arrivalDate: '2026-11-27' },
      now: new Date(),
    });
    if (asked.status !== 'saved') throw new Error(`seed change request: ${asked.status}`);

    // Get Canada Sim's sender, and its Dispatched email saved once (version 1).
    // No flow is switched on: the journeys do that.
    const email = new DatabaseEmailSettingsStore(database);
    await email.putSettings(owner, {
      fromName: 'CanadaWide',
      fromAddress: 'staff@canadawide.example',
      replyTo: null,
      logoUrl: null,
      brandColor: '#123abc',
      footerText: 'Test footer',
      siteUrl: 'https://canadawide.example',
      style: 'classic',
      accentColor: null,
    });
    await email.putSettings(simOwner, {
      fromName: 'Get Canada Sim',
      fromAddress: 'orders@getcanadasim.example',
      replyTo: null,
      logoUrl: null,
      brandColor: '#123abc',
      footerText: '',
      siteUrl: 'https://getcanadasim.example',
      style: 'classic',
      accentColor: null,
    });
    const dispatched = await email.putTemplate(simOwner, 'dispatched', {
      expectedVersion: 0,
      ...STARTER_TEMPLATES.dispatched,
    });
    if (dispatched.kind !== 'saved') throw new Error(`seed template: ${dispatched.kind}`);
  } finally {
    await database.close();
  }

  // Nadia Khan's passport, as an upload's finalize leaves it: attached, not reviewed.
  if (!nadiaLeadId) throw new Error('seed lead Nadia Khan was not created');
  const files = postgres(ADMIN_URL ?? '', { max: 1, prepare: false, ssl: false });
  try {
    await files`
      insert into app.files (
        id, workspace_id, record_type, record_id, document_type, bucket, staging_key,
        candidate_key, object_key, declared_content_type, detected_mime, declared_size_bytes,
        size_bytes, checksum_sha256, status, uploaded_by, expires_at, finalized_at
      ) values (
        ${PASSPORT_FILE_ID}, ${SIM_WORKSPACE_ID}, 'lead', ${nadiaLeadId}, 'passport', 'documents',
        ${`staging/${SIM_WORKSPACE_ID}/${PASSPORT_FILE_ID}`},
        ${`candidate/${SIM_WORKSPACE_ID}/${PASSPORT_FILE_ID}`},
        ${`candidate/${SIM_WORKSPACE_ID}/${PASSPORT_FILE_ID}`}, 'application/pdf',
        'application/pdf', 2048, 2048, ${'a'.repeat(64)}, 'available', ${WEBSITE_ACTOR_ID},
        now() + interval '1 hour', now()
      )
    `;
  } finally {
    await files.end();
  }
}

class StubStaffVerifier implements StaffSessionVerifier {
  async verify(accessToken: string): Promise<VerifiedStaffSession | undefined> {
    // The seeded colleague (Leads role, CanadaWide only) has a token of her own, so a
    // journey can check what a member without the owner's access is offered.
    if (accessToken === COLLEAGUE_BEARER)
      return { actorId: COLLEAGUE_ID, verifiedEmail: 'sam@example.test' };
    return accessToken === STAFF_BEARER
      ? { actorId: OWNER_ID, verifiedEmail: 'owner@example.test' }
      : undefined;
  }
}

await applyMigrations({ connectionString: ADMIN_URL, ssl: false });
await seed();

// Deterministic model only in this test entrypoint; HTTP, reads, RLS and UI are real.
const assistantEngine: AssistantEngine = {
  kind: 'fake',
  async *stream(input) {
    // Ask AI inside Mail (ai/mail-assist.ts): fixed texts by what was asked.
    if (input.system.startsWith('You summarise a customer email conversation')) {
      yield {
        type: 'text',
        text: '- Wants to know when the SIM arrives; flies on November 27.\n- We confirmed the order and said it ships this week.\n- Next: send the delivery date and how to activate it.',
      };
      yield { type: 'finish', outputTokens: 40 };
      return;
    }
    if (input.system.startsWith('You write customer emails')) {
      const asked = input.messages.at(-1)?.text ?? '';
      const text = asked.includes('Write our reply')
        ? 'Hi Priya,\n\nThank you for your message. Your SIM is on its way and should reach you by [delivery date], before you fly.\n\nTo activate it, put the SIM in your phone when you land and turn it on. Your Canadian number works within a few minutes.\n\nBest regards,\nGet Canada Sim'
        : asked.startsWith('Rewrite')
          ? 'Hi Priya,\n\nYour SIM arrives November 20, before you fly. Put it in your phone when you land and turn it on.\n\nBest regards,\nGet Canada Sim'
          : 'Subject: Your SIM ships tomorrow\n\nHello,\n\nYour SIM ships tomorrow.\n\nBest regards,\nGet Canada Sim';
      yield { type: 'text', text };
      yield { type: 'finish', outputTokens: 60 };
      return;
    }
    // With a lead open, the person's message starts with the record's labelled
    // data block (prompt.ts `openLeadDataBlock`); the question follows it.
    const question = (input.messages.at(-1)?.text ?? '').replace(
      /^\[Open record[^\n]*\n[^\n]*\n\[End of open record\]\n\n/,
      '',
    );
    if (question === 'Guided follow-up') {
      if (!input.executeTool) throw new Error('executor missing');
      await input.executeTool('askFollowUp', {
        question: 'When should this be due?',
        choices: ['Tomorrow', 'No due date'],
      });
      yield { type: 'finish', outputTokens: 0 };
      return;
    }
    if (
      question.startsWith('Create a reviewed automation') ||
      question.startsWith('Edit the reviewed automation')
    ) {
      if (!input.executeTool) throw new Error('expected executor');
      const editing = question.startsWith('Edit');
      const flowName = 'AI browser flow ' + question.split(' ').at(-1);
      let target;
      let definition: unknown = {
        schemaVersion: 1,
        trigger: { kind: 'lead_submitted', leadTypes: ['sim_order'], when: null },
        steps: [{ id: 's_wait', kind: 'wait', for: { amount: 2, unit: 'days' } }],
      };
      if (editing) {
        const listed = z
          .object({ flows: z.array(z.object({ key: z.string(), name: z.string() })) })
          .parse(JSON.parse(await input.executeTool('listAutomations', { search: flowName })));
        const flow = listed.flows[0];
        if (!flow) throw new Error('missing flow');
        const current = z
          .object({
            key: z.string(),
            revision: z.number(),
            draft: z.object({ definition: z.unknown() }),
          })
          .parse(JSON.parse(await input.executeTool('getAutomation', { key: flow.key })));
        definition = current.draft.definition;
        target = { key: current.key, expectedRevision: current.revision, base: 'draft' };
      }
      await input.executeTool('getAutomationCatalog', { leadType: 'sim_order' });
      await input.executeTool(editing ? 'proposeAutomationEdit' : 'proposeAutomationCreate', {
        draft: {
          name: editing ? flowName + ' edited' : flowName,
          description: 'Created from a reviewed AI proposal',
          definition,
        },
        ...(target ? { target } : {}),
      });
      yield { type: 'text', text: 'Automation draft ready. Review and save it.' };
      yield { type: 'finish', outputTokens: 10 };
      return;
    }
    if (question === 'Assign new SIM orders to me') {
      if (!input.executeTool) throw new Error('expected executor');
      await input.executeTool('getAutomationCatalog', { section: 'members' });
      await input.executeTool('proposeAutomationCreate', {
        draft: {
          name: 'Assign new SIM orders to me',
          definition: {
            trigger: { kind: 'lead_submitted', leadTypes: ['sim_order'] },
            steps: [{ kind: 'assign_lead', actorId: 'me' }],
          },
        },
      });
      yield { type: 'text', text: 'Assignment draft ready for your review.' };
      yield { type: 'finish', outputTokens: 8 };
      return;
    }
    if (question.startsWith('Update lead phone:')) {
      const leadId = /ID ([a-f0-9-]{36})/.exec(input.system)?.[1];
      if (!leadId || !input.executeTool) throw new Error('expected context');
      await input.executeTool('prepareLeadUpdate', {
        leadId,
        field: 'phone',
        value: question.slice('Update lead phone:'.length).trim(),
      });
      yield { type: 'text', text: 'Lead update ready for review.' };
      yield { type: 'finish', outputTokens: 8 };
      return;
    }
    if (question.startsWith('Draft an email:')) {
      const leadId = /ID ([a-f0-9-]{36})/.exec(input.system)?.[1];
      if (!leadId || !input.executeTool) throw new Error('expected context');
      await input.executeTool('prepareEmail', {
        leadId,
        subject: 'Your follow-up',
        body: question.slice('Draft an email:'.length).trim(),
      });
      yield { type: 'text', text: 'Email draft ready. Review and Send.' };
      yield { type: 'finish', outputTokens: 8 };
      return;
    }
    // Wider cards (WRITES), on the open lead: each question prepares one card.
    const openLead = () => /ID ([a-f0-9-]{36})/.exec(input.system)?.[1];
    const wideCard = async (
      tool: string,
      args: (leadId: string) => Record<string, unknown>,
      text: string,
    ) => {
      const leadId = openLead();
      if (!leadId || !input.executeTool) throw new Error('expected open lead context');
      await input.executeTool(tool, args(leadId));
      return text;
    };
    // "Mark as delivered with Canada Post TRK123": the stage move with dispatch details.
    const delivered = /^mark as delivered with (.+?)(?: (\S+))?$/i.exec(question);
    const wideAnswer = delivered
      ? await wideCard(
          'prepareLeadEdit',
          (leadId) => ({
            leadId,
            stage: 'delivered',
            order: {
              courier: delivered[1],
              ...(delivered[2] ? { trackingNumber: delivered[2] } : {}),
            },
          }),
          'Delivery draft ready. Check the details and confirm.',
        )
      : question === 'Mark as delivered'
        ? await wideCard(
            'prepareLeadEdit',
            (leadId) => ({ leadId, stage: 'delivered' }),
            'Delivery draft ready. Enter the courier on the card.',
          )
        : question === 'Mark as activated'
          ? await wideCard(
              'prepareLeadEdit',
              (leadId) => ({ leadId, stage: 'activated' }),
              'Activation draft ready. Enter the activation number on the card.',
            )
          : /^set quantity to (\d+)$/i.exec(question)
            ? await wideCard(
                'prepareLeadEdit',
                (leadId) => ({
                  leadId,
                  order: { quantity: Number(/(\d+)$/.exec(question)?.[1]), paymentStatus: 'paid' },
                }),
                'Order change ready for review.',
              )
            : question === 'Send the SIM number email'
              ? await wideCard(
                  'prepareTemplateEmail',
                  (leadId) => ({ leadId, template: 'sim_number_ready' }),
                  'Template email ready. Review and Send.',
                )
              : question === 'Archive this lead' || question === 'Restore this lead'
                ? await wideCard(
                    'prepareArchive',
                    (leadId) => ({ leadId, archived: question.startsWith('Archive') }),
                    'Archive draft ready for review.',
                  )
                : question.startsWith('Assign a task to ')
                  ? await (async () => {
                      const leadId = openLead();
                      if (!leadId || !input.executeTool) throw new Error('expected context');
                      const options = z
                        .object({
                          choices: z.array(z.object({ value: z.string(), label: z.string() })),
                        })
                        .parse(
                          JSON.parse(
                            await input.executeTool('getAssigneeOptions', {
                              search: question.slice('Assign a task to '.length).trim(),
                            }),
                          ),
                        );
                      await input.executeTool('prepareTask', {
                        leadId,
                        title: 'Follow up for a colleague',
                        dueDate: null,
                        assignee: options.choices.at(-1)?.value ?? 'none',
                      });
                      return 'Task draft ready for review.';
                    })()
                  : question.startsWith('Switch on the automation ')
                    ? await (async () => {
                        if (!input.executeTool) throw new Error('expected executor');
                        await input.executeTool('prepareAutomationOn', {
                          automationKey: question.slice('Switch on the automation '.length).trim(),
                        });
                        return 'Switch-on draft ready for review.';
                      })()
                    : question.startsWith('Switch off the automation ')
                      ? await (async () => {
                          if (!input.executeTool) throw new Error('expected executor');
                          await input.executeTool('prepareAutomationOff', {
                            automationKey: question
                              .slice('Switch off the automation '.length)
                              .trim(),
                          });
                          return 'Switch-off draft ready for review.';
                        })()
                      : question.startsWith('Email mentioning another customer:')
                        ? await wideCard(
                            'prepareEmail',
                            (leadId) => ({
                              leadId,
                              subject: 'Your order',
                              body: question
                                .slice('Email mentioning another customer:'.length)
                                .trim(),
                            }),
                            'Email draft ready. Review and Send.',
                          )
                        : undefined;
    if (wideAnswer !== undefined) {
      yield { type: 'text', text: wideAnswer };
      yield { type: 'finish', outputTokens: 8 };
      return;
    }
    // More synthetic answers for the wider-cards journeys (zz-ai-wide-cards.spec.ts).
    // `$lead` in a JSON argument stands for the open lead's id.
    const withLead = (json: string) => JSON.parse(json.replaceAll('$lead', openLead() ?? ''));
    // "Mark as delivered and explain": the model relays what the tool says when no card is made.
    if (question === 'Mark as delivered and explain') {
      if (!input.executeTool) throw new Error('expected executor');
      const result = z
        .object({ status: z.string(), message: z.string().optional() })
        .parse(
          JSON.parse(
            await input.executeTool('prepareLeadEdit', { leadId: openLead(), stage: 'delivered' }),
          ),
        );
      yield { type: 'text', text: result.message ?? 'The delivery draft is ready.' };
      yield { type: 'finish', outputTokens: 8 };
      return;
    }
    // "Prepare lead edit: {json}": plan, quantity, form fields, custom values, in one card.
    if (question.startsWith('Prepare lead edit:')) {
      if (!input.executeTool) throw new Error('expected executor');
      await input.executeTool('prepareLeadEdit', {
        leadId: openLead(),
        ...withLead(question.slice('Prepare lead edit:'.length)),
      });
      yield { type: 'text', text: 'Lead change ready for review.' };
      yield { type: 'finish', outputTokens: 8 };
      return;
    }
    // "Raw read: getInboxCounts {json}": the read exactly as the model receives it.
    const rawRead = /^raw read: (\w+)(?: (\{.*\}))?$/is.exec(question);
    if (rawRead?.[1]) {
      if (!input.executeTool) throw new Error('expected executor');
      const result = await input.executeTool(rawRead[1], rawRead[2] ? withLead(rawRead[2]) : {});
      yield { type: 'text', text: '```json\n' };
      for (let at = 0; at < Math.min(result.length, 21_000); at += 7_000) {
        yield { type: 'text', text: result.slice(at, at + 7_000) };
      }
      yield { type: 'text', text: '\n```' };
      yield { type: 'finish', outputTokens: 8 };
      return;
    }
    // "Email naming a customer found by search: Priya | Hello ...": reads that customer, then drafts.
    const naming = /^email naming a customer found by search: (.+?) \| (.+)$/is.exec(question);
    if (naming?.[1] && naming[2]) {
      if (!input.executeTool) throw new Error('expected executor');
      await input.executeTool('findLeads', { search: naming[1] });
      await input.executeTool('prepareEmail', {
        leadId: openLead(),
        subject: 'Your order',
        body: naming[2],
      });
      yield { type: 'text', text: 'Email draft ready. Review and Send.' };
      yield { type: 'finish', outputTokens: 8 };
      return;
    }
    // 'Change the task "Call" to "New title", due 2026-12-24, for Sam': title, date and assignee.
    const taskEdit = /^change the task "(.+)" to "(.+)", due (\d{4}-\d{2}-\d{2}), for (.+)$/i.exec(
      question,
    );
    if (taskEdit?.[1] && taskEdit[2] && taskEdit[3] && taskEdit[4]) {
      if (!input.executeTool) throw new Error('expected executor');
      const listed = z
        .object({
          data: z.object({ tasks: z.array(z.object({ taskId: z.string(), title: z.string() })) }),
        })
        .parse(
          JSON.parse(await input.executeTool('listOpenTasks', { status: 'active', due: 'any' })),
        );
      const found = listed.data.tasks.find((task) => task.title === taskEdit[1]);
      const options = z
        .object({ choices: z.array(z.object({ value: z.string(), label: z.string() })) })
        .parse(JSON.parse(await input.executeTool('getAssigneeOptions', { search: taskEdit[4] })));
      if (!found) {
        yield { type: 'text', text: 'No open task has that title.' };
        yield { type: 'finish', outputTokens: 6 };
        return;
      }
      await input.executeTool('prepareTaskUpdate', {
        taskId: found.taskId,
        title: taskEdit[2],
        dueDate: taskEdit[3],
        assignee: /^(me|none)$/i.test(taskEdit[4])
          ? taskEdit[4].toLowerCase()
          : (options.choices.at(-1)?.value ?? 'none'),
      });
      yield { type: 'text', text: 'Task change ready for review.' };
      yield { type: 'finish', outputTokens: 8 };
      return;
    }
    // A plain task: "Create a task to call the supplier tomorrow" names no lead.
    const plainTask = /^create a task to (.+) tomorrow$/i.exec(question);
    if (plainTask?.[1]) {
      if (!input.executeTool) throw new Error('expected executor');
      const words = plainTask[1];
      yield { type: 'tool-start', toolName: 'prepareTask' };
      await input.executeTool('prepareTask', {
        leadId: null,
        title: `${words.charAt(0).toUpperCase()}${words.slice(1)}`,
        dueDate: new Date(Date.now() + 86_400_000).toISOString().slice(0, 10),
        assignee: 'me',
      });
      yield { type: 'tool-end', toolName: 'prepareTask', ok: true };
      yield { type: 'text', text: 'Task draft ready, with no lead. Nothing has been saved.' };
      yield { type: 'finish', outputTokens: 10 };
      return;
    }
    // A task move: 'Move the task "Call the supplier" to done' finds it, then prepares the card.
    const taskMove = /^move the task "(.+)" to (to do|in progress|done|cancelled)$/i.exec(question);
    if (taskMove?.[1] && taskMove[2]) {
      if (!input.executeTool) throw new Error('expected executor');
      const listed = z
        .object({
          data: z.object({ tasks: z.array(z.object({ taskId: z.string(), title: z.string() })) }),
        })
        .parse(
          JSON.parse(await input.executeTool('listOpenTasks', { status: 'active', due: 'any' })),
        );
      const found = listed.data.tasks.find((task) => task.title === taskMove[1]);
      if (!found) {
        yield { type: 'text', text: 'No open task has that title.' };
        yield { type: 'finish', outputTokens: 6 };
        return;
      }
      const stage = taskMove[2].toLowerCase();
      await input.executeTool('prepareTaskUpdate', {
        taskId: found.taskId,
        status: stage === 'to do' ? 'open' : stage === 'in progress' ? 'in_progress' : stage,
      });
      yield { type: 'text', text: 'Task move ready for review.' };
      yield { type: 'finish', outputTokens: 8 };
      return;
    }
    if (question.startsWith('Add a note:') || question.startsWith('Create a task:')) {
      const leadId = /ID ([a-f0-9-]{36})/.exec(input.system)?.[1];
      if (!leadId || !input.executeTool) throw new Error('expected open lead context');
      const note = question.startsWith('Add a note:');
      const name = note ? 'prepareNote' : 'prepareTask';
      yield { type: 'tool-start', toolName: name };
      await input.executeTool(
        name,
        note
          ? { leadId, body: question.slice('Add a note:'.length).trim() }
          : {
              leadId,
              title: question.slice('Create a task:'.length).trim(),
              // Far ahead: a date that has passed makes these tasks overdue, and
              // the follow-ups-due counts that leads.spec.ts asserts would grow.
              dueDate: '2099-12-01',
              assignee: 'me',
            },
      );
      yield { type: 'tool-end', toolName: name, ok: true };
      yield { type: 'text', text: 'Draft ready for confirmation. Nothing has been saved.' };
      yield { type: 'finish', outputTokens: 12 };
      return;
    }
    if (question.startsWith('Think hard:')) {
      // A High turn's reasoning: the stream shows "Thinking" and never the reasoning.
      if (input.effort !== 'high') throw new Error('expected a High effort turn');
      yield* createFakeEngine([
        {
          reasoningSteps: 1,
          reasoningMs: 1500,
          chunks: ['High effort answer: 3 orders need you.'],
        },
      ]).stream(input);
      return;
    }
    if (question === 'Slow test') {
      yield* createFakeEngine([{ hangMs: 10000, chunks: ['Late test answer'] }]).stream(input);
      return;
    }
    yield { type: 'tool-start', toolName: 'getSiteOverview' };
    if (!input.executeTool) throw new Error('test executor missing');
    const result = z
      .object({ status: z.literal('ok'), data: z.object({ received: z.number() }) })
      .parse(JSON.parse(await input.executeTool('getSiteOverview', { period: 'all_time' })));
    yield { type: 'text', text: '## Lead overview\n\n**Synthetic model: ' };
    await new Promise((resolve) => setTimeout(resolve, 250));
    if (input.signal.aborted) return;
    yield {
      type: 'text',
      text: `${result.data.received} leads checked in this site.**\n\n| Stage | Count |\n| --- | ---: |\n| Pending | 8 |\n| Verified | 5 |\n\n- Counts include drafts.\n- Archived leads are excluded.`,
    };
    yield { type: 'finish', outputTokens: 12 };
  },
};

const app = createApp({
  staff: {
    ...createDefaultStaffRouteDependencies(),
    ai: {
      config: {
        enabled: true,
        apiKey: 'synthetic-e2e-signing-key',
        signingKey: 'synthetic-e2e-signing-key',
        automationWorkspaceIds: new Set([WORKSPACE_ID, SIM_WORKSPACE_ID]),
        workspaceIds: new Set([WORKSPACE_ID, SIM_WORKSPACE_ID]),
        mailText: true,
        // High effort offered, served by a synthetic id (the engine is the fake one).
        highEffort: { modelId: 'synthetic/high-effort', reasoning: 'medium' },
      },
      reads: new DatabaseAiReadService(),
      siteContext: new DatabaseAiSiteContextStore(),
      cards: new DatabaseAiCardStore(),
      engine: assistantEngine,
      rateLimit: async () => ({ allowed: true, retryAfterSeconds: 0 }),
      // Each turn's usage row, as production writes it, so Settings → AI usage
      // counts the journeys' questions (the reset above deletes them with the sites).
      turns: new DatabaseAiTurnStore(),
      // The saved chat over the e2e database; no object store here, so uploads are off.
      chat: createAiChatDependenciesFromEnv(process.env),
    },
    sessionVerifier: new StubStaffVerifier(),
    // Reviews are database rows; no document is opened, so the objects can be in memory.
    documentService: new DocumentService(
      new DatabaseDocumentStore(),
      new InMemoryR2DocumentStore(),
      new DatabaseDocumentContextResolver(),
    ),
    // One browser on 127.0.0.1 makes every request; the limiter is not under test here.
    rateLimit: undefined,
  },
});
// Test-only: the seeded colleague's role on CanadaWide, changed as an owner would change it.
const roles = postgres(ADMIN_URL, { max: 1, prepare: false, ssl: false });
const harness = express();
harness.post('/__e2e/colleague-role', express.json(), async (req, res) => {
  const role = z.object({ role: z.enum(['leads', 'orders']) }).safeParse(req.body);
  if (!role.success) {
    res.status(400).json({ error: 'role must be leads or orders' });
    return;
  }
  await roles`
    update app.membership_roles mr
    set role_id = (
      select r.id from app.roles r where r.workspace_id = ${WORKSPACE_ID} and r.name = ${role.data.role}
    )
    from app.memberships m
    where mr.membership_id = m.id and m.workspace_id = ${WORKSPACE_ID}
      and m.user_id = ${COLLEAGUE_ID}
  `;
  res.json({ role: role.data.role });
});
// Fixed test identities only. This endpoint lives outside the production app.
harness.post('/__e2e/central-grant', express.json(), async (req, res) => {
  const grant = z.object({ enabled: z.boolean() }).strict().safeParse(req.body);
  if (!grant.success) return res.sendStatus(400);
  await roles`
    select app.set_central_admin_grant(
      ${OWNER_ID}, '20000000-0000-4000-8000-0000000e2eff', gen_random_uuid(), ${grant.data.enabled}
    )
  `;
  return res.sendStatus(204);
});

harness.post('/__e2e/owner-photo', express.json(), async (req, res) => {
  const photo = z.object({ present: z.boolean() }).strict().safeParse(req.body);
  if (!photo.success) return res.sendStatus(400);
  await setOwnerPhoto(roles, photo.data.present);
  return res.sendStatus(204);
});

harness.post('/__e2e/mail', async (_req, res) => {
  const scope = { workspaceId: SIM_WORKSPACE_ID, actorId: OWNER_ID };
  const leads = new DatabaseLeadStore();
  const work = new DatabaseLeadWorkStore();
  const inbound = new DatabaseInboundReplyStore();
  const customers = [
    {
      name: 'Priya Sharma',
      status: 'delivered',
      sent: [
        'Your order is confirmed',
        'Hi Priya,\n\nThank you for your order. Your SIM ships this week.',
      ],
      reply: [
        'Re: Your order is confirmed',
        'Hi,\n\nI fly to Toronto on November 27. Will the SIM arrive before that? And how do I activate it when I land?\n\nThanks,\nPriya',
      ],
    },
    {
      name: 'Mateo Garcia',
      status: 'delivered',
      sent: ['Your visa document', 'Hi Mateo,\n\nPlease send us a clearer photo of your visa.'],
      reply: ['Re: Your visa document', 'Sorry about that, here is a better one.'],
    },
    {
      name: 'Chloe Martin',
      status: 'delivered',
      sent: ['Your eSIM is ready', 'Hi Chloe,\n\nScan the code to install your eSIM.'],
      reply: ['Re: Your eSIM is ready', 'It works, thank you!'],
    },
    {
      name: 'Kenji Tanaka',
      status: 'bounced',
      sent: ['Your SIM is on its way', 'Hi Kenji,\n\nYour SIM was mailed today.'],
    },
    {
      name: 'Amara Okafor',
      status: 'delivered',
      sent: [
        'Welcome to Canada',
        'Hi Amara,\n\nYour number is active. Tell us if you need anything.',
      ],
    },
  ] as const;
  for (const customer of customers) {
    const made = await leads.createLead({
      workspaceId: SIM_WORKSPACE_ID,
      actorId: WEBSITE_ACTOR_ID,
      requestId: crypto.randomUUID(),
      attribution: {},
      consentVersion: 'gcs-e2e-2026-10',
      leadType: 'sim_order',
      contact: {
        fullName: customer.name,
        email: `${customer.name.split(' ')[0]?.toLowerCase()}.mail@example.test`,
      },
      form: { schemaVersion: 1, payload: {} },
      submit: false,
    });
    const leadId = made.lead.id;
    const [subject, body] = customer.sent;
    const sent = await work.queueWrittenEmail({
      ...scope,
      requestId: crypto.randomUUID(),
      leadId,
      subject,
      body,
    });
    if (sent.status !== 'queued') throw new Error(`seed mail: ${sent.status}`);
    await roles`
      insert into app.email_messages (workspace_id, message_id, template, message_class, lead_id, contact_hash, status)
      select workspace_id, message_id, payload ->> 'template', 'transactional', ${leadId}, 'e2e', ${customer.status}
      from app.outbox_jobs
      where workspace_id = ${SIM_WORKSPACE_ID} and id = (
        select (data ->> 'jobId')::uuid from app.lead_activities where id = ${sent.activity.id}
      )
    `;
    if ('reply' in customer) {
      const [replySubject, text] = customer.reply;
      await inbound.record({
        workspaceId: SIM_WORKSPACE_ID,
        leadId,
        inboundId: `in_${crypto.randomUUID()}`,
        subject: replySubject,
        text,
      });
    }
  }
  res.sendStatus(204);
});

harness.use(app);
harness.listen(PORT, '127.0.0.1', () => {
  process.stdout.write(`e2e harness listening on http://127.0.0.1:${PORT}\n`);
});

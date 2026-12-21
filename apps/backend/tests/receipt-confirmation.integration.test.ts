import { randomUUID } from 'node:crypto';

import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { CUSTOMER_EMAIL_JOB_TYPE, customerEmailJobPayloadSchema } from '@gt-sales/contracts';
import { createDatabaseClient, type DatabaseClient } from '@gt-sales/db';
import { applyMigrations } from '@gt-sales/db/migrations';
import { TEST_RUNTIME_PASSWORD } from '@gt-sales/db/test-helpers';

import { customerEmailEnvironmentFromEnv } from '../src/email/senders.js';
import { idempotencyKeyHash } from '../src/leads/idempotency.js';
import {
  FALLBACK_IMPORT_CONSENT_VERSION,
  queueReceiptConfirmations,
  receiptConfirmationDedupeKey,
} from '../src/leads/receipt-confirmation.js';
import { DatabaseLeadStore } from '../src/leads/store.js';
import { disposableTestDatabaseUrl, seedBuiltInFlow } from './support/flows.js';

const migrationUrl = disposableTestDatabaseUrl();
const databaseTest = migrationUrl ? describe : describe.skip;

// Distinct id range for the receipt confirmation tests (GCS-135).
const SITE = '1b000000-0000-4000-8000-000000001351';
const STAFF = '2b000000-0000-4000-8000-000000001351';
const CREDENTIAL = '2b000000-0000-4000-8000-000000001352';
const RUNNER = '2b000000-0000-4000-8000-000000001353';
const SECRET = 'ci-email-contact-hash-secret-0123456789';
const ENV: NodeJS.ProcessEnv = {
  EMAIL_PROVIDER: 'fake',
  NODE_ENV: 'test',
  EMAIL_CONTACT_HASH_SECRET: SECRET,
};

const internetForm = {
  planId: 'sk-1000',
  planLabel: '1Gbps',
  dateOfBirth: '1990-05-15',
  streetAddress: '1 Receipt St',
  city: 'Saskatoon',
  postalCode: 'S7K 1A1',
  consent: true as const,
  consentedAt: '2026-12-20T10:00:00.000Z',
};

databaseTest('the CRM sends a receipt submission its one confirmation', () => {
  let admin: ReturnType<typeof postgres>;
  let database: DatabaseClient;
  let leadStore: DatabaseLeadStore;
  const environment = customerEmailEnvironmentFromEnv(ENV);
  const run = (skippedLeads = new Set<string>()) =>
    queueReceiptConfirmations(
      { database, environment, skippedLeads },
      { authorizedWorkspaceIds: [SITE], actorId: RUNNER },
    );

  /** The confirmation jobs queued for a lead. */
  const jobs = async (leadId: string) =>
    admin<{ dedupe_key: string; payload: unknown }[]>`
      select dedupe_key, payload from app.outbox_jobs
      where workspace_id = ${SITE} and job_type = ${CUSTOMER_EMAIL_JOB_TYPE}
        and payload ->> 'leadId' = ${leadId}
    `;

  /** A lead as the fallback importer or an older intake stored it, with or without a receipt claim. */
  const storedLead = async (input: {
    leadType: 'internet' | 'mobility';
    key?: 'cw-receipt' | 'cw-lead';
    consentVersion?: string;
    fullName?: string;
  }): Promise<string> => {
    const id = randomUUID();
    await admin`
      insert into app.leads (
        id, workspace_id, lead_type, status, stage, consent_version, attribution, payload,
        full_name, email
      ) values (
        ${id}, ${SITE}, ${input.leadType}, 'submitted', 'new',
        ${input.consentVersion ?? FALLBACK_IMPORT_CONSENT_VERSION}, '{}'::jsonb,
        ${admin.json({ schemaVersion: 1, payload: { planLabel: '1Gbps' } })},
        ${input.fullName ?? 'Dana Receipt'}, ${`${id}@example.test`}
      )
    `;
    if (input.key) {
      await admin`
        insert into app.idempotency_keys (
          workspace_id, scope, key_hash, request_fingerprint, status, lead_id, completed_at
        ) values (
          ${SITE}, 'lead_submission', ${idempotencyKeyHash(`${input.key}:${id}`)},
          ${`sha256:${'2'.repeat(64)}`}, 'completed', ${id}, now()
        )
      `;
    }
    return id;
  };

  beforeAll(async () => {
    if (!migrationUrl) throw new Error('TEST_MIGRATION_DATABASE_URL is required');
    await applyMigrations({ connectionString: migrationUrl, ssl: false });
    admin = postgres(migrationUrl, { max: 1, prepare: false, ssl: false, onnotice: () => {} });
    await admin.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(745284914)`;
      await tx.unsafe(`ALTER ROLE app_runtime PASSWORD '${TEST_RUNTIME_PASSWORD}'`);
    });
    await admin`delete from app.outbox_jobs where workspace_id = ${SITE}`;
    await admin`delete from app.idempotency_keys where workspace_id = ${SITE}`;
    await admin`delete from app.workspaces where id = ${SITE}`;
    await admin`
      insert into app.workspaces (id, slug, name) values (${SITE}, 'receipt-confirmation-1351', 'Receipt Site')
    `;
    await admin`
      insert into app.workspace_email_settings (
        workspace_id, from_name, from_address, reply_to, logo_url, brand_color, footer_text,
        site_url, updated_by
      ) values (
        ${SITE}, 'Receipt Site', 'orders@receipt.example', null, null, '#123abc', '',
        'https://receipt.example', ${STAFF}
      )
    `;
    // The site's own copy, as CanadaWide's will be: no `{order number}`.
    await admin`
      insert into app.email_templates (workspace_id, key, subject, body, version, updated_by)
      values (${SITE}, 'order_received', 'We have your order',
        'Hi {first name},\n\nYour {plan} request is in.', 1, ${STAFF})
    `;
    // The built-in flow exists and is off, as CanadaWide's must be before activation.
    await seedBuiltInFlow(admin, {
      workspaceId: SITE,
      key: 'order_received',
      enabled: false,
      actorId: STAFF,
    });

    const runtimeUrl = new URL(migrationUrl);
    runtimeUrl.username = 'app_runtime';
    runtimeUrl.password = TEST_RUNTIME_PASSWORD;
    database = createDatabaseClient({
      connectionString: runtimeUrl.toString(),
      ssl: false,
      maxConnections: 4,
    });
    leadStore = new DatabaseLeadStore(database, environment);
  });

  afterAll(async () => {
    await database?.close();
    await admin?.end();
  });

  it('confirms a lead the intake saved under its receipt key once, and a retried pass sends nothing more', async () => {
    const leadId = randomUUID();
    const created = await leadStore.createLead({
      workspaceId: SITE,
      actorId: CREDENTIAL,
      requestId: randomUUID(),
      leadType: 'internet',
      leadId,
      consentVersion: 'ci',
      contact: { fullName: 'Nadia Khan', email: `${leadId}@example.test`, phone: '+16475550123' },
      form: { schemaVersion: 1, payload: internetForm },
      submit: true,
      idempotency: {
        keyHash: idempotencyKeyHash(`cw-receipt:${leadId}`),
        fingerprint: `sha256:${'3'.repeat(64)}`,
      },
    });
    expect(created.lead.id).toBe(leadId);
    // The flow is off, so the intake itself queued nothing.
    expect(await jobs(leadId)).toHaveLength(0);

    const first = await run();
    expect(first.queued).toBeGreaterThanOrEqual(1);
    const queued = await jobs(leadId);
    expect(queued).toHaveLength(1);
    expect(queued[0]!.dedupe_key).toBe(receiptConfirmationDedupeKey(leadId));
    const payload = customerEmailJobPayloadSchema.parse(queued[0]!.payload);
    expect(payload).toMatchObject({
      leadId,
      template: 'order_received',
      toAddress: `${leadId}@example.test`,
    });
    expect(payload.rendered.text).toContain('Hi Nadia');
    expect(payload.rendered.text).toContain('1Gbps');

    const [entry] = await admin<{ n: number }[]>`
      select count(*)::int as n from app.lead_activities
      where workspace_id = ${SITE} and lead_id = ${leadId} and data ->> 'event' = 'customer_emailed'
    `;
    expect(entry!.n).toBe(1);
    const [audit] = await admin<{ actor_label: string }[]>`
      select actor_label from app.audit_events
      where workspace_id = ${SITE} and entity_id = ${leadId} and action = 'lead.customer_emailed'
    `;
    expect(audit!.actor_label).toBe('receipt confirmation');

    await run();
    expect(await jobs(leadId)).toHaveLength(1);
  });

  it('confirms an internet lead the fallback importer brought in, without a browser retry', async () => {
    const leadId = await storedLead({ leadType: 'internet', key: 'cw-receipt' });
    await run();
    expect((await jobs(leadId)).map((job) => job.dedupe_key)).toEqual([
      receiptConfirmationDedupeKey(leadId),
    ]);
  });

  it('never confirms a legacy submission: the website still confirms those', async () => {
    const legacy = await storedLead({ leadType: 'internet', key: 'cw-lead', consentVersion: 'ci' });
    const unkeyed = await storedLead({ leadType: 'internet', consentVersion: 'ci' });
    await run();
    expect(await jobs(legacy)).toHaveLength(0);
    expect(await jobs(unkeyed)).toHaveLength(0);
  });

  it('confirms a direct mobility lead only after its identity step, and an imported one at once', async () => {
    const direct = await storedLead({
      leadType: 'mobility',
      key: 'cw-receipt',
      consentVersion: 'ci',
    });
    const imported = await storedLead({ leadType: 'mobility', key: 'cw-receipt' });
    await run();
    expect(await jobs(direct)).toHaveLength(0);
    expect(await jobs(imported)).toHaveLength(1);

    await admin`
      insert into app.lead_identities (
        workspace_id, lead_id, id_type, sin_sealed, sin_last3, date_of_birth,
        credit_check_consent_at, created_by
      ) values (
        ${SITE}, ${direct}, 'sin', 'v1:synthetic-sealed', '123', '1990-05-15', now(), ${CREDENTIAL}
      )
    `;
    await run();
    expect(await jobs(direct)).toHaveLength(1);
  });

  it('never sends a second mail when the built-in flow already confirmed the submission', async () => {
    const leadId = await storedLead({ leadType: 'internet', key: 'cw-receipt' });
    // What the order_received flow queues at submit, under the same key.
    await admin`
      insert into app.outbox_jobs (workspace_id, job_type, dedupe_key, payload)
      values (${SITE}, ${CUSTOMER_EMAIL_JOB_TYPE}, ${receiptConfirmationDedupeKey(leadId)},
        ${admin.json({ leadId, template: 'order_received' })})
    `;
    await run();
    expect(await jobs(leadId)).toHaveLength(1);
  });

  it('logs a lead it cannot confirm once, by reason and never by value, and leaves it for staff', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await admin`
        update app.email_templates set body = 'Hi {first name}, order {order number}.', version = 2
        where workspace_id = ${SITE} and key = 'order_received'
      `;
      const leadId = await storedLead({ leadType: 'internet', key: 'cw-receipt' });
      const skipped = new Set<string>();
      const first = await run(skipped);
      expect(first.skipped).toBe(1);
      expect(await jobs(leadId)).toHaveLength(0);
      const logged = warn.mock.calls.map((call) => String(call[0]));
      expect(logged.filter((line) => line.includes(leadId))).toHaveLength(1);
      expect(logged.join('\n')).not.toContain('@example.test');
      expect(logged.join('\n')).toContain('order number');

      const second = await run(skipped);
      expect(second.skipped).toBe(0);
      expect(warn.mock.calls.filter((call) => String(call[0]).includes(leadId))).toHaveLength(1);
    } finally {
      await admin`
        update app.email_templates set body = 'Hi {first name},\n\nYour {plan} request is in.', version = 3
        where workspace_id = ${SITE} and key = 'order_received'
      `;
      warn.mockRestore();
    }
  });

  it('queues nothing where the deployment cannot send mail', async () => {
    const leadId = await storedLead({ leadType: 'internet', key: 'cw-receipt' });
    const result = await queueReceiptConfirmations(
      { database, environment: customerEmailEnvironmentFromEnv({ NODE_ENV: 'test' }) },
      { authorizedWorkspaceIds: [SITE], actorId: RUNNER },
    );
    expect(result).toEqual({ queued: 0, skipped: 0 });
    expect(await jobs(leadId)).toHaveLength(0);
  });
});

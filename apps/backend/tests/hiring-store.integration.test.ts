import postgres from 'postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  CUSTOMER_EMAIL_JOB_TYPE,
  type CreateApplicationRequest,
  type CreateJobPostingRequest,
  type JobPosting,
  type ListJobApplicationsQuery,
} from '@gt-sales/contracts';
import { createDatabaseClient, type DatabaseClient } from '@gt-sales/db';
import { applyMigrations } from '@gt-sales/db/migrations';
import { getDisposableTestDatabaseUrl, TEST_RUNTIME_PASSWORD } from '@gt-sales/db/test-helpers';

import { customerEmailEnvironmentFromEnv } from '../src/email/senders.js';
import { DatabaseDocumentStore } from '../src/documents/store.js';
import { DatabaseHiringStore, type CreateJobOutcome } from '../src/hiring/store.js';

const migrationUrl = getDisposableTestDatabaseUrl();
const databaseTest = migrationUrl ? describe : describe.skip;

// Distinct id range for the hiring store tests.
const SITE = '1e000000-0000-4000-8000-000000000901';
const OTHER_SITE = '1e000000-0000-4000-8000-000000000902';
const OWNER = '2e000000-0000-4000-8000-000000000901';
const WEBSITE = '2e000000-0000-4000-8000-000000000909';
const REQUEST = '3e000000-0000-4000-8000-000000000901';
const MISSING = '7e000000-0000-4000-8000-000000000999';

const staff = { workspaceId: SITE, actorId: OWNER, requestId: REQUEST };
const site = { workspaceId: SITE, actorId: WEBSITE, requestId: REQUEST };
const otherSite = { workspaceId: OTHER_SITE, actorId: WEBSITE, requestId: REQUEST };

const ENV: NodeJS.ProcessEnv = {
  EMAIL_PROVIDER: 'fake',
  NODE_ENV: 'test',
  EMAIL_CONTACT_HASH_SECRET: 'ci-hiring-contact-hash-secret-0123456789',
};

const jobInput = (overrides: Partial<CreateJobPostingRequest> = {}): CreateJobPostingRequest => ({
  title: 'Cold Callers (Canadian Project)',
  slug: 'cold-caller',
  summary: 'Night-shift outbound sales for the Canadian market.',
  intro: 'Are you a confident communicator?',
  keyDetails: [{ label: 'Salary', value: 'BDT 16,000–30,000 + commissions' }],
  sections: [{ heading: 'Responsibilities', style: 'bullets', items: ['Make outbound calls'] }],
  closing: 'We want to hear from you!',
  voiceNote: 'required',
  voiceGuidelinesUrl: 'https://example.test/guidelines',
  screeningQuestion: 'Do you understand this is an on-site night shift?',
  employmentType: 'full_time',
  workMode: 'on_site',
  location: { locality: 'Aftab Nagar, Dhaka', region: 'Dhaka', country: 'BD' },
  salary: { min: 16000, max: 30000, currency: 'BDT', unit: 'month' },
  ...overrides,
});

const applyInput = (
  jobId: string | null,
  overrides: Partial<CreateApplicationRequest['answers']> = {},
  email = 'Rafi.Applicant@example.test',
): CreateApplicationRequest => ({
  jobId,
  contact: { fullName: 'Rafi Ahmed', email, phone: '+880 1712 345678' },
  answers: {
    availability: 'full_time',
    joinWhen: 'within_week',
    screeningAnswer: jobId === null ? null : 'yes',
    skills: 'Two years of telesales.',
    heardFrom: 'facebook',
    ...overrides,
  },
  consentVersion: 'careers-2026-12',
  screeningQuestion: jobId === null ? null : 'Do you understand this is an on-site night shift?',
});

function jobOf(outcome: CreateJobOutcome): JobPosting {
  if (outcome.kind !== 'created') throw new Error(`expected created, got ${outcome.kind}`);
  return outcome.job;
}

databaseTest('hiring store', () => {
  let admin: ReturnType<typeof postgres>;
  let database: DatabaseClient;
  let store: DatabaseHiringStore;

  /** An available file on an application, as a finalized upload leaves it. */
  const attach = async (applicationId: string, documentType: 'cv' | 'voice_note') => {
    const mime = documentType === 'cv' ? 'application/pdf' : 'audio/mpeg';
    await admin`
      insert into app.files (
        workspace_id, record_type, record_id, document_type, bucket, staging_key,
        object_key, declared_content_type, detected_mime, declared_size_bytes,
        size_bytes, checksum_sha256, status, uploaded_by, expires_at, finalized_at
      ) values (
        ${SITE}, 'job_application', ${applicationId}, ${documentType}, 'documents',
        ${`staging/${SITE}/${applicationId}-${documentType}`}, ${`candidate/${SITE}/${applicationId}-${documentType}`},
        ${mime}, ${mime}, 1000, 1000, ${'a'.repeat(64)}, 'available', ${WEBSITE},
        now() + interval '1 hour', now()
      )
    `;
  };

  const openJob = async (overrides: Partial<CreateJobPostingRequest> = {}) => {
    const job = jobOf(await store.createJob(staff, jobInput(overrides)));
    const opened = await store.updateJob(staff, job.id, { status: 'open', version: 1 }, new Date());
    if (opened.kind !== 'updated') throw new Error('job not opened');
    return opened.job;
  };

  /** Starts an application the way the website does: answering the job's current question. */
  const started = async (input: CreateApplicationRequest) => {
    const job = input.jobId ? await store.getJob(staff, input.jobId) : undefined;
    const outcome = await store.createApplication(
      site,
      { ...input, screeningQuestion: job ? job.screeningQuestion : null },
      new Date(),
    );
    if (outcome.kind !== 'created') throw new Error(`expected created, got ${outcome.kind}`);
    return outcome;
  };

  const page = async (filter: ListJobApplicationsQuery) => {
    const result = await store.listApplications(staff, filter);
    if (result === 'bad_cursor') throw new Error('unexpected bad cursor');
    return result;
  };

  beforeAll(async () => {
    if (!migrationUrl) throw new Error('TEST_MIGRATION_DATABASE_URL is required');
    await applyMigrations({ connectionString: migrationUrl, ssl: false });
    admin = postgres(migrationUrl, { max: 1, prepare: false, ssl: false, onnotice: () => {} });
    await admin.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(745284914)`;
      await tx.unsafe(`ALTER ROLE app_runtime PASSWORD '${TEST_RUNTIME_PASSWORD}'`);
    });
    const runtimeUrl = new URL(migrationUrl);
    runtimeUrl.username = 'app_runtime';
    runtimeUrl.password = TEST_RUNTIME_PASSWORD;
    database = createDatabaseClient({
      connectionString: runtimeUrl.toString(),
      ssl: false,
      maxConnections: 4,
    });
    store = new DatabaseHiringStore({ database, email: customerEmailEnvironmentFromEnv(ENV) });
  });

  beforeEach(async () => {
    await admin`delete from app.outbox_jobs where workspace_id in (${SITE}, ${OTHER_SITE})`;
    await admin`delete from app.workspaces where id in (${SITE}, ${OTHER_SITE})`;
    await admin`
      insert into app.workspaces (id, slug, name)
      values (${SITE}, 'hiring-901', 'Hiring Site'), (${OTHER_SITE}, 'hiring-902', 'Hiring Other')
    `;
    await admin`
      insert into app.workspace_email_settings (workspace_id, from_name, from_address, updated_by)
      values (${SITE}, 'Get Canada Sim', 'jobs@site.example', ${OWNER})
    `;
  });

  it('replays concurrent starts with one draft and the original grant expiry', async () => {
    const grant = 'gtag_' + 'a'.repeat(43);
    const input = applyInput(null);
    const first = new Date();
    const [a, b] = await Promise.all([
      store.createApplication(site, input, first, grant),
      store.createApplication(site, input, first, grant),
    ]);
    expect(a.kind).toBe('created');
    expect(b).toEqual(a);
    expect(
      await store.createApplication(site, input, new Date(first.getTime() + 1000), grant),
    ).toEqual(a);
    const rows = await admin`select id from app.job_applications where workspace_id = ${SITE}`;
    expect(rows).toHaveLength(1);
  });

  it('refuses final submission after the job closes during upload', async () => {
    const job = await openJob();
    const draft = await started(applyInput(job.id));
    await attach(draft.id, 'cv');
    await attach(draft.id, 'voice_note');
    await store.updateJob(staff, job.id, { status: 'closed', version: job.version }, new Date());
    expect(await store.submitApplication(site, draft.id, new Date())).toEqual({
      kind: 'job_not_open',
    });
  });

  afterAll(async () => {
    if (admin) {
      await admin`delete from app.outbox_jobs where workspace_id in (${SITE}, ${OTHER_SITE})`;
      await admin`delete from app.workspaces where id in (${SITE}, ${OTHER_SITE})`;
    }
    await database?.close();
    await admin?.end();
  });

  it('keeps drafts off the website, opens and closes jobs, and locks an opened slug', async () => {
    const draft = jobOf(await store.createJob(staff, jobInput()));
    expect(draft).toMatchObject({ status: 'draft', openedAt: null, position: 0, version: 1 });
    expect(await store.listOpenJobs(site)).toEqual([]);
    expect(await store.jobBySlug(site, 'cold-caller')).toBeUndefined();
    // A draft's slug may still change.
    const renamed = await store.updateJob(
      staff,
      draft.id,
      { slug: 'cold-callers', version: 1 },
      new Date(),
    );
    expect(renamed).toMatchObject({ kind: 'updated', job: { slug: 'cold-callers', version: 2 } });

    const opened = await store.updateJob(
      staff,
      draft.id,
      { status: 'open', version: 2 },
      new Date(),
    );
    if (opened.kind !== 'updated') throw new Error('not opened');
    expect(opened.job.openedAt).not.toBeNull();
    const listed = await store.listOpenJobs(site);
    expect(listed.map((job) => job.slug)).toEqual(['cold-callers']);
    expect(listed[0]).toMatchObject({
      keyDetails: [{ label: 'Salary', value: 'BDT 16,000–30,000 + commissions' }],
      location: { locality: 'Aftab Nagar, Dhaka', country: 'BD' },
      salary: { min: 16000, max: 30000, currency: 'BDT', unit: 'month' },
    });
    expect(await store.jobBySlug(site, 'cold-callers')).toMatchObject({ status: 'open' });
    // Another site sees nothing of it.
    expect(await store.listOpenJobs(otherSite)).toEqual([]);

    expect(
      await store.updateJob(staff, draft.id, { slug: 'other', version: 3 }, new Date()),
    ).toEqual({ kind: 'slug_locked' });
    expect(
      await store.updateJob(staff, draft.id, { status: 'draft', version: 3 }, new Date()),
    ).toEqual({ kind: 'invalid_status' });
    expect(
      await store.updateJob(staff, draft.id, { title: 'Stale', version: 1 }, new Date()),
    ).toEqual({ kind: 'version_conflict' });
    expect(await store.createJob(staff, jobInput({ slug: 'cold-callers' }))).toEqual({
      kind: 'slug_taken',
    });

    const closed = await store.updateJob(
      staff,
      draft.id,
      { status: 'closed', version: 3 },
      new Date(),
    );
    expect(closed).toMatchObject({ kind: 'updated', job: { status: 'closed' } });
    expect(await store.listOpenJobs(site)).toEqual([]);
    expect(await store.jobBySlug(site, 'cold-callers')).toEqual({
      status: 'closed',
      job: { slug: 'cold-callers', title: 'Cold Callers (Canadian Project)' },
    });

    const audits = await admin<{ action: string }[]>`
      select action from app.audit_events
      where workspace_id = ${SITE} and entity = 'job_posting' order by created_at, id
    `;
    expect(audits.map((row) => row.action)).toEqual([
      'job_posting.created',
      'job_posting.updated',
      'job_posting.opened',
      'job_posting.closed',
    ]);
  });

  it('takes an application through its files to one submit, one thank-you mail and the owner list', async () => {
    const job = await openJob();
    // The job asks a question: an answer is required, and a general one gives none.
    expect(
      await store.createApplication(
        site,
        applyInput(job.id, { screeningAnswer: null }),
        new Date(),
      ),
    ).toEqual({ kind: 'screening_mismatch' });
    expect(
      await store.createApplication(site, applyInput(null, { screeningAnswer: 'yes' }), new Date()),
    ).toEqual({ kind: 'screening_mismatch' });
    expect(await store.createApplication(site, applyInput(MISSING), new Date())).toEqual({
      kind: 'job_not_open',
    });

    const app = await started(applyInput(job.id, { screeningAnswer: 'no' }));
    expect(app.voiceNote).toBe('required');
    expect(app.grant).toMatch(/^gtag_[A-Za-z0-9_-]{43}$/);
    // Only the hash is stored.
    const [stored] = await admin<{ grantHash: string }[]>`
      select grant_hash as "grantHash" from app.job_applications where id = ${app.id}
    `;
    expect(stored?.grantHash).not.toContain(app.grant);

    expect(await store.verifyGrant(site, app.grant, new Date())).toEqual({
      id: app.id,
      status: 'draft',
      voiceNote: 'required',
    });
    expect(await store.verifyGrant(otherSite, app.grant, new Date())).toBeUndefined();
    expect(
      await store.verifyGrant(site, app.grant, new Date(Date.now() + 3 * 60 * 60 * 1000)),
    ).toBeUndefined();

    // A started application is not the owner's yet.
    expect(await store.listApplications(staff, {})).toEqual({ applications: [], nextCursor: null });
    expect(await store.getApplication(staff, app.id)).toBeUndefined();
    expect(await store.applicationExists(staff, app.id)).toBe(false);

    expect(await store.submitApplication(site, app.id, new Date())).toEqual({
      kind: 'incomplete',
      missing: ['cv', 'voice_note'],
    });
    await attach(app.id, 'cv');
    expect(await store.submitApplication(site, app.id, new Date())).toEqual({
      kind: 'incomplete',
      missing: ['voice_note'],
    });
    await attach(app.id, 'voice_note');
    const submitted = await store.submitApplication(site, app.id, new Date());
    expect(submitted).toMatchObject({ kind: 'submitted', replayed: false, emailQueued: true });
    // A replay (the website lost the first answer) reports the same mail, sends no second.
    expect(await store.submitApplication(site, app.id, new Date())).toMatchObject({
      kind: 'submitted',
      replayed: true,
      emailQueued: true,
    });

    const mails = await admin<{ dedupeKey: string; payload: Record<string, unknown> }[]>`
      select dedupe_key as "dedupeKey", payload from app.outbox_jobs
      where workspace_id = ${SITE} and job_type = ${CUSTOMER_EMAIL_JOB_TYPE}
    `;
    expect(mails).toHaveLength(1);
    expect(mails[0]?.dedupeKey).toBe(`application_received:${app.id}`);
    expect(mails[0]?.payload).toMatchObject({
      template: 'application_received',
      toAddress: 'Rafi.Applicant@example.test',
    });
    expect(JSON.stringify(mails[0]?.payload)).toContain('Cold Callers (Canadian Project)');
    expect(JSON.stringify(mails[0]?.payload)).toContain('Hi Rafi');

    const list = await store.listApplications(staff, {});
    if (list === 'bad_cursor') throw new Error('unexpected bad cursor');
    expect(list.nextCursor).toBeNull();
    expect(list.applications).toEqual([
      expect.objectContaining({
        id: app.id,
        jobId: job.id,
        jobTitle: 'Cold Callers (Canadian Project)',
        fullName: 'Rafi Ahmed',
        stage: 'new',
        flagged: true,
        hasVoiceNote: true,
      }),
    ]);
    expect((await page({ flagged: 'true' })).applications).toHaveLength(1);
    expect((await page({ job: 'general' })).applications).toEqual([]);
    expect((await page({ stage: 'hired' })).applications).toEqual([]);

    // The audit names the job, never the applicant.
    const audits = await admin<{ after: unknown }[]>`
      select after from app.audit_events
      where workspace_id = ${SITE} and action = 'job_application.submitted'
    `;
    expect(JSON.stringify(audits)).not.toContain('Rafi');
    expect(JSON.stringify(audits)).not.toContain('example.test');
  });

  it('links the same email across applications, moves stages and keeps notes', async () => {
    const job = await openJob({ voiceNote: 'off', screeningQuestion: null });
    const first = await started(applyInput(job.id, { screeningAnswer: null }));
    await attach(first.id, 'cv');
    await store.submitApplication(site, first.id, new Date());
    // A general application from the same person, the address in other case.
    const general = await started(applyInput(null, {}, 'rafi.applicant@EXAMPLE.test'));
    expect(general.voiceNote).toBe('optional');
    await attach(general.id, 'cv');
    expect(await store.submitApplication(site, general.id, new Date())).toMatchObject({
      kind: 'submitted',
    });

    expect(await store.applicationExists(staff, general.id)).toBe(true);
    expect(await store.applicationExists(staff, MISSING)).toBe(false);
    const detail = await store.getApplication(staff, general.id);
    expect(detail).toMatchObject({
      jobId: null,
      jobTitle: 'General application',
      flagged: false,
      hasVoiceNote: false,
      screeningQuestion: null,
      files: [expect.objectContaining({ documentType: 'cv', mediaType: 'application/pdf' })],
      alsoApplied: [expect.objectContaining({ id: first.id, jobTitle: job.title })],
    });

    expect(
      await store.updateStage(staff, general.id, { stage: 'shortlisted', version: 9 }),
    ).toEqual({ kind: 'version_conflict' });
    const moved = await store.updateStage(staff, general.id, { stage: 'shortlisted', version: 1 });
    expect(moved).toMatchObject({
      kind: 'updated',
      application: { stage: 'shortlisted', version: 2 },
    });
    const noted = await store.addNote(staff, general.id, 'Strong English on the call.');
    expect(noted?.notes).toEqual([
      expect.objectContaining({ body: 'Strong English on the call.', authorName: null }),
    ]);
    expect(await store.addNote(staff, MISSING, 'x')).toBeUndefined();
    expect((await store.listJobs(staff))[0]).toMatchObject({ id: job.id, applicationCount: 1 });
  });

  it('erases started applications left for two days with their files, keeping submitted ones', async () => {
    const job = await openJob({ voiceNote: 'optional', screeningQuestion: null });
    const abandoned = await started(applyInput(job.id, { screeningAnswer: null }));
    await attach(abandoned.id, 'cv');
    const kept = await started(applyInput(job.id, { screeningAnswer: null }, 'kept@example.test'));
    await attach(kept.id, 'cv');
    await store.submitApplication(site, kept.id, new Date());
    const fresh = await started(
      applyInput(job.id, { screeningAnswer: null }, 'fresh@example.test'),
    );
    await admin`
      update app.job_applications set created_at = now() - interval '3 days'
      where id in (${abandoned.id}, ${kept.id})
    `;

    expect(
      await store.eraseAbandonedDrafts({ workspaceId: SITE, actorId: OWNER, now: new Date() }),
    ).toEqual({ erased: 1, more: false, oldestRemainingAt: null });
    const left = await admin<{ id: string }[]>`
      select id from app.job_applications where workspace_id = ${SITE} order by created_at
    `;
    expect(left.map((row) => row.id).sort()).toEqual([kept.id, fresh.id].sort());
    const [file] = await admin<{ status: string }[]>`
      select status from app.files where record_id = ${abandoned.id}
    `;
    expect(file?.status).toBe('deleted');
    const queued = await admin<{ count: number }[]>`
      select count(*)::int as count from app.file_object_deletions
      where workspace_id = ${SITE} and file_id in (select id from app.files where record_id = ${abandoned.id})
    `;
    expect(queued[0]?.count).toBeGreaterThan(0);
  });
  it('refuses an answer to a question the job no longer asks, naming the current one', async () => {
    const job = await openJob();
    const stale = await store.createApplication(
      site,
      { ...applyInput(job.id, { screeningAnswer: 'no' }), screeningQuestion: 'An older question?' },
      new Date(),
    );
    expect(stale).toEqual({
      kind: 'screening_question_changed',
      question: 'Do you understand this is an on-site night shift?',
    });
    const none = await store.createApplication(
      site,
      { ...applyInput(job.id), screeningQuestion: null },
      new Date(),
    );
    expect(none.kind).toBe('screening_question_changed');
    const rows = await admin<{ count: number }[]>`
      select count(*)::int as count from app.job_applications where workspace_id = ${SITE}
    `;
    expect(rows[0]?.count).toBe(0);
  });

  it('pages the owner list oldest-last with a cursor, and refuses a forged one', async () => {
    const job = await openJob({ voiceNote: 'optional', screeningQuestion: null });
    const ids: string[] = [];
    const id = (n: number) => ids[n] ?? '';
    for (let n = 0; n < 3; n += 1) {
      const app = await started(
        applyInput(job.id, { screeningAnswer: null }, `page${n}@example.test`),
      );
      await attach(app.id, 'cv');
      await store.submitApplication(site, app.id, new Date());
      ids.push(app.id);
    }
    // Two of the three share a submit time, so the id breaks the tie.
    await admin`update app.job_applications set submitted_at = '2026-12-01T10:00:00Z' where id in (${id(0)}, ${id(1)})`;
    await admin`update app.job_applications set submitted_at = '2026-12-02T10:00:00Z' where id = ${id(2)}`;

    const seen: string[] = [];
    let cursor: string | undefined;
    for (let guard = 0; guard < 10; guard += 1) {
      const result = await store.listApplications(staff, { cursor }, 1);
      if (result === 'bad_cursor') throw new Error('unexpected bad cursor');
      seen.push(...result.applications.map((row) => row.id));
      if (!result.nextCursor) break;
      cursor = result.nextCursor;
    }
    expect(seen).toHaveLength(3);
    expect(new Set(seen).size).toBe(3);
    expect(seen[0]).toBe(ids[2]);
    expect(await store.listApplications(staff, { cursor: 'not-a-cursor' })).toBe('bad_cursor');
  });

  it('queues one rejection email even when two owners reject or reopen and reject again', async () => {
    const job = await openJob({ voiceNote: 'optional', screeningQuestion: null });
    const app = await started(applyInput(job.id, { screeningAnswer: null }));
    expect(await store.updateStage(staff, app.id, { stage: 'rejected', version: 1 })).toEqual({
      kind: 'not_found',
    });
    await attach(app.id, 'cv');
    await store.submitApplication(site, app.id, new Date());
    await store.updateStage(staff, app.id, { stage: 'shortlisted', version: 1 });

    const rejectionKey = `application_rejected:${app.id}`;
    const rejectionMail = () => admin<{ payload: Record<string, unknown> }[]>`
      select payload from app.outbox_jobs
      where workspace_id = ${SITE} and dedupe_key = ${rejectionKey}
    `;
    expect(await rejectionMail()).toHaveLength(0);
    const outcomes = await Promise.all([
      store.updateStage(staff, app.id, { stage: 'rejected', version: 2 }),
      store.updateStage(staff, app.id, { stage: 'rejected', version: 2 }),
    ]);
    expect(outcomes.map((outcome) => outcome.kind).sort()).toEqual(['updated', 'version_conflict']);

    await store.updateStage(staff, app.id, { stage: 'rejected', version: 3 });
    await store.updateStage(staff, app.id, { stage: 'shortlisted', version: 3 });
    await store.updateStage(staff, app.id, { stage: 'rejected', version: 4 });

    const mails = await rejectionMail();
    expect(mails).toHaveLength(1);
    expect(mails[0]?.payload).toMatchObject({
      template: 'application_rejected',
      toAddress: 'Rafi.Applicant@example.test',
      rendered: {
        subject: 'An update on your application',
        text: expect.stringContaining('we have decided to close it'),
      },
    });
    expect(await store.getApplication(staff, app.id)).toMatchObject({
      stage: 'rejected',
      version: 5,
    });
  });

  it('erases a submitted application on request: row, notes, files and unsent mail', async () => {
    const job = await openJob({ voiceNote: 'optional', screeningQuestion: null });
    const app = await started(applyInput(job.id, { screeningAnswer: null }, 'erase@example.test'));
    await attach(app.id, 'cv');
    await store.submitApplication(site, app.id, new Date());
    await store.addNote(staff, app.id, 'Strong English on the call.');
    await store.updateStage(staff, app.id, { stage: 'rejected', version: 1 });

    expect(await store.deleteApplication(staff, app.id, new Date())).toBe(true);
    expect(await store.deleteApplication(staff, app.id, new Date())).toBe(false);
    expect(await store.getApplication(staff, app.id)).toBeUndefined();
    const files = await admin<{ status: string }[]>`
      select status from app.files where record_id = ${app.id}
    `;
    expect(files.map((row) => row.status)).toEqual(['deleted']);
    const mail = await admin<{ status: string; payload: unknown }[]>`
      select status, payload from app.outbox_jobs
      where dedupe_key in (${`application_received:${app.id}`}, ${`application_rejected:${app.id}`})
      order by dedupe_key
    `;
    expect(mail).toEqual([
      { status: 'failed', payload: { template: 'application_received' } },
      { status: 'failed', payload: { template: 'application_rejected' } },
    ]);
    const notes = await admin<{ count: number }[]>`
      select count(*)::int as count from app.job_application_notes where application_id = ${app.id}
    `;
    expect(notes[0]?.count).toBe(0);
    // Another site's owner cannot erase it.
    const other = await started(applyInput(job.id, { screeningAnswer: null }, 'keep@example.test'));
    expect(
      await store.deleteApplication({ ...staff, workspaceId: OTHER_SITE }, other.id, new Date()),
    ).toBe(false);
  });

  it('drains expired drafts in batches, oldest first, reporting what is left', async () => {
    const job = await openJob({ voiceNote: 'optional', screeningQuestion: null });
    for (let n = 0; n < 3; n += 1) {
      await started(applyInput(job.id, { screeningAnswer: null }, `old${n}@example.test`));
    }
    await admin`
      update app.job_applications set created_at = now() - interval '4 days'
      where workspace_id = ${SITE}
    `;
    const first = await store.eraseAbandonedDrafts(
      { workspaceId: SITE, actorId: OWNER, now: new Date() },
      2,
    );
    expect(first.erased).toBe(2);
    expect(first.more).toBe(true);
    expect(first.oldestRemainingAt).toBeInstanceOf(Date);
    expect(
      await store.eraseAbandonedDrafts({ workspaceId: SITE, actorId: OWNER, now: new Date() }, 2),
    ).toEqual({ erased: 1, more: false, oldestRemainingAt: null });
  });
  it('never lets a file finalized after submit replace the submitted CV', async () => {
    const job = await openJob({ voiceNote: 'optional', screeningQuestion: null });
    const app = await started(applyInput(job.id, { screeningAnswer: null }, 'late@example.test'));
    await attach(app.id, 'cv');
    const documents = new DatabaseDocumentStore({
      withTenantTx: database.withTenantTx.bind(database),
    });
    // A second CV intent, uploaded and claimed while the form was still open.
    const [late] = await admin<{ id: string }[]>`
      insert into app.files (
        workspace_id, record_type, record_id, document_type, bucket, staging_key,
        candidate_key, declared_content_type, declared_size_bytes, status, uploaded_by,
        expires_at
      ) values (
        ${SITE}, 'job_application', ${app.id}, 'cv', 'documents',
        ${`staging/${SITE}/${app.id}-late`}, ${`candidate/${SITE}/${app.id}-late`},
        'application/pdf', 1000, 'verifying', ${WEBSITE}, now() + interval '1 hour'
      ) returning id
    `;
    await store.submitApplication(site, app.id, new Date());
    const result = await documents.attachVerified({
      workspaceId: SITE,
      actorId: WEBSITE,
      requestId: '3e000000-0000-4000-8000-000000000999',
      fileId: late?.id ?? '',
      candidateKey: `candidate/${SITE}/${app.id}-late`,
      objectKey: `candidate/${SITE}/${app.id}-late`,
      detectedMime: 'application/pdf',
      sizeBytes: 1000,
      checksumSha256: 'b'.repeat(64),
    });
    expect(result).toEqual({ status: 'parent_closed' });
    const current = await admin<{ status: string; checksum: string | null }[]>`
      select status, checksum_sha256 as checksum from app.files
      where record_id = ${app.id} and status = 'available'
    `;
    expect(current).toEqual([{ status: 'available', checksum: 'a'.repeat(64) }]);
  });
});

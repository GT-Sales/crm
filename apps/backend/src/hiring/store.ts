import { randomUUID } from 'node:crypto';

import { and, asc, desc, eq, inArray, isNull, lt, ne, sql } from 'drizzle-orm';
import {
  auditEvents,
  contextWorkspaceId,
  files,
  jobApplicationNotes,
  jobApplications,
  jobPostings,
  memberships,
  outboxJobs,
  uuidSql,
  withTenantTx,
  type DatabaseClient,
  type TenantTransaction,
} from '@gt-sales/db';
import {
  APPLICATION_EMAIL_TEMPLATES,
  CUSTOMER_EMAIL_JOB_TYPE,
  GENERAL_APPLICATION_TITLE,
  JOB_APPLICATION_LIST_LIMIT,
  JOB_POSTING_LIMIT,
  applicationAnswersSchema,
  documentMediaTypeSchema,
  jobApplicationDocumentTypeSchema,
  jobApplicationStageSchema,
  jobKeyDetailSchema,
  jobPostingSchema,
  jobSalarySchema,
  jobSectionSchema,
  type ApplicationAnswers,
  type ApplicationEmailTemplate,
  type CreateApplicationRequest,
  type CreateJobPostingRequest,
  type JobApplicationDetail,
  type JobApplicationFile,
  type JobApplicationStage,
  type JobApplicationSummary,
  type JobPosting,
  type JobVoiceNoteRule,
  type ListJobApplicationsQuery,
  type UpdateJobPostingRequest,
  type WebsiteJob,
} from '@gt-sales/contracts';
import { z } from 'zod';

import { enqueueDeletedFile } from '../documents/store.js';
import { composeCustomerEmail } from '../email/compose.js';
import type { CustomerEmailEnvironment } from '../email/senders.js';
import { generateApplicationGrant, hashApplicationGrant } from './token.js';

/**
 * Hiring (job posts and applications). Applications are not leads: they are
 * read only here, by the website's apply steps and the owner-only Hiring
 * routes. Audit rows carry ids, titles and stages, never an applicant's
 * name, email, phone or answers.
 */

/** How long the website may keep adding files to a started application. */
export const APPLICATION_GRANT_TTL_MS = 2 * 60 * 60 * 1000;
/** A started application never submitted is erased (with its files) after this. */
export const ABANDONED_APPLICATION_DAYS = 2;
/** Bounded per run so one daily tick never holds a long lock. */
export const ABANDONED_APPLICATION_BATCH = 500;

export interface HiringContext {
  workspaceId: string;
  actorId: string;
  requestId: string;
}

export type CreateJobOutcome =
  { kind: 'created'; job: JobPosting } | { kind: 'slug_taken' } | { kind: 'limit_reached' };

export type UpdateJobOutcome =
  | { kind: 'updated'; job: JobPosting }
  | { kind: 'not_found' }
  | { kind: 'version_conflict' }
  | { kind: 'slug_taken' }
  | { kind: 'slug_locked' }
  /** A job that was ever open cannot go back to draft: close it instead. */
  | { kind: 'invalid_status' };

export type WebsiteJobLookup =
  | { status: 'open'; job: WebsiteJob }
  | { status: 'closed'; job: { slug: string; title: string } }
  | undefined;

export type CreateApplicationOutcome =
  | {
      kind: 'created';
      id: string;
      grant: string;
      voiceNote: JobVoiceNoteRule;
      expiresAt: Date;
    }
  | { kind: 'application_expired' }
  | { kind: 'job_not_open' }
  /** The screening answer is missing for a job that asks, or given for one that does not. */
  | { kind: 'screening_mismatch' }
  /** The form showed another question than the job asks now: ask the current one. */
  | { kind: 'screening_question_changed'; question: string | null };

export type ApplicationGrantLookup =
  { id: string; status: 'draft' | 'submitted'; voiceNote: JobVoiceNoteRule } | undefined;

export type SubmitApplicationOutcome =
  | {
      kind: 'submitted';
      id: string;
      submittedAt: Date;
      replayed: boolean;
      /** The receipt is queued (or was, for a replay); false when no sender is saved. */
      emailQueued: boolean;
    }
  | { kind: 'job_not_open' }
  | { kind: 'incomplete'; missing: ('cv' | 'voice_note')[] }
  | { kind: 'not_found' };

export type StageOutcome =
  | { kind: 'updated'; application: JobApplicationDetail }
  | { kind: 'not_found' }
  | { kind: 'version_conflict' };

export interface HiringStore {
  // Website
  listOpenJobs(ctx: HiringContext): Promise<WebsiteJob[]>;
  jobBySlug(ctx: HiringContext, slug: string): Promise<WebsiteJobLookup>;
  createApplication(
    ctx: HiringContext,
    input: CreateApplicationRequest,
    now: Date,
    retryGrant?: string,
  ): Promise<CreateApplicationOutcome>;
  verifyGrant(ctx: HiringContext, token: string, now: Date): Promise<ApplicationGrantLookup>;
  submitApplication(
    ctx: HiringContext,
    applicationId: string,
    now: Date,
  ): Promise<SubmitApplicationOutcome>;
  // Staff
  listJobs(ctx: HiringContext): Promise<(JobPosting & { applicationCount: number })[]>;
  getJob(ctx: HiringContext, jobId: string): Promise<JobPosting | undefined>;
  createJob(ctx: HiringContext, input: CreateJobPostingRequest): Promise<CreateJobOutcome>;
  updateJob(
    ctx: HiringContext,
    jobId: string,
    input: UpdateJobPostingRequest,
    now: Date,
  ): Promise<UpdateJobOutcome>;
  listApplications(
    ctx: HiringContext,
    filter: ListJobApplicationsQuery,
  ): Promise<{ applications: JobApplicationSummary[]; nextCursor: string | null } | 'bad_cursor'>;
  /** Whether a submitted application has this id: one short read, for its files' links. */
  applicationExists(ctx: HiringContext, applicationId: string): Promise<boolean>;
  getApplication(
    ctx: HiringContext,
    applicationId: string,
  ): Promise<JobApplicationDetail | undefined>;
  updateStage(
    ctx: HiringContext,
    applicationId: string,
    input: { stage: JobApplicationStage; version: number },
  ): Promise<StageOutcome>;
  addNote(
    ctx: HiringContext,
    applicationId: string,
    body: string,
  ): Promise<JobApplicationDetail | undefined>;
  /** An applicant's erasure request: the application, its notes, files and mail. */
  deleteApplication(ctx: HiringContext, applicationId: string, now: Date): Promise<boolean>;
  // Retention
  eraseAbandonedDrafts(input: {
    workspaceId: string;
    actorId: string;
    now: Date;
  }): Promise<{ erased: number; more: boolean; oldestRemainingAt: Date | null }>;
}

type HiringDatabase = Pick<DatabaseClient, 'withTenantTx'>;
type JobRecord = typeof jobPostings.$inferSelect;
type ApplicationRecord = typeof jobApplications.$inferSelect;

const SLUG_INDEX = 'job_postings_workspace_slug_unique';

/** The stored blocks, each one parsed; an unparsable entry is left out rather than failing the page. */
function parsedList<T>(value: unknown, schema: z.ZodType<T>): T[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    const parsed = schema.safeParse(entry);
    return parsed.success ? [parsed.data] : [];
  });
}

function storedSalary(value: unknown) {
  const parsed = jobSalarySchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

function content(record: JobRecord) {
  return {
    title: record.title,
    slug: record.slug,
    summary: record.summary,
    intro: record.intro,
    keyDetails: parsedList(record.keyDetails, jobKeyDetailSchema),
    sections: parsedList(record.sections, jobSectionSchema),
    closing: record.closing,
    voiceNote: record.voiceNote,
    voiceGuidelinesUrl: record.voiceGuidelinesUrl,
    screeningQuestion: record.screeningQuestion,
    employmentType: record.employmentType,
    workMode: record.workMode,
    location: { locality: record.locality, region: record.region, country: record.country },
    salary: storedSalary(record.salary),
  };
}

function toJob(record: JobRecord): JobPosting {
  return jobPostingSchema.parse({
    ...content(record),
    id: record.id,
    status: record.status,
    position: record.position,
    version: record.version,
    openedAt: record.openedAt?.toISOString() ?? null,
    closedAt: record.closedAt?.toISOString() ?? null,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  });
}

function toWebsiteJob(record: JobRecord): WebsiteJob {
  const job = toJob(record);
  return {
    ...content(record),
    voiceNote: job.voiceNote,
    employmentType: job.employmentType,
    workMode: job.workMode,
    id: job.id,
    openedAt: (record.openedAt ?? record.createdAt).toISOString(),
    updatedAt: job.updatedAt,
  };
}

/** The columns a job's content is stored in. */
function contentColumns(input: Partial<CreateJobPostingRequest>) {
  return {
    ...(input.title !== undefined ? { title: input.title } : {}),
    ...(input.slug !== undefined ? { slug: input.slug } : {}),
    ...(input.summary !== undefined ? { summary: input.summary } : {}),
    ...(input.intro !== undefined ? { intro: input.intro } : {}),
    ...(input.keyDetails !== undefined ? { keyDetails: input.keyDetails } : {}),
    ...(input.sections !== undefined ? { sections: input.sections } : {}),
    ...(input.closing !== undefined ? { closing: input.closing } : {}),
    ...(input.voiceNote !== undefined ? { voiceNote: input.voiceNote } : {}),
    ...(input.voiceGuidelinesUrl !== undefined
      ? { voiceGuidelinesUrl: input.voiceGuidelinesUrl }
      : {}),
    ...(input.screeningQuestion !== undefined
      ? { screeningQuestion: input.screeningQuestion }
      : {}),
    ...(input.employmentType !== undefined ? { employmentType: input.employmentType } : {}),
    ...(input.workMode !== undefined ? { workMode: input.workMode } : {}),
    ...(input.location !== undefined
      ? {
          locality: input.location.locality,
          region: input.location.region,
          country: input.location.country,
        }
      : {}),
    ...(input.salary !== undefined ? { salary: input.salary } : {}),
  };
}

/** What the audit keeps of a job: everything (a job post is public, not personal). */
function auditJob(job: JobPosting) {
  return job;
}

function isSlugTaken(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 3; depth += 1) {
    if (typeof current !== 'object' || current === null) return false;
    if (
      'code' in current &&
      current.code === '23505' &&
      'constraint_name' in current &&
      current.constraint_name === SLUG_INDEX
    ) {
      return true;
    }
    current = 'cause' in current ? current.cause : undefined;
  }
  return false;
}

const applicantEmailKey = (template: ApplicationEmailTemplate, applicationId: string) =>
  `${template}:${applicationId}`;

/** A page boundary: the last row's submitted time and id, base64url-encoded. */
function writeCursor(at: Date, id: string): string {
  return Buffer.from(`${at.toISOString()}|${id}`).toString('base64url');
}

const cursorSchema = z.tuple([z.iso.datetime(), z.uuid()]);

/** The boundary a cursor names, or null when it is not one this list wrote. */
function readCursor(cursor: string): { at: string; id: string } | null {
  const parsed = cursorSchema.safeParse(
    Buffer.from(cursor, 'base64url').toString('utf8').split('|'),
  );
  return parsed.success ? { at: parsed.data[0], id: parsed.data[1] } : null;
}

async function lockSiteJobs(tx: TenantTransaction, workspaceId: string): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended('job_postings:' || ${workspaceId}::text, 0))`,
  );
}

function storedAnswers(value: unknown): ApplicationAnswers {
  const parsed = applicationAnswersSchema.safeParse(value);
  return parsed.success
    ? parsed.data
    : {
        availability: null,
        joinWhen: 'within_week',
        screeningAnswer: null,
        skills: '',
        heardFrom: 'other',
      };
}

function stageOf(value: string): JobApplicationStage {
  const parsed = jobApplicationStageSchema.safeParse(value);
  return parsed.success ? parsed.data : 'new';
}

function voiceRule(value: string): JobVoiceNoteRule {
  return value === 'required' || value === 'optional' ? value : 'off';
}

/**
 * The reads staff wait on below carry no bind parameters (`contextWorkspaceId`,
 * `uuidSql`, constants in the text): with prepared statements off, a statement
 * that has any takes two round trips to the database instead of one.
 */
const thisApplication = (applicationId: string) =>
  and(
    eq(jobApplications.workspaceId, contextWorkspaceId),
    eq(jobApplications.id, uuidSql(applicationId)),
    sql`${jobApplications.status} = 'submitted'`,
  );

/** An application's available files (not deleted, verified). */
async function availableFiles(
  tx: TenantTransaction,
  applicationIds: string[],
): Promise<(JobApplicationFile & { applicationId: string })[]> {
  if (applicationIds.length === 0) return [];
  const rows = await tx
    .select({
      id: files.id,
      applicationId: files.recordId,
      documentType: files.documentType,
      mediaType: files.detectedMime,
      sizeBytes: files.sizeBytes,
      finalizedAt: files.finalizedAt,
      createdAt: files.createdAt,
    })
    .from(files)
    .where(
      and(
        eq(files.workspaceId, contextWorkspaceId),
        sql`${files.recordType} = 'job_application'`,
        sql`${files.recordId} in (${sql.join(applicationIds.map(uuidSql), sql`, `)})`,
        sql`${files.status} = 'available'`,
        isNull(files.deletedAt),
      ),
    )
    .orderBy(desc(files.createdAt));
  return rows.flatMap((row) => {
    const documentType = jobApplicationDocumentTypeSchema.safeParse(row.documentType);
    const mediaType = documentMediaTypeSchema.safeParse(row.mediaType);
    if (!documentType.success || !mediaType.success) return [];
    return [
      {
        id: row.id,
        applicationId: row.applicationId,
        documentType: documentType.data,
        mediaType: mediaType.data,
        sizeBytes: row.sizeBytes ?? 0,
        uploadedAt: (row.finalizedAt ?? row.createdAt).toISOString(),
      },
    ];
  });
}

function toSummary(record: ApplicationRecord, hasVoiceNote: boolean): JobApplicationSummary {
  const answers = storedAnswers(record.answers);
  return {
    id: record.id,
    jobId: record.jobPostingId,
    jobTitle: record.jobTitle,
    fullName: record.fullName,
    email: record.email,
    phone: record.phone,
    stage: stageOf(record.stage),
    flagged: answers.screeningAnswer === 'no',
    hasVoiceNote,
    submittedAt: (record.submittedAt ?? record.createdAt).toISOString(),
    version: record.version,
  };
}

export class DatabaseHiringStore implements HiringStore {
  constructor(
    private readonly options: {
      /** The applicant's thank-you mail; without it nothing is mailed. */
      email?: CustomerEmailEnvironment;
      database?: HiringDatabase;
    } = {},
  ) {}

  private get database(): HiringDatabase {
    return this.options.database ?? { withTenantTx };
  }

  private tx<T>(
    ctx: { workspaceId: string; actorId: string },
    run: (tx: TenantTransaction) => Promise<T>,
  ) {
    return this.database.withTenantTx({ workspaceId: ctx.workspaceId, actorId: ctx.actorId }, run);
  }

  // ---- Website --------------------------------------------------------------

  async listOpenJobs(ctx: HiringContext): Promise<WebsiteJob[]> {
    return this.tx(ctx, async (tx) => {
      const rows = await tx
        .select()
        .from(jobPostings)
        .where(and(eq(jobPostings.workspaceId, ctx.workspaceId), eq(jobPostings.status, 'open')))
        .orderBy(asc(jobPostings.position), desc(jobPostings.openedAt));
      return rows.map(toWebsiteJob);
    });
  }

  async jobBySlug(ctx: HiringContext, slug: string): Promise<WebsiteJobLookup> {
    return this.tx(ctx, async (tx) => {
      const [row] = await tx
        .select()
        .from(jobPostings)
        .where(and(eq(jobPostings.workspaceId, ctx.workspaceId), eq(jobPostings.slug, slug)))
        .limit(1);
      if (!row || row.status === 'draft') return undefined;
      if (row.status === 'open') return { status: 'open' as const, job: toWebsiteJob(row) };
      return { status: 'closed' as const, job: { slug: row.slug, title: row.title } };
    });
  }

  async createApplication(
    ctx: HiringContext,
    input: CreateApplicationRequest,
    now: Date,
    retryGrant?: string,
  ): Promise<CreateApplicationOutcome> {
    return this.tx(ctx, async (tx) => {
      let job: { id: string; title: string; question: string | null; voice: JobVoiceNoteRule };
      if (input.jobId === null) {
        // A general application asks no question; its voice note is optional.
        job = { id: '', title: GENERAL_APPLICATION_TITLE, question: null, voice: 'optional' };
      } else {
        const [row] = await tx
          .select({
            id: jobPostings.id,
            title: jobPostings.title,
            question: jobPostings.screeningQuestion,
            voice: jobPostings.voiceNote,
          })
          .from(jobPostings)
          .where(
            and(
              eq(jobPostings.workspaceId, ctx.workspaceId),
              eq(jobPostings.id, input.jobId),
              eq(jobPostings.status, 'open'),
            ),
          )
          .limit(1);
        if (!row) return { kind: 'job_not_open' as const };
        job = { ...row, voice: voiceRule(row.voice) };
      }
      // The answer must be to the question the applicant saw: a job edited
      // while the form was open is asked again, never stored under the new one.
      if ((input.screeningQuestion ?? null) !== job.question) {
        return { kind: 'screening_question_changed' as const, question: job.question };
      }
      if ((job.question === null) !== (input.answers.screeningAnswer === null)) {
        return { kind: 'screening_mismatch' as const };
      }
      const grant = retryGrant
        ? { token: retryGrant, tokenHash: hashApplicationGrant(retryGrant) }
        : generateApplicationGrant();
      const expiresAt = new Date(now.getTime() + APPLICATION_GRANT_TTL_MS);
      const [row] = await tx
        .insert(jobApplications)
        .values({
          workspaceId: ctx.workspaceId,
          jobPostingId: input.jobId,
          jobTitle: job.title,
          screeningQuestion: job.question,
          voiceNote: job.voice,
          fullName: input.contact.fullName,
          email: input.contact.email.trim(),
          emailNormalized: input.contact.email.trim().toLowerCase(),
          phone: input.contact.phone,
          answers: input.answers,
          consentVersion: input.consentVersion,
          grantHash: grant.tokenHash,
          grantExpiresAt: expiresAt,
          createdBy: ctx.actorId,
        })
        .onConflictDoNothing({
          target: jobApplications.grantHash,
          where: sql`grant_hash is not null`,
        })
        .returning({ id: jobApplications.id });
      if (!row) {
        if (!retryGrant) throw new Error('application insert did not return a row');
        const [existing] = await tx
          .select()
          .from(jobApplications)
          .where(
            and(
              eq(jobApplications.workspaceId, ctx.workspaceId),
              eq(jobApplications.createdBy, ctx.actorId),
              eq(jobApplications.grantHash, grant.tokenHash),
            ),
          )
          .limit(1);
        if (!existing?.grantExpiresAt || existing.grantExpiresAt <= now)
          return { kind: 'application_expired' as const };
        return {
          kind: 'created' as const,
          id: existing.id,
          grant: grant.token,
          voiceNote: voiceRule(existing.voiceNote),
          expiresAt: existing.grantExpiresAt,
        };
      }
      return {
        kind: 'created' as const,
        id: row.id,
        grant: grant.token,
        voiceNote: job.voice,
        expiresAt,
      };
    });
  }

  async verifyGrant(ctx: HiringContext, token: string, now: Date): Promise<ApplicationGrantLookup> {
    return this.tx(ctx, async (tx) => {
      const [row] = await tx
        .select({
          id: jobApplications.id,
          status: jobApplications.status,
          voiceNote: jobApplications.voiceNote,
          expiresAt: jobApplications.grantExpiresAt,
        })
        .from(jobApplications)
        .where(
          and(
            eq(jobApplications.workspaceId, ctx.workspaceId),
            eq(jobApplications.grantHash, hashApplicationGrant(token)),
          ),
        )
        .limit(1);
      if (!row || !row.expiresAt || row.expiresAt.getTime() <= now.getTime()) return undefined;
      return {
        id: row.id,
        status: row.status === 'submitted' ? 'submitted' : 'draft',
        voiceNote: voiceRule(row.voiceNote),
      };
    });
  }

  async submitApplication(
    ctx: HiringContext,
    applicationId: string,
    now: Date,
  ): Promise<SubmitApplicationOutcome> {
    return this.tx(ctx, async (tx) => {
      const [row] = await tx
        .select()
        .from(jobApplications)
        .where(
          and(
            eq(jobApplications.workspaceId, ctx.workspaceId),
            eq(jobApplications.id, applicationId),
          ),
        )
        .limit(1)
        .for('update');
      if (!row) return { kind: 'not_found' as const };
      if (row.status === 'submitted' && row.submittedAt) {
        const [mail] = await tx
          .select({ id: outboxJobs.id })
          .from(outboxJobs)
          .where(
            and(
              eq(outboxJobs.workspaceId, ctx.workspaceId),
              eq(outboxJobs.jobType, CUSTOMER_EMAIL_JOB_TYPE),
              eq(outboxJobs.dedupeKey, applicantEmailKey('application_received', row.id)),
            ),
          )
          .limit(1);
        return {
          kind: 'submitted' as const,
          id: row.id,
          submittedAt: row.submittedAt,
          replayed: true,
          emailQueued: mail !== undefined,
        };
      }
      if (row.jobPostingId) {
        const [open] = await tx
          .select({ id: jobPostings.id })
          .from(jobPostings)
          .where(
            and(
              eq(jobPostings.workspaceId, ctx.workspaceId),
              eq(jobPostings.id, row.jobPostingId),
              eq(jobPostings.status, 'open'),
            ),
          )
          .for('share');
        if (!open) return { kind: 'job_not_open' as const };
      }
      const present = new Set(
        (await availableFiles(tx, [row.id])).map((file) => file.documentType),
      );
      const missing: ('cv' | 'voice_note')[] = [];
      if (!present.has('cv')) missing.push('cv');
      if (row.voiceNote === 'required' && !present.has('voice_note')) missing.push('voice_note');
      if (missing.length > 0) return { kind: 'incomplete' as const, missing };

      await tx
        .update(jobApplications)
        .set({ status: 'submitted', submittedAt: now, updatedAt: now })
        .where(
          and(eq(jobApplications.workspaceId, ctx.workspaceId), eq(jobApplications.id, row.id)),
        );
      await tx.insert(auditEvents).values({
        workspaceId: ctx.workspaceId,
        actorId: ctx.actorId,
        actorLabel: 'website',
        action: 'job_application.submitted',
        entity: 'job_application',
        entityId: row.id,
        requestId: ctx.requestId,
        after: { jobPostingId: row.jobPostingId, jobTitle: row.jobTitle },
      });
      const emailQueued = await this.queueApplicantEmail(tx, ctx, row, 'application_received');
      return {
        kind: 'submitted' as const,
        id: row.id,
        submittedAt: now,
        replayed: false,
        emailQueued,
      };
    });
  }

  /**
   * Queue one email of each kind per application, in the same transaction as
   * the submission or stage change. A site without a sender can still hire.
   */
  private async queueApplicantEmail(
    tx: TenantTransaction,
    ctx: HiringContext,
    row: Pick<ApplicationRecord, 'id' | 'fullName' | 'email' | 'jobTitle'>,
    template: ApplicationEmailTemplate,
  ): Promise<boolean> {
    const environment = this.options.email;
    if (!environment) return false;
    const firstName = row.fullName.trim().split(/\s+/)[0] ?? row.fullName;
    const composed = await composeCustomerEmail(tx, environment, {
      workspaceId: ctx.workspaceId,
      template,
      recipient: {
        kind: 'job_application',
        toAddress: row.email,
        firstName,
        jobTitle: row.jobTitle,
      },
    });
    if (composed.kind !== 'ready') {
      console.warn(
        JSON.stringify({
          event: 'application_email_skipped',
          template,
          workspaceId: ctx.workspaceId,
          reason: composed.reason,
        }),
      );
      return false;
    }
    await tx
      .insert(outboxJobs)
      .values({
        workspaceId: ctx.workspaceId,
        jobType: CUSTOMER_EMAIL_JOB_TYPE,
        dedupeKey: applicantEmailKey(template, row.id),
        payload: composed.payload,
      })
      .onConflictDoNothing({
        target: [outboxJobs.workspaceId, outboxJobs.jobType, outboxJobs.dedupeKey],
      });
    return true;
  }

  // ---- Staff: job posts -----------------------------------------------------

  async listJobs(ctx: HiringContext): Promise<(JobPosting & { applicationCount: number })[]> {
    return this.tx(ctx, async (tx) => {
      const rows = await tx
        .select()
        .from(jobPostings)
        .where(eq(jobPostings.workspaceId, ctx.workspaceId))
        .orderBy(asc(jobPostings.position), desc(jobPostings.createdAt));
      const counts = await tx
        .select({ jobId: jobApplications.jobPostingId, count: sql<number>`count(*)::int` })
        .from(jobApplications)
        .where(
          and(
            eq(jobApplications.workspaceId, ctx.workspaceId),
            eq(jobApplications.status, 'submitted'),
          ),
        )
        .groupBy(jobApplications.jobPostingId);
      const countOf = new Map(counts.map((row) => [row.jobId, row.count]));
      return rows.map((row) => ({ ...toJob(row), applicationCount: countOf.get(row.id) ?? 0 }));
    });
  }

  async getJob(ctx: HiringContext, jobId: string): Promise<JobPosting | undefined> {
    return this.tx(ctx, async (tx) => {
      const [row] = await tx
        .select()
        .from(jobPostings)
        .where(and(eq(jobPostings.workspaceId, ctx.workspaceId), eq(jobPostings.id, jobId)))
        .limit(1);
      return row ? toJob(row) : undefined;
    });
  }

  async createJob(ctx: HiringContext, input: CreateJobPostingRequest): Promise<CreateJobOutcome> {
    try {
      return await this.tx(ctx, async (tx) => {
        await lockSiteJobs(tx, ctx.workspaceId);
        const [stats] = await tx
          .select({
            count: sql<number>`count(*)::int`,
            next: sql<number>`coalesce(max(${jobPostings.position}) + 1, 0)::int`,
          })
          .from(jobPostings)
          .where(eq(jobPostings.workspaceId, ctx.workspaceId));
        if ((stats?.count ?? 0) >= JOB_POSTING_LIMIT) return { kind: 'limit_reached' as const };
        const [row] = await tx
          .insert(jobPostings)
          .values({
            workspaceId: ctx.workspaceId,
            title: input.title,
            slug: input.slug,
            employmentType: input.employmentType,
            workMode: input.workMode,
            locality: input.location.locality,
            country: input.location.country,
            ...contentColumns(input),
            status: 'draft',
            position: stats?.next ?? 0,
            createdBy: ctx.actorId,
            updatedBy: ctx.actorId,
          })
          .returning();
        if (!row) throw new Error('job insert did not return a row');
        const job = toJob(row);
        await tx.insert(auditEvents).values({
          workspaceId: ctx.workspaceId,
          actorId: ctx.actorId,
          actorLabel: 'staff actor',
          action: 'job_posting.created',
          entity: 'job_posting',
          entityId: job.id,
          requestId: ctx.requestId,
          after: auditJob(job),
        });
        return { kind: 'created' as const, job };
      });
    } catch (error) {
      if (isSlugTaken(error)) return { kind: 'slug_taken' };
      throw error;
    }
  }

  async updateJob(
    ctx: HiringContext,
    jobId: string,
    input: UpdateJobPostingRequest,
    now: Date,
  ): Promise<UpdateJobOutcome> {
    try {
      return await this.tx(ctx, async (tx) => {
        await lockSiteJobs(tx, ctx.workspaceId);
        const [row] = await tx
          .select()
          .from(jobPostings)
          .where(and(eq(jobPostings.workspaceId, ctx.workspaceId), eq(jobPostings.id, jobId)))
          .limit(1);
        if (!row) return { kind: 'not_found' as const };
        if (row.version !== input.version) return { kind: 'version_conflict' as const };
        // A shared link must keep working: once opened, the slug stays.
        if (input.slug !== undefined && input.slug !== row.slug && row.openedAt !== null) {
          return { kind: 'slug_locked' as const };
        }
        if (input.status === 'draft' && row.openedAt !== null) {
          return { kind: 'invalid_status' as const };
        }
        const status = input.status ?? row.status;
        const opening = status === 'open' && row.status !== 'open';
        const closing = status === 'closed' && row.status !== 'closed';
        const before = toJob(row);
        const [updated] = await tx
          .update(jobPostings)
          .set({
            ...contentColumns(input),
            status,
            ...(input.position !== undefined ? { position: input.position } : {}),
            // Reopened: posted again today, as Google reads `datePosted`.
            ...(opening ? { openedAt: now, closedAt: null } : {}),
            ...(closing ? { closedAt: now } : {}),
            version: row.version + 1,
            updatedBy: ctx.actorId,
            updatedAt: now,
          })
          .where(and(eq(jobPostings.workspaceId, ctx.workspaceId), eq(jobPostings.id, jobId)))
          .returning();
        if (!updated) throw new Error('job update did not return a row');
        const job = toJob(updated);
        await tx.insert(auditEvents).values({
          workspaceId: ctx.workspaceId,
          actorId: ctx.actorId,
          actorLabel: 'staff actor',
          action: opening
            ? 'job_posting.opened'
            : closing
              ? 'job_posting.closed'
              : 'job_posting.updated',
          entity: 'job_posting',
          entityId: job.id,
          requestId: ctx.requestId,
          before: auditJob(before),
          after: auditJob(job),
        });
        return { kind: 'updated' as const, job };
      });
    } catch (error) {
      if (isSlugTaken(error)) return { kind: 'slug_taken' };
      throw error;
    }
  }

  // ---- Staff: applications --------------------------------------------------

  async listApplications(
    ctx: HiringContext,
    filter: ListJobApplicationsQuery,
    pageSize: number = JOB_APPLICATION_LIST_LIMIT,
  ): Promise<{ applications: JobApplicationSummary[]; nextCursor: string | null } | 'bad_cursor'> {
    const after = filter.cursor === undefined ? undefined : readCursor(filter.cursor);
    if (after === null) return 'bad_cursor';
    return this.tx(ctx, async (tx) => {
      const conditions = [
        eq(jobApplications.workspaceId, ctx.workspaceId),
        eq(jobApplications.status, 'submitted'),
      ];
      if (filter.job === 'general') conditions.push(isNull(jobApplications.jobPostingId));
      else if (filter.job !== undefined)
        conditions.push(eq(jobApplications.jobPostingId, filter.job));
      if (filter.stage !== undefined) conditions.push(eq(jobApplications.stage, filter.stage));
      if (filter.flagged === 'true') {
        conditions.push(sql`${jobApplications.answers}->>'screeningAnswer' = 'no'`);
      }
      // Keyset paging on the list's own order, so a page never skips or repeats a
      // row. Both sides are cut to milliseconds: the cursor carries a JS date.
      const at = sql`date_trunc('milliseconds', ${jobApplications.submittedAt})`;
      if (after !== undefined) {
        conditions.push(
          sql`(${at}, ${jobApplications.id}) < (${after.at}::timestamptz, ${after.id}::uuid)`,
        );
      }
      const rows = await tx
        .select()
        .from(jobApplications)
        .where(and(...conditions))
        .orderBy(desc(at), desc(jobApplications.id))
        .limit(pageSize + 1);
      const shown = rows.slice(0, pageSize);
      const voice = new Set(
        (
          await availableFiles(
            tx,
            shown.map((row) => row.id),
          )
        )
          .filter((file) => file.documentType === 'voice_note')
          .map((file) => file.applicationId),
      );
      const last = shown.at(-1);
      return {
        applications: shown.map((row) => toSummary(row, voice.has(row.id))),
        nextCursor:
          rows.length > pageSize && last?.submittedAt
            ? writeCursor(last.submittedAt, last.id)
            : null,
      };
    });
  }

  async getApplication(
    ctx: HiringContext,
    applicationId: string,
  ): Promise<JobApplicationDetail | undefined> {
    return this.tx(ctx, (tx) => this.detail(tx, applicationId));
  }

  async applicationExists(ctx: HiringContext, applicationId: string): Promise<boolean> {
    return this.tx(ctx, (tx) => this.exists(tx, applicationId));
  }

  private async exists(tx: TenantTransaction, applicationId: string): Promise<boolean> {
    const rows = await tx
      .select({ id: jobApplications.id })
      .from(jobApplications)
      .where(thisApplication(applicationId));
    return rows.length > 0;
  }

  private async detail(
    tx: TenantTransaction,
    applicationId: string,
  ): Promise<JobApplicationDetail | undefined> {
    const [row] = await tx.select().from(jobApplications).where(thisApplication(applicationId));
    if (!row) return undefined;
    const fileRows = await availableFiles(tx, [row.id]);
    const notes = await tx
      .select({
        id: jobApplicationNotes.id,
        body: jobApplicationNotes.body,
        authorName: memberships.displayName,
        createdAt: jobApplicationNotes.createdAt,
      })
      .from(jobApplicationNotes)
      .leftJoin(
        memberships,
        and(
          eq(memberships.workspaceId, jobApplicationNotes.workspaceId),
          eq(memberships.userId, jobApplicationNotes.authorId),
        ),
      )
      .where(
        and(
          eq(jobApplicationNotes.workspaceId, contextWorkspaceId),
          eq(jobApplicationNotes.applicationId, uuidSql(row.id)),
        ),
      )
      .orderBy(desc(jobApplicationNotes.createdAt));
    const others = await tx
      .select({
        id: jobApplications.id,
        jobTitle: jobApplications.jobTitle,
        stage: jobApplications.stage,
        submittedAt: jobApplications.submittedAt,
      })
      .from(jobApplications)
      .where(
        and(
          eq(jobApplications.workspaceId, contextWorkspaceId),
          // This application's own address, read in the statement: the address
          // itself could only travel as a bind parameter.
          sql`${jobApplications.emailNormalized} = (
            select mine.email_normalized from app.job_applications mine
            where mine.workspace_id = ${contextWorkspaceId} and mine.id = ${uuidSql(row.id)}
          )`,
          sql`${jobApplications.status} = 'submitted'`,
          ne(jobApplications.id, uuidSql(row.id)),
        ),
      )
      .orderBy(desc(jobApplications.submittedAt));
    const answers = storedAnswers(row.answers);
    return {
      ...toSummary(
        row,
        fileRows.some((file) => file.documentType === 'voice_note'),
      ),
      answers,
      screeningQuestion: row.screeningQuestion,
      consentVersion: row.consentVersion,
      files: fileRows.map(({ applicationId: _applicationId, ...file }) => file),
      notes: notes.map((note) => ({
        id: note.id,
        body: note.body,
        authorName: note.authorName,
        createdAt: note.createdAt.toISOString(),
      })),
      alsoApplied: others.slice(0, 20).map((other) => ({
        id: other.id,
        jobTitle: other.jobTitle,
        stage: stageOf(other.stage),
        submittedAt: (other.submittedAt ?? new Date(0)).toISOString(),
      })),
    };
  }

  async updateStage(
    ctx: HiringContext,
    applicationId: string,
    input: { stage: JobApplicationStage; version: number },
  ): Promise<StageOutcome> {
    return this.tx(ctx, async (tx) => {
      const [row] = await tx
        .select({
          id: jobApplications.id,
          email: jobApplications.email,
          fullName: jobApplications.fullName,
          jobTitle: jobApplications.jobTitle,
          version: jobApplications.version,
          stage: jobApplications.stage,
        })
        .from(jobApplications)
        .where(thisApplication(applicationId))
        .for('update');
      if (!row) return { kind: 'not_found' as const };
      if (row.version !== input.version) return { kind: 'version_conflict' as const };
      if (row.stage !== input.stage) {
        await tx
          .update(jobApplications)
          .set({ stage: input.stage, version: row.version + 1, updatedAt: new Date() })
          .where(
            and(
              eq(jobApplications.workspaceId, ctx.workspaceId),
              eq(jobApplications.id, applicationId),
            ),
          );
        await tx.insert(auditEvents).values({
          workspaceId: ctx.workspaceId,
          actorId: ctx.actorId,
          actorLabel: 'staff actor',
          action: 'job_application.stage_changed',
          entity: 'job_application',
          entityId: applicationId,
          requestId: ctx.requestId,
          before: { stage: row.stage },
          after: { stage: input.stage },
        });
        if (input.stage === 'rejected') {
          await this.queueApplicantEmail(tx, ctx, row, 'application_rejected');
        }
      }
      const application = await this.detail(tx, applicationId);
      if (!application) throw new Error('application vanished in its own transaction');
      return { kind: 'updated' as const, application };
    });
  }

  async addNote(
    ctx: HiringContext,
    applicationId: string,
    body: string,
  ): Promise<JobApplicationDetail | undefined> {
    return this.tx(ctx, async (tx) => {
      if (!(await this.exists(tx, applicationId))) return undefined;
      const [note] = await tx
        .insert(jobApplicationNotes)
        .values({
          workspaceId: ctx.workspaceId,
          applicationId,
          body,
          authorId: ctx.actorId,
        })
        .returning({ id: jobApplicationNotes.id });
      await tx.insert(auditEvents).values({
        workspaceId: ctx.workspaceId,
        actorId: ctx.actorId,
        actorLabel: 'staff actor',
        action: 'job_application.note_added',
        entity: 'job_application',
        entityId: applicationId,
        requestId: ctx.requestId,
        after: { noteId: note?.id ?? null },
      });
      return this.detail(tx, applicationId);
    });
  }

  /**
   * An applicant asked to be deleted: the application row (its notes go with
   * it), every file tombstoned with its objects queued for deletion, and the
   * unsent applicant mail cancelled and stripped of the address. The audit row keeps the
   * id only. Backups age out on their own schedule (docs/RUNBOOKS/careers.md).
   */
  async deleteApplication(ctx: HiringContext, applicationId: string, now: Date): Promise<boolean> {
    return this.tx(ctx, async (tx) => {
      const [row] = await tx
        .select({ id: jobApplications.id })
        .from(jobApplications)
        .where(
          and(
            eq(jobApplications.workspaceId, ctx.workspaceId),
            eq(jobApplications.id, applicationId),
          ),
        )
        .limit(1)
        .for('update');
      if (!row) return false;
      const attached = await tx
        .select({
          id: files.id,
          bucket: files.bucket,
          stagingKey: files.stagingKey,
          candidateKey: files.candidateKey,
          objectKey: files.objectKey,
          expiresAt: files.expiresAt,
        })
        .from(files)
        .where(
          and(
            eq(files.workspaceId, ctx.workspaceId),
            eq(files.recordType, 'job_application'),
            eq(files.recordId, row.id),
          ),
        );
      await tx
        .update(files)
        .set({ status: 'deleted', deletedAt: now, updatedAt: now })
        .where(
          and(
            eq(files.workspaceId, ctx.workspaceId),
            eq(files.recordType, 'job_application'),
            eq(files.recordId, row.id),
            ne(files.status, 'deleted'),
          ),
        );
      for (const file of attached) await enqueueDeletedFile(tx, ctx.workspaceId, file);
      // Unsent applicant mail is cancelled and its personal data removed.
      // One being sent right now finishes and is stripped when it completes.
      await tx
        .update(outboxJobs)
        .set({
          status: 'failed',
          lastErrorCode: 'erased',
          payload: sql`jsonb_build_object('template', split_part(${outboxJobs.dedupeKey}, ':', 1))`,
          updatedAt: now,
        })
        .where(
          and(
            eq(outboxJobs.workspaceId, ctx.workspaceId),
            eq(outboxJobs.jobType, CUSTOMER_EMAIL_JOB_TYPE),
            inArray(
              outboxJobs.dedupeKey,
              APPLICATION_EMAIL_TEMPLATES.map((template) => applicantEmailKey(template, row.id)),
            ),
            inArray(outboxJobs.status, ['pending', 'failed', 'uncertain']),
          ),
        );
      await tx
        .delete(jobApplications)
        .where(
          and(eq(jobApplications.workspaceId, ctx.workspaceId), eq(jobApplications.id, row.id)),
        );
      await tx.insert(auditEvents).values({
        workspaceId: ctx.workspaceId,
        actorId: ctx.actorId,
        actorLabel: 'staff actor',
        action: 'job_application.erased',
        entity: 'job_application',
        entityId: row.id,
        requestId: ctx.requestId,
        after: { files: attached.length },
      });
      return true;
    });
  }

  // ---- Retention --------------------------------------------------------------

  /**
   * Started applications never submitted are erased after
   * {@link ABANDONED_APPLICATION_DAYS} days: the row (with the applicant's
   * details) is deleted and its files tombstoned, their objects queued for
   * deletion. Submitted applications are kept (owner, 9 Dec 2026).
   */
  async eraseAbandonedDrafts(
    input: {
      workspaceId: string;
      actorId: string;
      now: Date;
    },
    batchSize: number = ABANDONED_APPLICATION_BATCH,
  ): Promise<{ erased: number; more: boolean; oldestRemainingAt: Date | null }> {
    const cutoff = new Date(input.now.getTime() - ABANDONED_APPLICATION_DAYS * 86_400_000);
    return this.tx(input, async (tx) => {
      const drafts = await tx
        .select({ id: jobApplications.id })
        .from(jobApplications)
        .where(
          and(
            eq(jobApplications.workspaceId, input.workspaceId),
            eq(jobApplications.status, 'draft'),
            lt(jobApplications.createdAt, cutoff),
          ),
        )
        .orderBy(asc(jobApplications.createdAt))
        .limit(batchSize)
        .for('update', { skipLocked: true });
      const ids = drafts.map((row) => row.id);
      if (ids.length === 0) return { erased: 0, more: false, oldestRemainingAt: null };
      const attached = await tx
        .select({
          id: files.id,
          bucket: files.bucket,
          stagingKey: files.stagingKey,
          candidateKey: files.candidateKey,
          objectKey: files.objectKey,
          expiresAt: files.expiresAt,
        })
        .from(files)
        .where(
          and(
            eq(files.workspaceId, input.workspaceId),
            eq(files.recordType, 'job_application'),
            inArray(files.recordId, ids),
          ),
        );
      await tx
        .update(files)
        .set({ status: 'deleted', deletedAt: input.now, updatedAt: input.now })
        .where(
          and(
            eq(files.workspaceId, input.workspaceId),
            eq(files.recordType, 'job_application'),
            inArray(files.recordId, ids),
            ne(files.status, 'deleted'),
          ),
        );
      for (const file of attached) await enqueueDeletedFile(tx, input.workspaceId, file);
      await tx
        .delete(jobApplications)
        .where(
          and(
            eq(jobApplications.workspaceId, input.workspaceId),
            inArray(jobApplications.id, ids),
            eq(jobApplications.status, 'draft'),
          ),
        );
      const requestId = randomUUID();
      await tx.insert(auditEvents).values(
        ids.map((id) => ({
          workspaceId: input.workspaceId,
          actorId: input.actorId,
          actorLabel: 'scheduler',
          action: 'job_application.abandoned_draft_erased',
          entity: 'job_application',
          entityId: id,
          requestId,
          after: { retentionDays: ABANDONED_APPLICATION_DAYS },
        })),
      );
      const [oldest] = await tx
        .select({ createdAt: jobApplications.createdAt })
        .from(jobApplications)
        .where(
          and(
            eq(jobApplications.workspaceId, input.workspaceId),
            eq(jobApplications.status, 'draft'),
            lt(jobApplications.createdAt, cutoff),
          ),
        )
        .orderBy(asc(jobApplications.createdAt))
        .limit(1);
      return {
        erased: ids.length,
        more: oldest !== undefined,
        oldestRemainingAt: oldest?.createdAt ?? null,
      };
    });
  }
}

import { z } from 'zod';

import {
  countryCodeSchema,
  currencyCodeSchema,
  emailSchema,
  isoDateTimeSchema,
  requestIdSchema,
} from './common';
import { documentMediaTypeSchema, jobApplicationDocumentTypeSchema } from './domain';

/**
 * Hiring: a site's job posts and the applications its careers page sends.
 *
 * Applications are not leads. They live in their own tables
 * (`app.job_postings`, `app.job_applications`, `app.job_application_notes`)
 * and are read only through the Hiring routes, which need `hiring.manage`
 * (the owner). Nothing that lists, searches, exports, reports on or asks AI
 * about leads can ever reach an applicant's CV or contact details.
 *
 * A job post is written in blocks: a title, an intro, key details (label and
 * value pairs such as "Salary" or "Working hours"), bullet sections and a
 * closing line, plus what the apply form asks for that job (a voice note rule
 * and one yes/no screening question) and the fields Google's job search reads.
 */

// ---------------------------------------------------------------------------
// Vocabularies
// ---------------------------------------------------------------------------

export const JOB_POSTING_STATUSES = ['draft', 'open', 'closed'] as const;
export const jobPostingStatusSchema = z.enum(JOB_POSTING_STATUSES);
export type JobPostingStatus = z.infer<typeof jobPostingStatusSchema>;

/** Google's employment types, in the words staff read. */
export const JOB_EMPLOYMENT_TYPES = [
  'full_time',
  'part_time',
  'contract',
  'temporary',
  'internship',
] as const;
export const jobEmploymentTypeSchema = z.enum(JOB_EMPLOYMENT_TYPES);
export type JobEmploymentType = z.infer<typeof jobEmploymentTypeSchema>;
export const JOB_EMPLOYMENT_TYPE_LABELS: Readonly<Record<JobEmploymentType, string>> = {
  full_time: 'Full-time',
  part_time: 'Part-time',
  contract: 'Contract',
  temporary: 'Temporary',
  internship: 'Internship',
};

export const JOB_WORK_MODES = ['on_site', 'remote', 'hybrid'] as const;
export const jobWorkModeSchema = z.enum(JOB_WORK_MODES);
export type JobWorkMode = z.infer<typeof jobWorkModeSchema>;
export const JOB_WORK_MODE_LABELS: Readonly<Record<JobWorkMode, string>> = {
  on_site: 'On-site',
  remote: 'Remote',
  hybrid: 'Hybrid',
};

/** Whether the apply form asks this job's applicants for a voice note. */
export const JOB_VOICE_NOTE_RULES = ['required', 'optional', 'off'] as const;
export const jobVoiceNoteRuleSchema = z.enum(JOB_VOICE_NOTE_RULES);
export type JobVoiceNoteRule = z.infer<typeof jobVoiceNoteRuleSchema>;

/** A section's bullets: plain, or the ❌ "Please do not apply if" style. */
export const JOB_SECTION_STYLES = ['bullets', 'do_not'] as const;
export const jobSectionStyleSchema = z.enum(JOB_SECTION_STYLES);
export type JobSectionStyle = z.infer<typeof jobSectionStyleSchema>;

export const JOB_SALARY_UNITS = ['hour', 'day', 'week', 'month', 'year'] as const;
export const jobSalaryUnitSchema = z.enum(JOB_SALARY_UNITS);
export type JobSalaryUnit = z.infer<typeof jobSalaryUnitSchema>;

/** Where an application stands with the hiring team. */
export const JOB_APPLICATION_STAGES = [
  'new',
  'shortlisted',
  'interview',
  'no_show',
  'hired',
  'rejected',
] as const;
export const jobApplicationStageSchema = z.enum(JOB_APPLICATION_STAGES);
export type JobApplicationStage = z.infer<typeof jobApplicationStageSchema>;
export const JOB_APPLICATION_STAGE_LABELS: Readonly<Record<JobApplicationStage, string>> = {
  new: 'New',
  shortlisted: 'Shortlisted',
  interview: 'Called for interview',
  no_show: 'No show',
  hired: 'Hired',
  rejected: 'Rejected',
};

export const APPLICATION_AVAILABILITY = ['full_time', 'part_time', 'temporary'] as const;
export const applicationAvailabilitySchema = z.enum(APPLICATION_AVAILABILITY);
export type ApplicationAvailability = z.infer<typeof applicationAvailabilitySchema>;
export const APPLICATION_AVAILABILITY_LABELS: Readonly<Record<ApplicationAvailability, string>> = {
  full_time: 'Full time',
  part_time: 'Part time',
  temporary: 'Temporary',
};

export const APPLICATION_JOIN_WHEN = [
  'within_week',
  'within_two_weeks',
  'after_two_weeks',
  'after_month',
] as const;
export const applicationJoinWhenSchema = z.enum(APPLICATION_JOIN_WHEN);
export type ApplicationJoinWhen = z.infer<typeof applicationJoinWhenSchema>;
export const APPLICATION_JOIN_WHEN_LABELS: Readonly<Record<ApplicationJoinWhen, string>> = {
  within_week: 'Within a week',
  within_two_weeks: 'Within two weeks',
  after_two_weeks: 'After 2 weeks',
  after_month: 'After a month',
};

export const APPLICATION_HEARD_FROM = [
  'facebook',
  'linkedin',
  'referral',
  'website',
  'other',
] as const;
export const applicationHeardFromSchema = z.enum(APPLICATION_HEARD_FROM);
export type ApplicationHeardFrom = z.infer<typeof applicationHeardFromSchema>;
export const APPLICATION_HEARD_FROM_LABELS: Readonly<Record<ApplicationHeardFrom, string>> = {
  facebook: 'Facebook',
  linkedin: 'LinkedIn',
  referral: 'Friend or family',
  website: 'Website',
  other: 'Other',
};

export const SCREENING_ANSWERS = ['yes', 'no'] as const;
export const screeningAnswerSchema = z.enum(SCREENING_ANSWERS);
export type ScreeningAnswer = z.infer<typeof screeningAnswerSchema>;

/** The most job posts one site keeps (any status). */
export const JOB_POSTING_LIMIT = 100;
/** The most applications one list answer carries, newest first. */
export const JOB_APPLICATION_LIST_LIMIT = 100;

// ---------------------------------------------------------------------------
// Job posts
// ---------------------------------------------------------------------------

const trimmed = (min: number, max: number) => z.string().trim().min(min).max(max);
const optionalText = (max: number) => z.string().trim().max(max);

/** A job's address in its URL: `cold-caller`, lower case words joined by hyphens. */
export const JOB_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const jobSlugSchema = z.string().min(2).max(80).regex(JOB_SLUG_PATTERN);

/** One "key details" row, such as `Salary` and `BDT 16,000–30,000 + commissions`. */
export const jobKeyDetailSchema = z.object({
  label: trimmed(1, 40),
  value: trimmed(1, 200),
});
export type JobKeyDetail = z.infer<typeof jobKeyDetailSchema>;

/** One bullet section, such as `Responsibilities` with its points. */
export const jobSectionSchema = z.object({
  heading: trimmed(1, 80),
  style: jobSectionStyleSchema,
  items: z.array(trimmed(1, 400)).min(1).max(25),
});
export type JobSection = z.infer<typeof jobSectionSchema>;

export const jobLocationSchema = z.object({
  /** City or area, such as `Aftab Nagar, Dhaka`. */
  locality: trimmed(1, 80),
  /** Province, state or division; empty when there is none to give. */
  region: optionalText(80),
  country: countryCodeSchema,
});
export type JobLocation = z.infer<typeof jobLocationSchema>;

/** Pay as Google reads it. Whole units of the currency (BDT 16000, not paisa). */
export const jobSalarySchema = z
  .object({
    min: z.int().min(0).max(1_000_000_000),
    max: z.int().min(0).max(1_000_000_000),
    currency: currencyCodeSchema,
    unit: jobSalaryUnitSchema,
  })
  .refine((salary) => salary.max >= salary.min, { path: ['max'] });
export type JobSalary = z.infer<typeof jobSalarySchema>;

/** An https link, such as the voice note guidelines on Google Drive. */
const httpsUrlSchema = z
  .url()
  .max(500)
  .refine((value) => value.startsWith('https://'), 'https only');

/** Everything staff write on a job post. */
export const jobPostingContentSchema = z.object({
  title: trimmed(2, 120),
  slug: jobSlugSchema,
  /** One or two lines for the careers list card and search results. */
  summary: optionalText(300),
  intro: optionalText(2000),
  keyDetails: z.array(jobKeyDetailSchema).max(12),
  sections: z.array(jobSectionSchema).max(10),
  closing: optionalText(1000),
  voiceNote: jobVoiceNoteRuleSchema,
  voiceGuidelinesUrl: httpsUrlSchema.nullable(),
  /** One yes/no question only this job asks; a "No" is flagged, never refused. */
  screeningQuestion: trimmed(5, 300).nullable(),
  employmentType: jobEmploymentTypeSchema,
  workMode: jobWorkModeSchema,
  location: jobLocationSchema,
  salary: jobSalarySchema.nullable(),
});
export type JobPostingContent = z.infer<typeof jobPostingContentSchema>;

export const jobPostingSchema = jobPostingContentSchema.extend({
  id: z.uuid(),
  status: jobPostingStatusSchema,
  position: z.int().min(0),
  version: z.int().positive(),
  /** When it was last opened; null for a draft that never was. */
  openedAt: isoDateTimeSchema.nullable(),
  closedAt: isoDateTimeSchema.nullable(),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
});
export type JobPosting = z.infer<typeof jobPostingSchema>;

/** A new job post starts as a draft; opening it is a separate change. */
export const createJobPostingRequestSchema = jobPostingContentSchema;
export type CreateJobPostingRequest = z.infer<typeof createJobPostingRequestSchema>;

/**
 * A change: any content, the status (open or close it) or the position, with
 * the version read. A job that was ever open keeps its slug, so links already
 * shared never break (`job_posting_slug_locked`).
 */
export const updateJobPostingRequestSchema = jobPostingContentSchema.partial().extend({
  status: jobPostingStatusSchema.optional(),
  position: z.int().min(0).max(10_000).optional(),
  version: z.int().positive(),
});
export type UpdateJobPostingRequest = z.infer<typeof updateJobPostingRequestSchema>;

export const jobPostingResponseSchema = z.object({
  job: jobPostingSchema,
  requestId: requestIdSchema,
});
export type JobPostingResponse = z.infer<typeof jobPostingResponseSchema>;

export const listJobPostingsResponseSchema = z.object({
  jobs: z.array(
    jobPostingSchema.extend({
      /** Submitted applications for this job. */
      applicationCount: z.int().min(0),
    }),
  ),
  requestId: requestIdSchema,
});
export type ListJobPostingsResponse = z.infer<typeof listJobPostingsResponseSchema>;

// ---------------------------------------------------------------------------
// Website: the careers pages
// ---------------------------------------------------------------------------

/** An open job as the careers page shows it. */
export const websiteJobSchema = jobPostingContentSchema.extend({
  id: z.uuid(),
  /** When it was opened: Google's `datePosted`. */
  openedAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
});
export type WebsiteJob = z.infer<typeof websiteJobSchema>;

export const listWebsiteJobsResponseSchema = z.object({
  jobs: z.array(websiteJobSchema),
  requestId: requestIdSchema,
});
export type ListWebsiteJobsResponse = z.infer<typeof listWebsiteJobsResponseSchema>;

/** One job by its slug: open with everything, or closed with its title only. A draft is a 404. */
export const websiteJobResponseSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('open'), job: websiteJobSchema, requestId: requestIdSchema }),
  z.object({
    status: z.literal('closed'),
    job: z.object({ slug: jobSlugSchema, title: z.string() }),
    requestId: requestIdSchema,
  }),
]);
export type WebsiteJobResponse = z.infer<typeof websiteJobResponseSchema>;

// ---------------------------------------------------------------------------
// Website: applying
// ---------------------------------------------------------------------------

/** The header carrying an application's grant between the apply steps. */
export const APPLICATION_GRANT_HEADER = 'x-application-grant';
/** `gtag_` and 43 base64url characters (32 random bytes). */
export const APPLICATION_GRANT_PATTERN = /^gtag_[A-Za-z0-9_-]{43}$/;
export const applicationGrantSchema = z.string().regex(APPLICATION_GRANT_PATTERN);

export const applicationContactSchema = z.object({
  fullName: trimmed(2, 120),
  email: emailSchema,
  /** With the country code, as typed: `+880 1712 345678`. */
  phone: z
    .string()
    .trim()
    .min(7)
    .max(32)
    .regex(/^\+?[0-9 ()\-.]{7,32}$/),
});
export type ApplicationContact = z.infer<typeof applicationContactSchema>;

export const applicationAnswersSchema = z.object({
  availability: applicationAvailabilitySchema.nullable(),
  joinWhen: applicationJoinWhenSchema,
  /** Required exactly when the job asks a screening question; null otherwise. */
  screeningAnswer: screeningAnswerSchema.nullable(),
  skills: optionalText(2000),
  heardFrom: applicationHeardFromSchema,
});
export type ApplicationAnswers = z.infer<typeof applicationAnswersSchema>;

/**
 * Starts an application: the job (null for a general application), the
 * applicant and the answers. It is held as a draft until its files are in
 * and it is submitted; the answer carries the grant the next steps need.
 */
export const createApplicationRequestSchema = z.object({
  jobId: z.uuid().nullable(),
  contact: applicationContactSchema,
  answers: applicationAnswersSchema,
  /** The privacy notice the applicant agreed to, as the website names it. */
  consentVersion: trimmed(1, 40),
  /**
   * The screening question exactly as the form showed it, sent with an answer
   * (null with none). It must equal the job's current question, so an answer
   * is never stored against a question the applicant did not see.
   */
  screeningQuestion: z.string().max(400).nullable(),
});
export type CreateApplicationRequest = z.infer<typeof createApplicationRequestSchema>;

export const createApplicationResponseSchema = z.object({
  application: z.object({ id: z.uuid() }),
  grant: applicationGrantSchema,
  /** What this application needs before it can be submitted. */
  voiceNote: jobVoiceNoteRuleSchema,
  expiresAt: isoDateTimeSchema,
  requestId: requestIdSchema,
});
export type CreateApplicationResponse = z.infer<typeof createApplicationResponseSchema>;

export const applicationUploadIntentRequestSchema = z.object({
  documentType: jobApplicationDocumentTypeSchema,
  contentType: documentMediaTypeSchema,
  sizeBytes: z.int().positive(),
});
export type ApplicationUploadIntentRequest = z.infer<typeof applicationUploadIntentRequestSchema>;

export const submitApplicationResponseSchema = z.object({
  application: z.object({ id: z.uuid(), submittedAt: isoDateTimeSchema }),
  /** True when it was already submitted (an earlier answer was lost). */
  replayed: z.boolean(),
  /** Whether the "Application received" email is queued (no sender saved: `not_sent`). */
  confirmationEmail: z.enum(['queued', 'not_sent']),
  requestId: requestIdSchema,
});
export type SubmitApplicationResponse = z.infer<typeof submitApplicationResponseSchema>;

// ---------------------------------------------------------------------------
// Staff: applications
// ---------------------------------------------------------------------------

export const jobApplicationSummarySchema = z.object({
  id: z.uuid(),
  /** Null for a general application, or a job since removed. */
  jobId: z.uuid().nullable(),
  /** The job's title when they applied; "General application" for none. */
  jobTitle: z.string(),
  fullName: z.string(),
  email: z.string(),
  phone: z.string(),
  stage: jobApplicationStageSchema,
  /** They answered "No" to the job's screening question. */
  flagged: z.boolean(),
  hasVoiceNote: z.boolean(),
  submittedAt: isoDateTimeSchema,
  version: z.int().positive(),
});
export type JobApplicationSummary = z.infer<typeof jobApplicationSummarySchema>;

export const listJobApplicationsQuerySchema = z.object({
  /** A job's id, or `general` for general applications. */
  job: z.union([z.uuid(), z.literal('general')]).optional(),
  stage: jobApplicationStageSchema.optional(),
  flagged: z.enum(['true']).optional(),
  /** The `nextCursor` of the page before, to read the next one. */
  cursor: z.string().max(200).optional(),
});
export type ListJobApplicationsQuery = z.infer<typeof listJobApplicationsQuerySchema>;

export const listJobApplicationsResponseSchema = z.object({
  /** Newest first, at most `JOB_APPLICATION_LIST_LIMIT`. */
  applications: z.array(jobApplicationSummarySchema),
  /** Pass as `cursor` for the next (older) page; null on the last page. */
  nextCursor: z.string().nullable(),
  requestId: requestIdSchema,
});
export type ListJobApplicationsResponse = z.infer<typeof listJobApplicationsResponseSchema>;

/** An application erased on request: its row, notes, files and unsent email are gone. */
export const eraseJobApplicationResponseSchema = z.object({
  applicationId: z.uuid(),
  requestId: requestIdSchema,
});
export type EraseJobApplicationResponse = z.infer<typeof eraseJobApplicationResponseSchema>;

export const jobApplicationFileSchema = z.object({
  id: z.uuid(),
  documentType: jobApplicationDocumentTypeSchema,
  mediaType: documentMediaTypeSchema,
  sizeBytes: z.int().min(0),
  uploadedAt: isoDateTimeSchema,
});
export type JobApplicationFile = z.infer<typeof jobApplicationFileSchema>;

export const jobApplicationNoteSchema = z.object({
  id: z.uuid(),
  body: z.string(),
  /** The member's display name, or null when they are no longer on the site. */
  authorName: z.string().nullable(),
  createdAt: isoDateTimeSchema,
});
export type JobApplicationNote = z.infer<typeof jobApplicationNoteSchema>;

export const jobApplicationDetailSchema = jobApplicationSummarySchema.extend({
  answers: applicationAnswersSchema,
  /** The question exactly as the job asked it then; null when it asked none. */
  screeningQuestion: z.string().nullable(),
  consentVersion: z.string(),
  files: z.array(jobApplicationFileSchema),
  notes: z.array(jobApplicationNoteSchema),
  /** The same email's other applications on this site, newest first. */
  alsoApplied: z.array(
    z.object({
      id: z.uuid(),
      jobTitle: z.string(),
      stage: jobApplicationStageSchema,
      submittedAt: isoDateTimeSchema,
    }),
  ),
});
export type JobApplicationDetail = z.infer<typeof jobApplicationDetailSchema>;

export const jobApplicationResponseSchema = z.object({
  application: jobApplicationDetailSchema,
  requestId: requestIdSchema,
});
export type JobApplicationResponse = z.infer<typeof jobApplicationResponseSchema>;

export const updateJobApplicationStageRequestSchema = z.object({
  stage: jobApplicationStageSchema,
  version: z.int().positive(),
});
export type UpdateJobApplicationStageRequest = z.infer<
  typeof updateJobApplicationStageRequestSchema
>;

export const addJobApplicationNoteRequestSchema = z.object({
  body: trimmed(1, 4000),
});
export type AddJobApplicationNoteRequest = z.infer<typeof addJobApplicationNoteRequestSchema>;

export const jobApplicationFileLinkQuerySchema = z.object({
  disposition: z.enum(['inline', 'attachment']).optional(),
});

export const jobApplicationFileLinkResponseSchema = z.object({
  url: z.url(),
  expiresAt: isoDateTimeSchema,
  requestId: requestIdSchema,
});
export type JobApplicationFileLinkResponse = z.infer<typeof jobApplicationFileLinkResponseSchema>;

/** "General application" when an application names no job. */
export const GENERAL_APPLICATION_TITLE = 'General application';

import { z } from 'zod';

/**
 * API-surface vocabularies for documents, shared by the upload and file
 * families. These are the values the `/api/v1` contract exposes to callers, not
 * the database's internal enums (a DB row type is not an API type).
 */

/**
 * The only stored document media types (no malware scanner yet). The declared
 * Content-Type is never trusted — the finalize step verifies the file
 * signature — but a caller must still declare an allowed type up front. A
 * lead's documents are images and PDFs only (`LEAD_DOCUMENT_MEDIA_TYPES`); the
 * Word and audio types are a job application's CV and voice note alone
 * (`documentMediaTypesFor`).
 */
export const documentMediaTypeSchema = z.enum([
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'audio/mpeg',
  'audio/mp4',
  'audio/wav',
  'audio/ogg',
]);
export type DocumentMediaType = z.infer<typeof documentMediaTypeSchema>;

/** What a lead's documents (passport, visa, permits, ID) may be. */
export const LEAD_DOCUMENT_MEDIA_TYPES: readonly DocumentMediaType[] = [
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
];

/**
 * A job application's two documents and what each may be: the CV a PDF, a
 * Word file or a photo, the self-introduction voice note an audio file.
 */
export const JOB_APPLICATION_DOCUMENT_MEDIA_TYPES = {
  cv: [
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'image/jpeg',
    'image/png',
  ],
  voice_note: ['audio/mpeg', 'audio/mp4', 'audio/wav', 'audio/ogg'],
} as const satisfies Record<string, readonly DocumentMediaType[]>;
export type JobApplicationDocumentType = keyof typeof JOB_APPLICATION_DOCUMENT_MEDIA_TYPES;
export const jobApplicationDocumentTypeSchema = z.enum(['cv', 'voice_note']);

/**
 * The media types a document of `documentType` on a record of `recordType`
 * may be: a declared or detected type outside it is refused. Unknown
 * application document keys allow nothing.
 */
export function documentMediaTypesFor(
  recordType: DocumentParentType,
  documentType: string,
): readonly DocumentMediaType[] {
  if (recordType !== 'job_application') return LEAD_DOCUMENT_MEDIA_TYPES;
  const parsed = jobApplicationDocumentTypeSchema.safeParse(documentType);
  return parsed.success ? JOB_APPLICATION_DOCUMENT_MEDIA_TYPES[parsed.data] : [];
}

/**
 * A document-checklist key (e.g. `passport`, `study_permit`). The concrete
 * taxonomy comes from the lead type, not this contract, so it is a bounded slug
 * rather than a fixed enum.
 */
export const documentChecklistKeySchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[a-z0-9_]+$/, 'lower_snake_case checklist key');
export type DocumentChecklistKey = z.infer<typeof documentChecklistKeySchema>;

/**
 * The default document checklist, in the order staff pick them: the identity
 * and immigration documents the current intake forms collect. The backend
 * allows exactly these on a lead and the admin offers them as a plan's
 * required documents; display labels stay in the admin.
 */
export const DEFAULT_DOCUMENT_TYPE_KEYS = [
  'passport',
  'visa',
  'study_permit',
  'work_permit',
  'drivers_licence',
  'provincial_id',
] as const;

/** Records an attachment can hang off. Widened as new parent records gain documents. */
export const documentParentTypeSchema = z.enum(['lead', 'order', 'job_application']);
export type DocumentParentType = z.infer<typeof documentParentTypeSchema>;

/** Maximum uploaded document size: 10 MB. */
export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;

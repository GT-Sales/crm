import { and, eq, gt, isNull, lt, sql } from 'drizzle-orm';
import {
  auditEvents,
  fileRevisions,
  fileReviewEvents,
  files,
  jobApplications,
  leadActivities,
  leads,
  uuidSql,
  withTenantTx,
  type TenantTransaction,
} from '@gt-sales/db';
import type { DocumentMediaType } from '@gt-sales/adapters';
import {
  documentMediaTypeSchema,
  documentParentTypeSchema,
  fileReviewDecisionSchema,
  fileStatusSchema,
  type DocumentParentType,
  type FileReviewDecision,
  type FileStatus,
} from '@gt-sales/contracts';

import {
  enqueueObjectDeletions,
  fileObjectKeys,
  isRetiredObjectKey,
  STAGING_DELETE_MARGIN_MS,
} from './object-deletions.js';

/**
 * Persistence for T17 documents. The interface is store-agnostic so the
 * security logic in `service.ts` can be exercised against an in-memory
 * implementation (memory-store.ts) as well as Postgres. The DB implementation
 * relies on conditional `UPDATE ... WHERE status = ...` statements — never a row
 * lock held across the external R2 call — to make concurrent and
 * repeated finalize calls resolve to exactly one attached object.
 */

export interface FileRow {
  id: string;
  workspaceId: string;
  recordType: DocumentParentType;
  recordId: string;
  documentType: string;
  bucket: string;
  stagingKey: string;
  candidateKey: string | null;
  objectKey: string | null;
  declaredContentType: DocumentMediaType;
  detectedMime: DocumentMediaType | null;
  declaredSizeBytes: number;
  sizeBytes: number | null;
  checksumSha256: string | null;
  status: FileStatus;
  rejectReason: string | null;
  revision: number;
  uploadedBy: string;
  expiresAt: Date;
  finalizedAt: Date | null;
  deletedAt: Date | null;
  createdAt: Date;
}

export interface ReviewEventRow {
  id: string;
  decision: FileReviewDecision;
  note: string | null;
  actorId: string;
  createdAt: Date;
}

export interface StaffFileRow extends FileRow {
  latestReview: ReviewEventRow | null;
}

export interface CreateIntentInput {
  workspaceId: string;
  actorId: string;
  requestId: string;
  recordType: DocumentParentType;
  recordId: string;
  documentType: string;
  bucket: string;
  stagingKey: string;
  declaredContentType: DocumentMediaType;
  declaredSizeBytes: number;
  expiresAt: Date;
  /** A customer's document for a change request: never current until staff approve it. */
  held?: true;
}

export type ClaimResult =
  | { status: 'claimed'; file: FileRow }
  | { status: 'already_available'; file: FileRow }
  | { status: 'already_rejected'; file: FileRow }
  | { status: 'in_progress' }
  | { status: 'expired' }
  | { status: 'not_found' };

export interface ClaimInput {
  workspaceId: string;
  actorId: string;
  fileId: string;
  candidateKey: string;
  now: Date;
}

export interface AttachInput {
  workspaceId: string;
  actorId: string;
  requestId: string;
  fileId: string;
  candidateKey: string;
  objectKey: string;
  detectedMime: DocumentMediaType;
  sizeBytes: number;
  checksumSha256: string;
}

export type AttachResult =
  | { status: 'attached'; file: FileRow }
  | { status: 'lost' }
  /** A job application's file arriving after it was submitted: never attached. */
  | { status: 'parent_closed' };

export interface RejectInput {
  workspaceId: string;
  actorId: string;
  requestId: string;
  fileId: string;
  candidateKey: string;
  reason: string;
}

/** A document copied from a website's own storage, verified, onto one of its leads. */
export interface ImportFileInput {
  workspaceId: string;
  /** Who runs the import (the scheduler), as audited. */
  actorId: string;
  requestId: string;
  fileId: string;
  leadId: string;
  documentType: string;
  bucket: string;
  objectKey: string;
  detectedMime: DocumentMediaType;
  sizeBytes: number;
  checksumSha256: string;
  /** Who the file is shown as from: the old admin. */
  uploadedBy: string;
  /** When the customer gave it, as the website's storage recorded it. */
  uploadedAt: Date;
}

export type ImportFileResult =
  | { status: 'imported'; file: FileRow }
  | { status: 'exists'; file: FileRow }
  | { status: 'lead_not_found' };

export interface DocumentRecordStore {
  createIntent(input: CreateIntentInput): Promise<FileRow>;
  /** Intents on a record still open: `uploading` or `verifying` and not yet expired. */
  countOpenUploads(input: {
    workspaceId: string;
    actorId: string;
    recordType: DocumentParentType;
    recordId: string;
    now: Date;
  }): Promise<number>;
  /**
   * Records an imported document as available on a live, unrestricted lead,
   * as the current file of its type (superseding the one before it). Once per
   * file id: a second call returns the file already there.
   */
  insertImportedFile(input: ImportFileInput): Promise<ImportFileResult>;
  claimForVerification(input: ClaimInput): Promise<ClaimResult>;
  attachVerified(input: AttachInput): Promise<AttachResult>;
  markRejected(input: RejectInput): Promise<void>;
  getFile(input: {
    workspaceId: string;
    actorId: string;
    fileId: string;
  }): Promise<FileRow | undefined>;
  listFilesForRecord(input: {
    workspaceId: string;
    actorId: string;
    recordType: DocumentParentType;
    recordId: string;
  }): Promise<StaffFileRow[]>;
  /** Staff's decision on a file; on a lead's file (lead not restricted) also a `document` entry on its timeline. */
  recordReview(input: {
    workspaceId: string;
    actorId: string;
    requestId: string;
    fileId: string;
    decision: FileReviewDecision;
    note?: string;
  }): Promise<{ status: 'recorded'; file: StaffFileRow } | { status: 'not_found' }>;
  tombstone(input: {
    workspaceId: string;
    actorId: string;
    requestId: string;
    fileId: string;
  }): Promise<{ status: 'tombstoned'; file: FileRow } | { status: 'not_found' }>;
  cleanupExpired(input: {
    workspaceId: string;
    actorId: string;
    now: Date;
    graceSeconds: number;
  }): Promise<{ expiredIntents: number; cleanedObjects: string[] }>;
  /** Audit a signed download link; never records customer data. */
  recordDownloadIssued(input: {
    workspaceId: string;
    actorId: string;
    requestId: string;
    fileId: string;
    audience: 'staff' | 'website';
    disposition: 'attachment' | 'inline';
  }): Promise<void>;
}

interface FileDbRow {
  id: string;
  workspaceId: string;
  recordType: string;
  recordId: string;
  documentType: string;
  bucket: string;
  stagingKey: string;
  candidateKey: string | null;
  objectKey: string | null;
  declaredContentType: string;
  detectedMime: string | null;
  declaredSizeBytes: number;
  sizeBytes: number | null;
  checksumSha256: string | null;
  status: string;
  rejectReason: string | null;
  revision: number;
  uploadedBy: string;
  expiresAt: Date;
  finalizedAt: Date | null;
  deletedAt: Date | null;
  createdAt: Date;
}

function asMediaType(value: string | null): DocumentMediaType | null {
  const parsed = documentMediaTypeSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

function toFileRow(row: FileDbRow): FileRow {
  const declared = asMediaType(row.declaredContentType);
  if (!declared) throw new Error('file row has an unsupported declared content type');
  const status = fileStatusSchema.parse(row.status);
  const recordType = documentParentTypeSchema.parse(row.recordType);
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    recordType,
    recordId: row.recordId,
    documentType: row.documentType,
    bucket: row.bucket,
    stagingKey: row.stagingKey,
    candidateKey: row.candidateKey,
    objectKey: row.objectKey,
    declaredContentType: declared,
    detectedMime: asMediaType(row.detectedMime),
    declaredSizeBytes: row.declaredSizeBytes,
    sizeBytes: row.sizeBytes,
    checksumSha256: row.checksumSha256,
    status,
    rejectReason: row.rejectReason,
    revision: row.revision,
    uploadedBy: row.uploadedBy,
    expiresAt: row.expiresAt,
    finalizedAt: row.finalizedAt,
    deletedAt: row.deletedAt,
    createdAt: row.createdAt,
  };
}

const fileColumns = {
  id: files.id,
  workspaceId: files.workspaceId,
  recordType: files.recordType,
  recordId: files.recordId,
  documentType: files.documentType,
  bucket: files.bucket,
  stagingKey: files.stagingKey,
  candidateKey: files.candidateKey,
  objectKey: files.objectKey,
  declaredContentType: files.declaredContentType,
  detectedMime: files.detectedMime,
  declaredSizeBytes: files.declaredSizeBytes,
  sizeBytes: files.sizeBytes,
  checksumSha256: files.checksumSha256,
  status: files.status,
  rejectReason: files.rejectReason,
  revision: files.revision,
  uploadedBy: files.uploadedBy,
  expiresAt: files.expiresAt,
  finalizedAt: files.finalizedAt,
  deletedAt: files.deletedAt,
  createdAt: files.createdAt,
};

type DocumentDatabase = Pick<import('@gt-sales/db').DatabaseClient, 'withTenantTx'>;

const defaultDatabase: DocumentDatabase = { withTenantTx };

export class DatabaseDocumentStore implements DocumentRecordStore {
  constructor(private readonly database: DocumentDatabase = defaultDatabase) {}

  async countOpenUploads(input: {
    workspaceId: string;
    actorId: string;
    recordType: DocumentParentType;
    recordId: string;
    now: Date;
  }): Promise<number> {
    return this.database.withTenantTx(
      { workspaceId: input.workspaceId, actorId: input.actorId },
      async (tx) => {
        const [row] = await tx
          .select({ open: sql<number>`count(*)::int` })
          .from(files)
          .where(
            and(
              eq(files.workspaceId, input.workspaceId),
              eq(files.recordType, input.recordType),
              eq(files.recordId, input.recordId),
              sql`${files.status} in ('uploading', 'verifying')`,
              gt(files.expiresAt, input.now),
            ),
          );
        return row?.open ?? 0;
      },
    );
  }

  async createIntent(input: CreateIntentInput): Promise<FileRow> {
    return this.database.withTenantTx(
      { workspaceId: input.workspaceId, actorId: input.actorId },
      async (tx) => {
        const revision = await nextRevision(
          tx,
          input.workspaceId,
          input.recordType,
          input.recordId,
          input.documentType,
        );
        const [row] = await tx
          .insert(files)
          .values({
            workspaceId: input.workspaceId,
            recordType: input.recordType,
            recordId: input.recordId,
            documentType: input.documentType,
            bucket: input.bucket,
            stagingKey: input.stagingKey,
            declaredContentType: input.declaredContentType,
            declaredSizeBytes: input.declaredSizeBytes,
            status: 'uploading',
            revision,
            uploadedBy: input.actorId,
            expiresAt: input.expiresAt,
            heldForChangeRequest: input.held === true,
          })
          .returning(fileColumns);
        if (!row) throw new Error('file intent insert did not return a row');
        await writeAudit(tx, {
          workspaceId: input.workspaceId,
          actorId: input.actorId,
          requestId: input.requestId,
          action: 'file.intent_created',
          fileId: row.id,
          after: {
            recordType: input.recordType,
            documentType: input.documentType,
            revision,
            ...(input.held ? { held: true } : {}),
          },
        });
        return toFileRow(row);
      },
    );
  }

  async insertImportedFile(input: ImportFileInput): Promise<ImportFileResult> {
    return this.database.withTenantTx(
      { workspaceId: input.workspaceId, actorId: input.actorId },
      async (tx) => {
        const existing = await selectFile(tx, input.workspaceId, input.fileId);
        if (existing) return { status: 'exists', file: existing };
        const [lead] = await tx
          .select({ id: leads.id })
          .from(leads)
          .where(
            and(
              eq(leads.workspaceId, input.workspaceId),
              eq(leads.id, input.leadId),
              isNull(leads.customerDataRestrictedAt),
            ),
          )
          .limit(1);
        if (!lead) return { status: 'lead_not_found' };
        // A key that was ever queued for deletion is retired (#82): a retried
        // import of a file erased since must not point a live row at it again.
        if (await isRetiredObjectKey(tx, input.workspaceId, input.bucket, input.objectKey)) {
          return { status: 'lead_not_found' };
        }

        const slot = {
          workspaceId: input.workspaceId,
          recordType: 'lead' as const,
          recordId: input.leadId,
          documentType: input.documentType,
        };
        // #81: one current file per slot. Under the slot's lock the earlier
        // current file is superseded before this one is inserted current.
        await lockDocumentSlot(tx, slot);
        const raced = await selectFile(tx, input.workspaceId, input.fileId);
        if (raced) return { status: 'exists', file: raced };
        const revision = await nextRevision(
          tx,
          input.workspaceId,
          'lead',
          input.leadId,
          input.documentType,
        );
        await supersedeEarlier(tx, { ...slot, id: input.fileId });
        const now = new Date();
        // Never uploaded here, so no staging object: its keys are all the
        // verified copy, which the import alone wrote.
        const [row] = await tx
          .insert(files)
          .values({
            id: input.fileId,
            workspaceId: input.workspaceId,
            recordType: 'lead',
            recordId: input.leadId,
            documentType: input.documentType,
            bucket: input.bucket,
            stagingKey: input.objectKey,
            candidateKey: input.objectKey,
            objectKey: input.objectKey,
            declaredContentType: input.detectedMime,
            detectedMime: input.detectedMime,
            declaredSizeBytes: input.sizeBytes,
            sizeBytes: input.sizeBytes,
            checksumSha256: input.checksumSha256,
            status: 'available',
            revision,
            uploadedBy: input.uploadedBy,
            expiresAt: now,
            finalizedAt: now,
            createdAt: input.uploadedAt,
            updatedAt: now,
          })
          .onConflictDoNothing({ target: files.id })
          .returning(fileColumns);
        if (!row) {
          const raced = await selectFile(tx, input.workspaceId, input.fileId);
          if (!raced) throw new Error('imported file conflicted but cannot be read');
          return { status: 'exists', file: raced };
        }
        const file = toFileRow(row);

        await tx.insert(fileRevisions).values({
          workspaceId: input.workspaceId,
          fileId: file.id,
          revision,
          objectKey: input.objectKey,
          detectedMime: input.detectedMime,
          sizeBytes: input.sizeBytes,
          checksumSha256: input.checksumSha256,
          createdBy: input.uploadedBy,
        });
        await writeAudit(tx, {
          workspaceId: input.workspaceId,
          actorId: input.actorId,
          requestId: input.requestId,
          action: 'file.imported',
          fileId: file.id,
          after: {
            documentType: input.documentType,
            revision,
            checksumSha256: input.checksumSha256,
          },
        });
        return { status: 'imported', file };
      },
    );
  }

  async claimForVerification(input: ClaimInput): Promise<ClaimResult> {
    return this.database.withTenantTx(
      { workspaceId: input.workspaceId, actorId: input.actorId },
      async (tx) => {
        const [claimed] = await tx
          .update(files)
          .set({ status: 'verifying', candidateKey: input.candidateKey, updatedAt: new Date() })
          .where(
            and(
              eq(files.workspaceId, input.workspaceId),
              eq(files.id, input.fileId),
              eq(files.status, 'uploading'),
              gt(files.expiresAt, input.now),
            ),
          )
          .returning(fileColumns);
        if (claimed) return { status: 'claimed', file: toFileRow(claimed) };

        const [current] = await tx
          .select(fileColumns)
          .from(files)
          .where(and(eq(files.workspaceId, input.workspaceId), eq(files.id, input.fileId)))
          .limit(1);
        if (!current) return { status: 'not_found' };
        const row = toFileRow(current);
        if (row.status === 'available') return { status: 'already_available', file: row };
        if (row.status === 'rejected') return { status: 'already_rejected', file: row };
        if (row.status === 'verifying') return { status: 'in_progress' };
        return { status: 'expired' };
      },
    );
  }

  async attachVerified(input: AttachInput): Promise<AttachResult> {
    return this.database.withTenantTx(
      { workspaceId: input.workspaceId, actorId: input.actorId },
      async (tx) => {
        // #81: the slot is serialized first (always before a file row lock,
        // so two attaches cannot wait on each other), the file then locked
        // and checked, the earlier current file superseded, and only then is
        // this one made current: the one-current index is never violated, and
        // two overlapping attaches of a slot leave exactly one current file.
        const [target] = await tx
          .select({
            recordType: files.recordType,
            recordId: files.recordId,
            documentType: files.documentType,
            held: files.heldForChangeRequest,
          })
          .from(files)
          .where(and(eq(files.workspaceId, input.workspaceId), eq(files.id, input.fileId)));
        if (!target) return { status: 'lost' };
        // A job application takes files only while it is a draft. Its row is
        // locked first, as submit locks it, so an attach and a submit of the
        // same application run one after the other: a file never replaces the
        // CV of an application already submitted (and under review).
        if (target.recordType === 'job_application') {
          const [parent] = await tx
            .select({ status: jobApplications.status })
            .from(jobApplications)
            .where(
              and(
                eq(jobApplications.workspaceId, input.workspaceId),
                eq(jobApplications.id, target.recordId),
              ),
            )
            .for('update');
          if (parent?.status !== 'draft') return { status: 'parent_closed' };
        }
        const slot = {
          workspaceId: input.workspaceId,
          recordType: target.recordType,
          recordId: target.recordId,
          documentType: target.documentType,
        };
        // A held file waits for staff: it replaces the current one only on approval.
        if (!target.held) await lockDocumentSlot(tx, slot);
        const [claimed] = await tx
          .select({ id: files.id })
          .from(files)
          .where(
            and(
              eq(files.workspaceId, input.workspaceId),
              eq(files.id, input.fileId),
              eq(files.status, 'verifying'),
              eq(files.candidateKey, input.candidateKey),
            ),
          )
          .for('update');
        if (!claimed) return { status: 'lost' };
        if (!target.held) await supersedeEarlier(tx, { ...slot, id: input.fileId });
        const [attached] = await tx
          .update(files)
          .set({
            status: 'available',
            objectKey: input.objectKey,
            detectedMime: input.detectedMime,
            sizeBytes: input.sizeBytes,
            checksumSha256: input.checksumSha256,
            rejectReason: null,
            finalizedAt: new Date(),
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(files.workspaceId, input.workspaceId),
              eq(files.id, input.fileId),
              eq(files.status, 'verifying'),
              eq(files.candidateKey, input.candidateKey),
            ),
          )
          .returning({ ...fileColumns, held: files.heldForChangeRequest });
        if (!attached) return { status: 'lost' };
        const { held: _held, ...attachedRow } = attached;
        const row = toFileRow(attachedRow);

        await tx.insert(fileRevisions).values({
          workspaceId: input.workspaceId,
          fileId: row.id,
          revision: row.revision,
          objectKey: input.objectKey,
          detectedMime: input.detectedMime,
          sizeBytes: input.sizeBytes,
          checksumSha256: input.checksumSha256,
          createdBy: input.actorId,
        });

        // The uploader's staging copy is disposable now that the verified
        // candidate is attached; it goes once its upload link has expired (#108).
        if (row.stagingKey !== input.objectKey) {
          await enqueueObjectDeletions(tx, input.workspaceId, [
            {
              bucket: row.bucket,
              objectKey: row.stagingKey,
              fileId: row.id,
              reason: 'staging_after_attach',
              notBefore: new Date(row.expiresAt.getTime() + STAGING_DELETE_MARGIN_MS),
            },
          ]);
        }

        await writeAudit(tx, {
          workspaceId: input.workspaceId,
          actorId: input.actorId,
          requestId: input.requestId,
          action: 'file.attached',
          fileId: row.id,
          after: { revision: row.revision, checksumSha256: input.checksumSha256 },
        });
        return { status: 'attached', file: row };
      },
    );
  }

  async markRejected(input: RejectInput): Promise<void> {
    await this.database.withTenantTx(
      { workspaceId: input.workspaceId, actorId: input.actorId },
      async (tx) => {
        const [row] = await tx
          .update(files)
          .set({ status: 'rejected', rejectReason: input.reason, updatedAt: new Date() })
          .where(
            and(
              eq(files.workspaceId, input.workspaceId),
              eq(files.id, input.fileId),
              eq(files.status, 'verifying'),
              eq(files.candidateKey, input.candidateKey),
            ),
          )
          .returning({
            id: files.id,
            bucket: files.bucket,
            stagingKey: files.stagingKey,
            candidateKey: files.candidateKey,
            expiresAt: files.expiresAt,
          });
        if (row) {
          // A rejected upload is never retried: both copies are disposable,
          // the staging one once its upload link has expired (#108).
          await enqueueObjectDeletions(tx, input.workspaceId, [
            {
              bucket: row.bucket,
              objectKey: row.stagingKey,
              fileId: row.id,
              reason: 'upload_rejected',
              notBefore: new Date(row.expiresAt.getTime() + STAGING_DELETE_MARGIN_MS),
            },
            ...(row.candidateKey
              ? [
                  {
                    bucket: row.bucket,
                    objectKey: row.candidateKey,
                    fileId: row.id,
                    reason: 'upload_rejected' as const,
                  },
                ]
              : []),
          ]);
          await writeAudit(tx, {
            workspaceId: input.workspaceId,
            actorId: input.actorId,
            requestId: input.requestId,
            action: 'file.rejected',
            fileId: input.fileId,
            after: { reason: input.reason },
          });
        }
      },
    );
  }

  async getFile(input: {
    workspaceId: string;
    actorId: string;
    fileId: string;
  }): Promise<FileRow | undefined> {
    return this.database.withTenantTx(
      { workspaceId: input.workspaceId, actorId: input.actorId },
      (tx) => selectFile(tx, input.workspaceId, input.fileId),
    );
  }

  async listFilesForRecord(input: {
    workspaceId: string;
    actorId: string;
    recordType: DocumentParentType;
    recordId: string;
  }): Promise<StaffFileRow[]> {
    return this.database.withTenantTx(
      { workspaceId: input.workspaceId, actorId: input.actorId },
      async (tx) => {
        const rows = await tx
          .select(fileColumns)
          .from(files)
          .where(
            and(
              eq(files.workspaceId, input.workspaceId),
              eq(files.recordType, input.recordType),
              eq(files.recordId, input.recordId),
            ),
          )
          .orderBy(files.createdAt);
        const result: StaffFileRow[] = [];
        for (const row of rows) {
          const file = toFileRow(row);
          const [review] = await tx
            .select({
              id: fileReviewEvents.id,
              decision: fileReviewEvents.decision,
              note: fileReviewEvents.note,
              actorId: fileReviewEvents.actorId,
              createdAt: fileReviewEvents.createdAt,
            })
            .from(fileReviewEvents)
            .where(
              and(
                eq(fileReviewEvents.workspaceId, input.workspaceId),
                eq(fileReviewEvents.fileId, file.id),
              ),
            )
            .orderBy(sql`${fileReviewEvents.createdAt} desc`)
            .limit(1);
          result.push({
            ...file,
            latestReview: review
              ? {
                  id: review.id,
                  decision: fileReviewDecisionSchema.parse(review.decision),
                  note: review.note,
                  actorId: review.actorId,
                  createdAt: review.createdAt,
                }
              : null,
          });
        }
        return result;
      },
    );
  }

  async recordReview(input: {
    workspaceId: string;
    actorId: string;
    requestId: string;
    fileId: string;
    decision: FileReviewDecision;
    note?: string;
  }): Promise<{ status: 'recorded'; file: StaffFileRow } | { status: 'not_found' }> {
    return this.database.withTenantTx(
      { workspaceId: input.workspaceId, actorId: input.actorId },
      async (tx) => {
        const [file] = await tx
          .select(fileColumns)
          .from(files)
          .where(and(eq(files.workspaceId, input.workspaceId), eq(files.id, input.fileId)))
          .limit(1);
        if (!file) return { status: 'not_found' };
        const review = await insertFileReview(tx, {
          ...input,
          recordType: file.recordType,
          recordId: file.recordId,
          documentType: file.documentType,
        });
        return {
          status: 'recorded',
          file: {
            ...toFileRow(file),
            latestReview: {
              id: review.id,
              decision: fileReviewDecisionSchema.parse(review.decision),
              note: review.note,
              actorId: review.actorId,
              createdAt: review.createdAt,
            },
          },
        };
      },
    );
  }

  async recordDownloadIssued(input: {
    workspaceId: string;
    actorId: string;
    requestId: string;
    fileId: string;
    audience: 'staff' | 'website';
    disposition: 'attachment' | 'inline';
  }): Promise<void> {
    await this.database.withTenantTx(
      { workspaceId: input.workspaceId, actorId: input.actorId },
      async (tx) => {
        await writeAudit(tx, {
          workspaceId: input.workspaceId,
          actorId: input.actorId,
          requestId: input.requestId,
          action: 'file.download_issued',
          fileId: input.fileId,
          after: { audience: input.audience, disposition: input.disposition },
        });
      },
    );
  }

  async tombstone(input: {
    workspaceId: string;
    actorId: string;
    requestId: string;
    fileId: string;
  }): Promise<{ status: 'tombstoned'; file: FileRow } | { status: 'not_found' }> {
    return this.database.withTenantTx(
      { workspaceId: input.workspaceId, actorId: input.actorId },
      async (tx) => {
        const [row] = await tx
          .update(files)
          .set({ status: 'deleted', deletedAt: new Date(), updatedAt: new Date() })
          .where(
            and(
              eq(files.workspaceId, input.workspaceId),
              eq(files.id, input.fileId),
              sql`${files.status} <> 'deleted'`,
            ),
          )
          .returning(fileColumns);
        if (!row) return { status: 'not_found' };
        // Every copy goes with the file, by the cleanup sweep (#82).
        await enqueueDeletedFile(tx, input.workspaceId, toFileRow(row));
        await writeAudit(tx, {
          workspaceId: input.workspaceId,
          actorId: input.actorId,
          requestId: input.requestId,
          action: 'file.deleted',
          fileId: input.fileId,
          after: { status: 'deleted' },
        });
        return { status: 'tombstoned', file: toFileRow(row) };
      },
    );
  }

  async cleanupExpired(input: {
    workspaceId: string;
    actorId: string;
    now: Date;
    graceSeconds: number;
  }): Promise<{ expiredIntents: number; cleanedObjects: string[] }> {
    return this.database.withTenantTx(
      { workspaceId: input.workspaceId, actorId: input.actorId },
      async (tx) => {
        const cutoff = new Date(input.now.getTime() - input.graceSeconds * 1000);
        // Abandoned intents (never finalized) past their expiry-plus-grace, and
        // verifying rows stuck past grace, are rejected so their staging/candidate
        // objects can be swept. Rejected objects past grace become tombstones.
        const expired = await tx
          .update(files)
          .set({ status: 'rejected', rejectReason: 'expired', updatedAt: new Date() })
          .where(
            and(
              eq(files.workspaceId, input.workspaceId),
              sql`${files.status} in ('uploading', 'verifying')`,
              lt(files.expiresAt, cutoff),
            ),
          )
          .returning({
            id: files.id,
            bucket: files.bucket,
            stagingKey: files.stagingKey,
            candidateKey: files.candidateKey,
          });
        const cleanedObjects = expired.flatMap((row) =>
          [row.stagingKey, row.candidateKey].filter((key): key is string => key !== null),
        );
        // Recorded in this transaction, so a failed or interrupted delete is retried (#82).
        await enqueueObjectDeletions(
          tx,
          input.workspaceId,
          expired.flatMap((row) =>
            fileObjectKeys({ ...row, objectKey: null }).map((objectKey) => ({
              bucket: row.bucket,
              objectKey,
              fileId: row.id,
              reason: 'upload_expired' as const,
            })),
          ),
          input.now,
        );
        return { expiredIntents: expired.length, cleanedObjects };
      },
    );
  }
}

/** Who releases or tombstones a change request's held files, in the caller's transaction. */
export interface HeldFilesInput {
  workspaceId: string;
  actorId: string;
  requestId: string;
  fileIds: readonly string[];
}

/**
 * One review of a file: the review row, the lead's timeline entry (unless the
 * customer's data is restricted) and the audit, in the caller's transaction.
 */
export async function insertFileReview(
  tx: TenantTransaction,
  input: {
    workspaceId: string;
    actorId: string;
    requestId: string;
    fileId: string;
    recordType: string;
    recordId: string;
    documentType: string;
    decision: FileReviewDecision;
    note?: string;
  },
): Promise<{
  id: string;
  decision: string;
  note: string | null;
  actorId: string;
  createdAt: Date;
}> {
  const [review] = await tx
    .insert(fileReviewEvents)
    .values({
      workspaceId: input.workspaceId,
      fileId: input.fileId,
      actorId: input.actorId,
      decision: input.decision,
      note: input.note ?? null,
    })
    .returning({
      id: fileReviewEvents.id,
      decision: fileReviewEvents.decision,
      note: fileReviewEvents.note,
      actorId: fileReviewEvents.actorId,
      createdAt: fileReviewEvents.createdAt,
    });
  if (!review) throw new Error('review insert did not return a row');
  if (input.recordType === 'lead') {
    // The decision goes on the lead's timeline too; the note stays on the review.
    const [lead] = await tx
      .select({ id: leads.id })
      .from(leads)
      .where(
        and(
          eq(leads.workspaceId, input.workspaceId),
          eq(leads.id, input.recordId),
          isNull(leads.customerDataRestrictedAt),
        ),
      )
      .limit(1);
    if (lead) {
      await tx.insert(leadActivities).values({
        workspaceId: input.workspaceId,
        leadId: lead.id,
        actorId: input.actorId,
        kind: 'document',
        data: {
          fileId: input.fileId,
          documentType: input.documentType,
          decision: input.decision,
        },
      });
    }
  }
  await writeAudit(tx, {
    workspaceId: input.workspaceId,
    actorId: input.actorId,
    requestId: input.requestId,
    action: 'file.reviewed',
    fileId: input.fileId,
    after: { decision: input.decision },
  });
  return review;
}

/**
 * Makes a change request's held files current (on approval): the flag is
 * cleared, the earlier current file of each type is superseded, and each is
 * audited `file.released`. In the caller's transaction, so it commits with
 * the decision. A file no longer held and available is skipped.
 */
export async function releaseHeldFiles(
  tx: TenantTransaction,
  input: HeldFilesInput,
): Promise<FileRow[]> {
  const released: FileRow[] = [];
  for (const fileId of input.fileIds) {
    // #81: the earlier current file is superseded, under the slot's lock
    // (taken before the row's), before this one stops being held and so
    // becomes current.
    const [held] = await tx
      .select({
        recordType: files.recordType,
        recordId: files.recordId,
        documentType: files.documentType,
      })
      .from(files)
      .where(
        and(
          eq(files.workspaceId, input.workspaceId),
          eq(files.id, fileId),
          eq(files.heldForChangeRequest, true),
          eq(files.status, 'available'),
        ),
      );
    if (!held) continue;
    const slot = { workspaceId: input.workspaceId, ...held };
    await lockDocumentSlot(tx, slot);
    await supersedeEarlier(tx, { ...slot, id: fileId });
    const [row] = await tx
      .update(files)
      .set({ heldForChangeRequest: false, updatedAt: new Date() })
      .where(
        and(
          eq(files.workspaceId, input.workspaceId),
          eq(files.id, fileId),
          eq(files.heldForChangeRequest, true),
          eq(files.status, 'available'),
        ),
      )
      .returning(fileColumns);
    if (!row) continue;
    const file = toFileRow(row);
    await writeAudit(tx, {
      workspaceId: input.workspaceId,
      actorId: input.actorId,
      requestId: input.requestId,
      action: 'file.released',
      fileId,
      after: { documentType: file.documentType, revision: file.revision },
    });
    released.push(file);
  }
  return released;
}

/**
 * Tombstones a change request's held files (on rejection), audited
 * `file.deleted`, in the caller's transaction, and records every copy for the
 * cleanup sweep; returns their object keys for the caller to delete at once
 * after commit (best effort; the sweep confirms).
 */
export async function tombstoneHeldFiles(
  tx: TenantTransaction,
  input: HeldFilesInput,
): Promise<string[]> {
  const objectKeys: string[] = [];
  for (const fileId of input.fileIds) {
    const [row] = await tx
      .update(files)
      .set({ status: 'deleted', deletedAt: new Date(), updatedAt: new Date() })
      .where(
        and(
          eq(files.workspaceId, input.workspaceId),
          eq(files.id, fileId),
          eq(files.heldForChangeRequest, true),
          sql`${files.status} <> 'deleted'`,
        ),
      )
      .returning(fileColumns);
    if (!row) continue;
    if (row.objectKey) objectKeys.push(row.objectKey);
    // Every copy, staging and candidate too, by the cleanup sweep (#108).
    await enqueueDeletedFile(tx, input.workspaceId, toFileRow(row));
    await writeAudit(tx, {
      workspaceId: input.workspaceId,
      actorId: input.actorId,
      requestId: input.requestId,
      action: 'file.deleted',
      fileId,
      after: { status: 'deleted', reason: 'change_request_rejected' },
    });
  }
  return objectKeys;
}

/**
 * Records every storage copy of a file just tombstoned for deletion, in the
 * caller's transaction: its staging, candidate and served objects (#82, #108).
 */
export async function enqueueDeletedFile(
  tx: TenantTransaction,
  workspaceId: string,
  file: Pick<FileRow, 'id' | 'bucket' | 'stagingKey' | 'candidateKey' | 'objectKey'> & {
    expiresAt?: Date;
  },
): Promise<void> {
  // A staging copy still waits out its upload link, so a late PUT cannot recreate it.
  const stagingNotBefore = file.expiresAt
    ? new Date(file.expiresAt.getTime() + STAGING_DELETE_MARGIN_MS)
    : undefined;
  await enqueueObjectDeletions(
    tx,
    workspaceId,
    fileObjectKeys(file).map((objectKey) => ({
      bucket: file.bucket,
      objectKey,
      fileId: file.id,
      reason: 'file_deleted' as const,
      ...(objectKey === file.stagingKey &&
      objectKey !== file.objectKey &&
      stagingNotBefore !== undefined
        ? { notBefore: stagingNotBefore }
        : {}),
    })),
  );
}

async function selectFile(
  tx: TenantTransaction,
  workspaceId: string,
  fileId: string,
): Promise<FileRow | undefined> {
  const [row] = await tx
    .select(fileColumns)
    .from(files)
    // Ids as literals: no bind parameters, so one round trip instead of two.
    .where(and(eq(files.workspaceId, uuidSql(workspaceId)), eq(files.id, uuidSql(fileId))));
  return row ? toFileRow(row) : undefined;
}

/** One record's document type: the slot that holds at most one current file (#81). */
export interface DocumentSlot {
  workspaceId: string;
  recordType: string;
  recordId: string;
  documentType: string;
}

/**
 * Serializes every write that makes a file current in one slot (attach,
 * release, import) until the transaction ends (#81). Under READ COMMITTED two
 * overlapping attaches would each supersede only what they saw and both stay
 * current; with the lock the second sees the first and supersedes it.
 */
export async function lockDocumentSlot(tx: TenantTransaction, slot: DocumentSlot): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`document_slot:${slot.workspaceId}:${slot.recordType}:${slot.recordId}:${slot.documentType}`}, 0))`,
  );
}

/**
 * Marks the current file of `file`'s slot superseded by `file`, so exactly
 * one current object exists per (record, documentType): called under the
 * slot's lock, before `file` itself becomes current, so the one-current index
 * (migration 0047) never sees two. A file held for a change request is not in
 * the slot until it is released.
 */
export async function supersedeEarlier(
  tx: TenantTransaction,
  file: DocumentSlot & { id: string },
): Promise<void> {
  await tx
    .update(files)
    .set({ supersededByFileId: file.id, updatedAt: new Date() })
    .where(
      and(
        eq(files.workspaceId, file.workspaceId),
        eq(files.recordType, file.recordType),
        eq(files.recordId, file.recordId),
        eq(files.documentType, file.documentType),
        eq(files.status, 'available'),
        eq(files.heldForChangeRequest, false),
        sql`${files.id} <> ${file.id}`,
        sql`${files.supersededByFileId} is null`,
      ),
    );
}

async function nextRevision(
  tx: TenantTransaction,
  workspaceId: string,
  recordType: string,
  recordId: string,
  documentType: string,
): Promise<number> {
  const [row] = await tx
    .select({ max: sql<number>`coalesce(max(${files.revision}), 0)::int` })
    .from(files)
    .where(
      and(
        eq(files.workspaceId, workspaceId),
        eq(files.recordType, recordType),
        eq(files.recordId, recordId),
        eq(files.documentType, documentType),
      ),
    );
  return (row?.max ?? 0) + 1;
}

async function writeAudit(
  tx: TenantTransaction,
  input: {
    workspaceId: string;
    actorId: string;
    requestId: string;
    action: string;
    fileId: string;
    after: Record<string, unknown>;
  },
): Promise<void> {
  await tx.insert(auditEvents).values({
    workspaceId: input.workspaceId,
    actorId: input.actorId,
    actorLabel: 'documents',
    action: input.action,
    entity: 'file',
    entityId: input.fileId,
    requestId: input.requestId,
    after: input.after,
  });
}

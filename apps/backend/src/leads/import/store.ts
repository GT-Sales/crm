import { createHash } from 'node:crypto';

import {
  editLeadTags,
  leadImportBatchSchema,
  leadImportRowResultSchema,
  type LeadImportBatch,
  type LeadImportRow,
  type LeadImportRowResult,
  type StartLeadImportRequest,
} from '@gt-sales/contracts';
import {
  auditEvents,
  contacts,
  leadImportBatches,
  leadImportRows,
  leads,
  withTenantTx,
  type TenantTransaction,
} from '@gt-sales/db';
import { keepLeadTags } from '../lead-tags.js';
import { and, asc, desc, eq, inArray, isNotNull, sql } from 'drizzle-orm';

import type { Scope, WriteScope } from '../../tenant-scope.js';
import { isActiveMember } from '../work-writes.js';
import {
  classifyLeadImportRows,
  countLeadImportRows,
  duplicateMatch,
  leadImportPhoneKey,
  preparedLeadSchema,
  prepareLeadImportRows,
  type ContactKeys,
  type PreparedLead,
} from './rows.js';

const PROCESS_SIZE = 100;
const STAGING_SIZE = 500;
const HISTORY_SIZE = 50;

type BatchRow = typeof leadImportBatches.$inferSelect;
type TransactionProvider = { withTenantTx: typeof withTenantTx };
type BatchScope = Scope & { batchId: string };

export class LeadImportError extends Error {
  constructor(
    readonly code:
      'feature_not_ready' | 'assignee_not_found' | 'lead_import_not_found' | 'idempotency_conflict',
    readonly status: 404 | 409 | 503,
  ) {
    super(code);
  }
}

function batchModel(row: BatchRow): LeadImportBatch {
  return leadImportBatchSchema.parse({
    id: row.id,
    fileName: row.fileName,
    actorId: row.actorId,
    createdAt: row.createdAt.toISOString(),
    counts: {
      total: row.total,
      unique: row.unique,
      duplicateExisting: row.duplicateExisting,
      duplicateInFile: row.duplicateInFile,
      invalid: row.invalid,
    },
    processed: row.processed,
    imported: row.imported,
    status: row.total === row.processed ? 'completed' : 'pending',
  });
}

function publicRow(row: LeadImportRowResult): LeadImportRowResult {
  return { rowNumber: row.rowNumber, status: row.status, messages: row.messages };
}

async function assertReady(tx: TenantTransaction) {
  const [row] = await tx.execute<{ ready: boolean }>(sql`
    select (
      coalesce(has_table_privilege(current_user, to_regclass('app.lead_import_batches'), 'SELECT'), false)
      and coalesce(has_table_privilege(current_user, to_regclass('app.lead_import_rows'), 'SELECT'), false)
      and to_regprocedure('app.lead_import_phone_key(text)') is not null
    ) as ready
  `);
  if (!row?.ready) throw new LeadImportError('feature_not_ready', 503);
}

async function lockImports(tx: TenantTransaction, workspaceId: string) {
  // Serializes import chunks for the same workspace, including chunks from
  // different batch ids. Look up existing leads only after acquiring the lock.
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${'lead-import:' + workspaceId}, 0))`,
  );
}

function batchFilter(scope: BatchScope) {
  return and(
    eq(leadImportBatches.workspaceId, scope.workspaceId),
    eq(leadImportBatches.id, scope.batchId),
  );
}

async function findBatch(tx: TenantTransaction, scope: BatchScope) {
  const [row] = await tx.select().from(leadImportBatches).where(batchFilter(scope));
  return row;
}

async function existingContacts(
  tx: TenantTransaction,
  workspaceId: string,
  records: readonly PreparedLead[],
): Promise<ContactKeys> {
  const emails = [...new Set(records.flatMap(({ email }) => (email ? [email] : [])))];
  const phones = [
    ...new Set(records.flatMap(({ phone }) => (phone ? [leadImportPhoneKey(phone)] : []))),
  ];
  const emailSql = sql.join(
    emails.map((email) => sql`${email}`),
    sql`, `,
  );
  const phoneSql = sql.join(
    phones.map((phone) => sql`${phone}`),
    sql`, `,
  );
  const rows = await tx.execute<{ key: string; kind: 'email' | 'phone' }>(sql`
    select distinct lower(btrim(email)) as key, 'email' as kind
    from app.leads
    where workspace_id = ${workspaceId}
      and lower(btrim(email)) = any(array[${emailSql}]::text[])
    union all
    select distinct app.lead_import_phone_key(phone) as key, 'phone' as kind
    from app.leads
    where workspace_id = ${workspaceId}
      and app.lead_import_phone_key(phone) = any(array[${phoneSql}]::text[])
  `);
  return {
    emails: new Set(rows.filter((row) => row.kind === 'email').map(({ key }) => key)),
    phones: new Set(rows.filter((row) => row.kind === 'phone').map(({ key }) => key)),
  };
}

async function classify(
  tx: TenantTransaction,
  workspaceId: string,
  input: readonly LeadImportRow[],
) {
  const prepared = prepareLeadImportRows(input);
  const existing = await existingContacts(
    tx,
    workspaceId,
    prepared.flatMap(({ pendingLead }) => (pendingLead ? [pendingLead] : [])),
  );
  return classifyLeadImportRows(prepared, existing);
}

function fingerprint(input: StartLeadImportRequest): string {
  return createHash('sha256').update(JSON.stringify(input)).digest('hex');
}

async function mergeContactIds(tx: TenantTransaction, records: readonly PreparedLead[]) {
  const values = records.flatMap(({ email, fullName, phone }) =>
    email ? [{ email, fullName, phone }] : [],
  );
  if (!values.length) return new Map<string, string>();
  // A global contact may already be shared by other workspaces. Import can
  // link to it, but never updates its existing details.
  values.sort((a, b) => a.email.localeCompare(b.email, 'en'));
  await tx.insert(contacts).values(values).onConflictDoNothing({ target: contacts.email });
  const matched = await tx
    .select({ email: contacts.email, id: contacts.id })
    .from(contacts)
    .where(
      inArray(
        contacts.email,
        values.map(({ email }) => email),
      ),
    );
  return new Map(matched.map(({ email, id }) => [email, id]));
}

export class LeadImportStore {
  constructor(private readonly database: TransactionProvider = { withTenantTx }) {}

  private withImportTx<T>(scope: Scope, work: (tx: TenantTransaction) => Promise<T>) {
    return this.database.withTenantTx(scope, async (tx) => {
      await assertReady(tx);
      return work(tx);
    });
  }

  preview(scope: Scope, rows: readonly LeadImportRow[]) {
    return this.withImportTx(scope, async (tx) => {
      const classified = await classify(tx, scope.workspaceId, rows);
      return { counts: countLeadImportRows(classified), rows: classified.map(publicRow) };
    });
  }

  start(scope: WriteScope, input: StartLeadImportRequest) {
    const { batchId, assignedActorId } = input;
    const batchScope = { ...scope, batchId };
    const requestFingerprint = fingerprint(input);
    return this.withImportTx(scope, async (tx) => {
      await lockImports(tx, scope.workspaceId);
      const previous = await findBatch(tx, batchScope);
      if (previous) {
        if (
          previous.actorId !== scope.actorId ||
          previous.requestFingerprint !== requestFingerprint
        ) {
          throw new LeadImportError('idempotency_conflict', 409);
        }
        return batchModel(previous);
      }
      if (assignedActorId && !(await isActiveMember(tx, scope.workspaceId, assignedActorId))) {
        throw new LeadImportError('assignee_not_found', 404);
      }
      const rows = await classify(tx, scope.workspaceId, input.rows);
      const counts = countLeadImportRows(rows);
      const [batch] = await tx
        .insert(leadImportBatches)
        .values({
          workspaceId: scope.workspaceId,
          id: batchId,
          actorId: scope.actorId,
          fileName: input.fileName,
          requestFingerprint,
          assignedActorId,
          tags: editLeadTags([], { add: input.tags }).tags,
          ...counts,
          processed: counts.total - counts.unique,
        })
        .returning();
      if (!batch) throw new Error('Batch creation did not return a row');
      // The import's tags join the site's list (the owner's action).
      await keepLeadTags(tx, scope.workspaceId, scope.actorId, batch.tags);
      for (let offset = 0; offset < rows.length; offset += STAGING_SIZE) {
        const chunk = rows.slice(offset, offset + STAGING_SIZE);
        await tx.insert(leadImportRows).values(
          chunk.map((row) => ({
            workspaceId: scope.workspaceId,
            batchId,
            ...row,
          })),
        );
      }

      await tx.insert(auditEvents).values({
        workspaceId: scope.workspaceId,
        actorId: scope.actorId,
        actorLabel: 'staff actor',
        action: 'lead.import_started',
        entity: 'lead_import_batch',
        entityId: batchId,
        requestId: scope.requestId,
        after: counts,
      });
      return batchModel(batch);
    });
  }

  process(scope: WriteScope & { batchId: string }) {
    return this.withImportTx(scope, async (tx) => {
      const { workspaceId, batchId } = scope;
      await lockImports(tx, workspaceId);
      const batch = await findBatch(tx, scope);
      if (!batch) throw new LeadImportError('lead_import_not_found', 404);
      if (batch.total === batch.processed) return batchModel(batch);

      const pending = await tx
        .select({ rowNumber: leadImportRows.rowNumber, lead: leadImportRows.pendingLead })
        .from(leadImportRows)
        .where(
          and(
            eq(leadImportRows.workspaceId, workspaceId),
            eq(leadImportRows.batchId, batchId),
            isNotNull(leadImportRows.pendingLead),
          ),
        )
        .orderBy(asc(leadImportRows.rowNumber))
        .limit(PROCESS_SIZE);
      if (!pending.length) throw new Error('An unfinished lead import has no pending rows');
      const records = pending.map((row) => ({
        rowNumber: row.rowNumber,
        lead: preparedLeadSchema.parse(row.lead),
      }));
      const existing = await existingContacts(
        tx,
        workspaceId,
        records.map(({ lead }) => lead),
      );
      const ready: PreparedLead[] = [];
      const duplicates: number[] = [];
      for (const { lead, rowNumber } of records) {
        if (duplicateMatch(lead, existing)) duplicates.push(rowNumber);
        else ready.push(lead);
      }

      if (ready.length) {
        const contactsByEmail = await mergeContactIds(tx, ready);
        // A member removed after staging leaves the remaining leads unassigned.
        const assignedActorId =
          batch.assignedActorId && (await isActiveMember(tx, workspaceId, batch.assignedActorId))
            ? batch.assignedActorId
            : null;
        const now = new Date();
        // Intentionally use the staff import path. Website-specific consent,
        // submission automations, analytics jobs and mail are not run here.
        const added = await tx
          .insert(leads)
          .values(
            ready.map(({ fullName, email, phone, payload }) => ({
              workspaceId,
              leadType: 'internet',
              status: 'submitted',
              stage: 'new',
              fullName,
              email,
              phone,
              payload: { schemaVersion: 1, payload },
              assignedActorId,
              tags: batch.tags,
              contactId: email ? contactsByEmail.get(email) : undefined,
              attribution: { importBatchId: batchId },
              consentVersion: 'not_recorded',
              submittedAt: now,
            })),
          )
          .returning({ id: leads.id });
        await tx.insert(auditEvents).values(
          added.map(({ id }) => ({
            workspaceId,
            actorId: scope.actorId,
            actorLabel: 'staff actor',
            action: 'lead.created',
            entity: 'lead',
            entityId: id,
            requestId: scope.requestId,
            after: {
              importBatchId: batchId,
              status: 'submitted',
              stage: 'new',
              leadType: 'internet',
            },
          })),
        );
      }

      await tx
        .update(leadImportRows)
        .set({ pendingLead: null })
        .where(
          and(
            eq(leadImportRows.workspaceId, workspaceId),
            eq(leadImportRows.batchId, batchId),
            inArray(
              leadImportRows.rowNumber,
              records.map(({ rowNumber }) => rowNumber),
            ),
          ),
        );

      if (duplicates.length) {
        await tx
          .update(leadImportRows)
          .set({
            status: 'duplicate_existing',
            messages: ['A CRM lead now has this email or phone.'],
          })
          .where(
            and(
              eq(leadImportRows.workspaceId, workspaceId),
              eq(leadImportRows.batchId, batchId),
              inArray(leadImportRows.rowNumber, duplicates),
            ),
          );
      }

      const [updated] = await tx
        .update(leadImportBatches)
        .set({
          imported: batch.imported + ready.length,
          processed: batch.processed + records.length,
          unique: batch.unique - duplicates.length,
          duplicateExisting: batch.duplicateExisting + duplicates.length,
        })
        .where(batchFilter(scope))
        .returning();
      if (!updated) throw new Error('Batch update did not return a row');
      if (updated.processed === updated.total) {
        await tx.insert(auditEvents).values({
          workspaceId,
          actorId: scope.actorId,
          actorLabel: 'staff actor',
          action: 'lead.import_completed',
          entity: 'lead_import_batch',
          entityId: batchId,
          requestId: scope.requestId,
          after: { imported: updated.imported, total: updated.total },
        });
      }
      return batchModel(updated);
    });
  }

  list(scope: Scope) {
    return this.withImportTx(scope, async (tx) => {
      const rows = await tx
        .select()
        .from(leadImportBatches)
        .where(eq(leadImportBatches.workspaceId, scope.workspaceId))
        .orderBy(desc(leadImportBatches.createdAt), desc(leadImportBatches.id))
        .limit(HISTORY_SIZE);
      return rows.map(batchModel);
    });
  }

  detail(scope: BatchScope) {
    return this.withImportTx(scope, async (tx) => {
      const batch = await findBatch(tx, scope);
      if (!batch) throw new LeadImportError('lead_import_not_found', 404);
      const rows = await tx
        .select({
          rowNumber: leadImportRows.rowNumber,
          status: leadImportRows.status,
          messages: leadImportRows.messages,
        })
        .from(leadImportRows)
        .where(
          and(
            eq(leadImportRows.workspaceId, scope.workspaceId),
            eq(leadImportRows.batchId, scope.batchId),
          ),
        )
        .orderBy(asc(leadImportRows.rowNumber));
      return {
        batch: batchModel(batch),
        rows: rows.map((row) => leadImportRowResultSchema.parse(row)),
      };
    });
  }
}

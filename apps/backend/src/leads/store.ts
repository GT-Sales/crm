import { and, eq, isNull, sql } from 'drizzle-orm';
import {
  auditEvents,
  contacts,
  draftGrants,
  leadActivities,
  leads,
  withTenantTx,
  type TenantTransaction,
} from '@gt-sales/db';
import {
  initialLeadStage,
  submittedLeadStage,
  isOrderLeadType,
  leadContactSchema,
  leadFormSchema,
  leadStatusSchema,
  leadTypeSchema,
  simOrderRef,
  type LeadAssigneeFilter,
  type LeadContact,
  type LeadForm,
  type LeadDraft,
  type LeadListItem,
  type LeadOrderIntake,
  type LeadPropertyFilter,
  type LeadStatus,
  type LeadSummary,
  type LeadView,
  type PropertyCatalog,
  type RawAttribution,
} from '@gt-sales/contracts';

import { emitAppEvent } from '../apps/emit.js';
import { fireFlows, readLiveFlows, runQueuedStarts } from '../automations/engine.js';
import type { BackgroundWork } from '../background-work.js';
import { writeDateTimers, writeTimers } from '../automations/timers.js';
import {
  customerEmailEnvironmentFromEnv,
  type CustomerEmailEnvironment,
} from '../email/senders.js';
import { loadPlanForFreeze } from '../plans/store.js';
import { sanitizeLogIdentifier } from '../http/logger.js';
import { credentialPermitsLeadType } from '../website/credential-schema.js';
import { issueOrderLink } from '../tracking/order-links.js';
import { draftSaveBody, draftSaveChanges } from './draft-changes.js';
import { sanitizeAttribution } from './attribution.js';
import {
  claimIdempotencyKey,
  completeIdempotencyKey,
  IdempotencyError,
  type IdempotencyInput,
} from './idempotency.js';
import { isPlanAvailable, submittedOrder, toLeadOrder } from './order.js';
import { nextSiteNumber } from './site-counter.js';
import { submittedAtReady } from './submitted-at-schema.js';
import { selectLeadPage } from './staff-queries.js';
import { generateDraftGrantToken, hashDraftGrantToken } from './token.js';
import { checkLeadForm, checkLeadSubmit, isClosingStage, type LeadIntakeProblem } from './types.js';

/** Long enough for a customer to leave and resume the form later. */
const DEFAULT_DRAFT_GRANT_TTL_SECONDS = 60 * 60 * 24 * 30;

/**
 * Why a website lead with an order was refused: `invalid_request`, its type
 * takes no order; `plan_not_available`, the plan is not one this site sells
 * for the type right now (another site's, inactive or of another type). Thrown
 * inside the intake transaction, so nothing is stored, and kept out of
 * `CreateLeadResult` so every caller keeps reading the lead it created.
 */
export class OrderIntakeError extends Error {
  constructor(readonly code: 'invalid_request' | 'plan_not_available') {
    super(`lead order refused: ${code}`);
    this.name = 'OrderIntakeError';
  }
}

/**
 * The create's `externalRef` is already held by another lead of the site and
 * type (`leads_workspace_type_external_ref_unique`): a website's own reference
 * used twice, or a counter-issued number an import committed at the same
 * moment. The transaction rolled back, so the counter gave its number back.
 */
/** A website-chosen lead id that a lead already has (any site): `409 lead_id_taken`. */
export class LeadIdTakenError extends Error {
  readonly code = 'lead_id_taken';
  constructor() {
    super('lead id already taken');
    this.name = 'LeadIdTakenError';
  }
}

function isLeadIdViolation(error: unknown): boolean {
  for (let current: unknown = error, depth = 0; depth < 3; depth += 1) {
    if (typeof current !== 'object' || current === null) return false;
    if (
      'code' in current &&
      current.code === '23505' &&
      'constraint_name' in current &&
      current.constraint_name === 'leads_pkey'
    ) {
      return true;
    }
    current = 'cause' in current ? current.cause : undefined;
  }
  return false;
}

/** Issue #84: the website key is not permitted this lead type; nothing was written. */
export class LeadTypeNotPermittedError extends Error {
  readonly code = 'lead_type_not_permitted';
  constructor() {
    super('lead type not permitted for this website credential');
    this.name = 'LeadTypeNotPermittedError';
  }
}

export class ExternalRefTakenError extends Error {
  readonly code = 'external_ref_taken';
  constructor() {
    super('lead external reference already taken');
    this.name = 'ExternalRefTakenError';
  }
}

const EXTERNAL_REF_UNIQUE = 'leads_workspace_type_external_ref_unique';

/** A unique violation of the leads' reference index, from postgres-js or wrapped by drizzle. */
function isExternalRefViolation(error: unknown): boolean {
  for (let current: unknown = error, depth = 0; depth < 3; depth += 1) {
    if (typeof current !== 'object' || current === null) return false;
    if (
      'code' in current &&
      current.code === '23505' &&
      'constraint_name' in current &&
      current.constraint_name === EXTERNAL_REF_UNIQUE
    ) {
      return true;
    }
    current = 'cause' in current ? current.cause : undefined;
  }
  return false;
}

export interface CreateLeadInput {
  workspaceId: string;
  actorId: string;
  requestId: string;
  leadType: string;
  /** The website's own id for the lead; the CRM's when absent. */
  leadId?: string;
  externalRef?: string;
  contact?: LeadContact;
  form?: LeadForm;
  attribution?: RawAttribution;
  consentVersion: string;
  /** Create the lead already `submitted`, with no draft grant (a one-shot form). */
  submit?: boolean;
  /** An order lead type's plan; frozen when the lead is submitted. */
  order?: LeadOrderIntake;
  /**
   * The website key making the lead, when one is (issue #84): its permitted
   * lead types are checked first and a type outside them throws
   * `LeadTypeNotPermittedError` before anything is written. Absent for the
   * scheduler's intake check, which is no website key.
   */
  websiteCredentialId?: string;
  /**
   * The hashed idempotency key and body fingerprint of a website submit. A
   * retry with both replays the first lead; a key reused with another body
   * throws `IdempotencyError`.
   */
  idempotency?: IdempotencyInput;
}

export interface CreateLeadResult {
  lead: LeadSummary;
  /**
   * `null` for a lead created submitted: there is no draft to resume. A
   * replayed draft gets a fresh grant, since the first token is never stored.
   */
  grant: { token: string; expiresAt: string } | null;
  /** True when the idempotency key had already created this lead. */
  replayed: boolean;
}

export type UpdateLeadOutcome =
  /** `replayed`: the idempotency key had already submitted this lead. */
  | {
      status: 'updated';
      lead: LeadSummary;
      replayed?: true;
      orderLink?: { token: string; expiresAt: string } | null;
    }
  | { status: 'grant_invalid' }
  | { status: 'grant_expired' }
  | { status: 'draft_submitted' }
  /** The website key is not permitted the draft's lead type (issue #84); nothing was written. */
  | { status: 'lead_type_not_permitted' }
  /** The lead's type takes no order. */
  | { status: 'order_not_allowed' }
  /** The plan named, or the one the draft holds at submission, is not one the site sells now. */
  | { status: 'plan_not_available' }
  /** The idempotency key was used with another body or for another lead. */
  | { status: 'idempotency_conflict' }
  /** The idempotency key is claimed by a request that never completed. */
  | { status: 'idempotency_in_progress' }
  /**
   * The save would leave the lead unfit for its type: its form is not the
   * type's (`form`), or a submission lacks what the type needs to be worked
   * (`checkLeadSubmit`). Nothing was written; `problem` names the part only.
   */
  | { status: 'submission_incomplete'; problem: LeadIntakeProblem };

export interface UpdateLeadInput {
  workspaceId: string;
  actorId: string;
  requestId: string;
  leadId: string;
  grantToken: string;
  contact?: LeadContact;
  form?: LeadForm;
  attribution?: RawAttribution;
  consentVersion?: string;
  /** An order lead type's plan; replaces the draft's, frozen at submission. */
  order?: LeadOrderIntake;
  /** Submit the draft with this save: its plan is frozen and the grant edits nothing more. */
  submit?: boolean;
  /** Present when a submitting website credential has tracking scope and asks for a link. */
  orderLinkSecret?: string | undefined;
  /** As on `CreateLeadInput`: the saving website key, whose lead types must include the draft's. */
  websiteCredentialId?: string;
  /** As on `CreateLeadInput`; honoured only with `submit: true`. */
  idempotency?: IdempotencyInput;
}

export interface ListLeadsInput {
  workspaceId: string;
  actorId: string;
  status?: LeadStatus;
  leadType?: string;
  stage?: string;
  assignee?: LeadAssigneeFilter;
  /** Name, email, phone or external reference; only for callers who may see contacts. */
  search?: string;
  importBatchId?: string;
  view?: LeadView;
  /** Only leads with a follow-up due by this calendar day, the most overdue first. */
  dueBy?: string;
  /** Validated property filters; only for callers who may see contacts. */
  where?: readonly LeadPropertyFilter[];
  /** Validated sort string (`<field>:<asc|desc>`); property sorts require contact access. */
  sort?: string;
  /** Validated property keys to include in each row's `properties` map (at most 6). */
  columns?: readonly string[];
  /** The site's property catalogue the filters, sort and columns were validated against. */
  catalog: PropertyCatalog;
  page?: number;
  pageSize?: number;
}

export interface ListLeadsResult {
  leads: LeadListItem[];
  page: { page: number; pageSize: number; total: number };
}

export interface LeadStore {
  readLead(
    input: Pick<UpdateLeadInput, 'workspaceId' | 'actorId' | 'leadId' | 'grantToken'>,
  ): Promise<ReadLeadOutcome>;
  createLead(input: CreateLeadInput): Promise<CreateLeadResult>;
  updateLead(input: UpdateLeadInput): Promise<UpdateLeadOutcome>;
  listLeads(input: ListLeadsInput): Promise<ListLeadsResult>;
}

export type ReadLeadOutcome =
  | { status: 'read'; draft: LeadDraft }
  | { status: 'grant_invalid' | 'grant_expired' | 'draft_submitted' };

type LeadDatabase = Pick<import('@gt-sales/db').DatabaseClient, 'withTenantTx'>;

const defaultLeadDatabase: LeadDatabase = { withTenantTx };

function toSummary(row: {
  id: string;
  workspaceId: string;
  status: string;
  externalRef: string | null;
  updatedAt: Date;
}): LeadSummary {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    status: leadStatusSchema.parse(row.status),
    externalRef: row.externalRef,
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** What every summary is read from: the lead row's own columns. */
const summaryColumns = {
  id: leads.id,
  workspaceId: leads.workspaceId,
  status: leads.status,
  externalRef: leads.externalRef,
  updatedAt: leads.updatedAt,
};

/**
 * The reference a new lead is stored under: the website's own when it sent
 * one; else, for a SIM order, the next `MS-<n>` from the site's counter; else
 * none.
 */
async function intakeExternalRef(
  tx: TenantTransaction,
  input: CreateLeadInput,
): Promise<string | null> {
  if (input.externalRef !== undefined) return input.externalRef;
  if (input.leadType !== 'sim_order') return null;
  return simOrderRef(await nextSiteNumber(tx, input.workspaceId, 'sim_order_ref'));
}

/**
 * The merge key for contacts (owner decision 2026-10-25): email only, trimmed
 * and lower-cased. Gmail dots and `+tags` are deliberately kept — stripping
 * them would merge people who never shared an address.
 */
export function normalizeContactEmail(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * Finds or creates the global contact for an email and refreshes the name,
 * phone and country from the latest submission when they are present. Runs
 * inside the tenant transaction; the `contacts` policy only requires a
 * verified actor, which `withTenantTx` guarantees.
 */
export async function upsertContact(
  tx: TenantTransaction,
  contact: LeadContact & { email: string },
): Promise<string> {
  const [row] = await tx
    .insert(contacts)
    .values({
      email: normalizeContactEmail(contact.email),
      fullName: contact.fullName ?? null,
      phone: contact.phone ?? null,
      countryCode: contact.countryCode ?? null,
    })
    .onConflictDoUpdate({
      target: contacts.email,
      set: {
        fullName: sql`coalesce(excluded.full_name, ${contacts.fullName})`,
        phone: sql`coalesce(excluded.phone, ${contacts.phone})`,
        countryCode: sql`coalesce(excluded.country_code, ${contacts.countryCode})`,
        updatedAt: new Date(),
      },
    })
    .returning({ id: contacts.id });
  if (!row) throw new Error('contact upsert did not return a row');
  return row.id;
}

/**
 * The order a new website lead stores, or undefined when it names no plan:
 * submitted, the plan frozen now; a draft, the plan and quantity only (frozen
 * at its submission). Throws `OrderIntakeError` for a type with no order or a
 * plan the site does not sell for it now.
 */
async function intakeOrder(
  tx: TenantTransaction,
  input: CreateLeadInput,
): Promise<Record<string, unknown> | undefined> {
  if (!input.order) return undefined;
  if (!isOrderLeadType(input.leadType)) throw new OrderIntakeError('invalid_request');
  const found = await loadPlanForFreeze(tx, input.workspaceId, input.order.planId);
  if (!isPlanAvailable(found, input.leadType)) throw new OrderIntakeError('plan_not_available');
  return input.submit
    ? submittedOrder(found, input.order.quantity, new Date())
    : { planId: input.order.planId, quantity: input.order.quantity };
}

/**
 * The timeline's word that the website's submission moved the lead to its
 * submitted stage (a SIM order from Incomplete to Pending, or a draft out of
 * the closing stage staff put it in), by the website's credential. Its id is
 * the occurrence of the stage the submission entered (R4).
 */
async function recordSubmittedMove(
  tx: TenantTransaction,
  scope: { workspaceId: string; actorId: string },
  leadId: string,
): Promise<{ id: string; createdAt: Date }> {
  const [row] = await tx
    .insert(leadActivities)
    .values({
      workspaceId: scope.workspaceId,
      leadId,
      actorId: scope.actorId,
      kind: 'system',
      data: { event: 'submitted' },
    })
    .returning({ id: leadActivities.id, createdAt: leadActivities.createdAt });
  if (!row) throw new Error('activity insert did not return a row');
  return row;
}

/** A new draft grant for a lead; only its hash is stored, so the token is returned once. */
async function issueDraftGrant(
  tx: TenantTransaction,
  workspaceId: string,
  leadId: string,
): Promise<{ token: string; expiresAt: string }> {
  const { token, tokenHash } = generateDraftGrantToken();
  const expiresAt = new Date(Date.now() + DEFAULT_DRAFT_GRANT_TTL_SECONDS * 1000);
  await tx.insert(draftGrants).values({ workspaceId, leadId, tokenHash, expiresAt });
  return { token, expiresAt: expiresAt.toISOString() };
}

/**
 * The result a replayed keyed create returns: the lead the key created, as a
 * fresh create would have described it. A draft still open gets a new grant
 * (the first token was never stored); a submitted, deleted or restricted lead
 * gets none. Nothing else is written.
 */
async function replayCreatedLead(
  tx: TenantTransaction,
  workspaceId: string,
  leadId: string,
): Promise<CreateLeadResult> {
  const [row] = await tx
    .select({
      ...summaryColumns,
      deletedAt: leads.deletedAt,
      customerDataRestrictedAt: leads.customerDataRestrictedAt,
    })
    .from(leads)
    .where(and(eq(leads.workspaceId, workspaceId), eq(leads.id, leadId)))
    .limit(1);
  if (!row) throw new Error('idempotency_lead_missing');
  const open =
    row.status === 'incomplete' && row.deletedAt === null && row.customerDataRestrictedAt === null;
  return {
    lead: toSummary(row),
    grant: open ? await issueDraftGrant(tx, workspaceId, row.id) : null,
    replayed: true,
  };
}

/**
 * A refused update, thrown so its transaction rolls back: an idempotency key
 * claimed earlier in it is then never left pending. `updateLead` returns the
 * outcome.
 */
class UpdateRefused extends Error {
  constructor(readonly outcome: UpdateLeadOutcome) {
    super(`lead update refused: ${outcome.status}`);
    this.name = 'UpdateRefused';
  }
}

/** The `payload` of a stored form envelope, or null when the lead holds none. */
function storedPayload(stored: unknown): Readonly<Record<string, unknown>> | null {
  const form = leadFormSchema.safeParse(stored);
  return form.success ? form.data.payload : null;
}

/** The plan and quantity a draft of an order type was saved with, when it names a plan. */
function resumedOrder(leadType: string, stored: unknown): { order?: LeadOrderIntake } {
  if (!isOrderLeadType(leadType)) return {};
  const order = toLeadOrder(stored);
  return order.planId === null ? {} : { order: { planId: order.planId, quantity: order.quantity } };
}

export class DatabaseLeadStore implements LeadStore {
  constructor(
    private readonly database: LeadDatabase = defaultLeadDatabase,
    /** What customer mail needs from the deployment: the provider, the hash secret, fallback senders. */
    private readonly emailEnvironment: CustomerEmailEnvironment = customerEmailEnvironmentFromEnv(),
    /**
     * Where a submit's flows run. Given, the submit answers without waiting for
     * them (the website's customer is waiting); absent, it waits.
     */
    private readonly background?: BackgroundWork,
  ) {}

  /**
   * The flows a website submission fires, as the website's credential: the
   * `lead_submitted` ones (once per lead, `submitted`), then the stage the
   * submission entered (R4: the submitted move's entry id, or
   * `submitted:stage` for a type that does not move). Their skips are
   * recorded as runs; nobody on the website is told. A replayed submit never
   * reaches here.
   */
  private async fireSubmitFlows(
    tx: TenantTransaction,
    input: { workspaceId: string; actorId: string; requestId: string },
    lead: { id: string; leadType: string; stage: string },
    moved: { id: string; createdAt: Date } | undefined,
    queued: string[],
  ): Promise<void> {
    const at = moved?.createdAt ?? new Date();
    const base = { leadId: lead.id, leadType: lead.leadType, stage: lead.stage, depth: 0 };
    const occurrence = moved?.id ?? 'submitted:stage';
    // The time triggers' clocks the submission starts: after it, and the stay in its stage.
    const timers = { workspaceId: input.workspaceId, leadId: lead.id, leadType: lead.leadType };
    await emitAppEvent(tx, input.workspaceId, {
      event: 'lead.created',
      leadId: lead.id,
      // The lead itself: a lead is submitted once.
      eventId: lead.id,
      at,
      by: { kind: 'customer', name: null },
    });
    // Read once for the timers and the events: each read is a round trip the customer waits for.
    const flows = await readLiveFlows(tx, input.workspaceId);
    if (flows.length === 0) return;
    await writeTimers(tx, { ...timers, event: { kind: 'submitted', at } }, flows);
    await writeTimers(
      tx,
      { ...timers, event: { kind: 'stage_entered', stage: lead.stage, occurrence, at } },
      flows,
    );
    await writeDateTimers(tx, timers, flows);
    // ENG-5: the runs are queued here and run after the submit commits.
    await fireFlows(
      tx,
      { ...input, environment: this.emailEnvironment, queued },
      [
        {
          ...base,
          kind: 'lead_submitted',
          occurrence: 'submitted',
          chain: [],
          parentRunId: null,
          at,
        },
        {
          ...base,
          kind: 'stage_entered',
          occurrence,
          chain: [],
          parentRunId: null,
          at,
        },
      ],
      flows,
    );
  }

  async readLead(
    input: Pick<UpdateLeadInput, 'workspaceId' | 'actorId' | 'leadId' | 'grantToken'>,
  ): Promise<ReadLeadOutcome> {
    return this.database.withTenantTx(
      { workspaceId: input.workspaceId, actorId: input.actorId },
      async (tx) => {
        const [row] = await tx
          .select({
            lead: leads,
            expiresAt: draftGrants.expiresAt,
            revokedAt: draftGrants.revokedAt,
          })
          .from(draftGrants)
          .innerJoin(
            leads,
            and(eq(leads.workspaceId, draftGrants.workspaceId), eq(leads.id, draftGrants.leadId)),
          )
          .where(
            and(
              eq(draftGrants.workspaceId, input.workspaceId),
              isNull(leads.customerDataRestrictedAt),
              isNull(leads.deletedAt),
              eq(draftGrants.leadId, input.leadId),
              eq(draftGrants.tokenHash, hashDraftGrantToken(input.grantToken)),
            ),
          )
          .limit(1);
        if (!row) return { status: 'grant_invalid' };
        if (row.revokedAt || row.expiresAt.getTime() <= Date.now())
          return { status: 'grant_expired' };
        if (row.lead.status !== 'incomplete') return { status: 'draft_submitted' };
        return {
          status: 'read',
          draft: {
            leadId: row.lead.id,
            leadType: leadTypeSchema.parse(row.lead.leadType),
            contact: leadContactSchema.parse({
              fullName: row.lead.fullName ?? undefined,
              email: row.lead.email ?? undefined,
              phone: row.lead.phone ?? undefined,
              countryCode: row.lead.countryCode ?? undefined,
            }),
            form: row.lead.payload === null ? null : leadFormSchema.parse(row.lead.payload),
            ...resumedOrder(row.lead.leadType, row.lead.orderDetails),
          },
        };
      },
    );
  }

  async createLead(input: CreateLeadInput): Promise<CreateLeadResult> {
    try {
      return await this.createLeadInTransaction(input);
    } catch (error) {
      if (input.leadId !== undefined && isLeadIdViolation(error)) throw new LeadIdTakenError();
      if (!isExternalRefViolation(error)) throw error;
      if (input.externalRef === undefined) {
        // A counter-issued number that a concurrent write took: ids only, never the lead.
        console.warn(
          JSON.stringify({
            event: 'site_counter_collision',
            workspaceId: sanitizeLogIdentifier(input.workspaceId) ?? 'unknown',
            requestId: sanitizeLogIdentifier(input.requestId) ?? 'unknown',
          }),
        );
      }
      throw new ExternalRefTakenError();
    }
  }

  /**
   * ENG-5: the submit's flows, after it committed; the tick runs any left
   * behind. With `background` the submit does not wait for them.
   */
  private async runSubmitFlows(
    input: { workspaceId: string; actorId: string; requestId: string },
    queued: readonly string[],
  ): Promise<void> {
    if (queued.length === 0) return;
    const run = async (): Promise<void> => {
      await runQueuedStarts(
        this.database,
        {
          workspaceId: input.workspaceId,
          actorId: input.actorId,
          requestId: input.requestId,
          environment: this.emailEnvironment,
        },
        queued,
      );
    };
    if (this.background) this.background.run(run);
    else await run();
  }

  private async createLeadInTransaction(input: CreateLeadInput): Promise<CreateLeadResult> {
    const queued: string[] = [];
    const result = await this.database.withTenantTx(
      { workspaceId: input.workspaceId, actorId: input.actorId },
      async (tx) => {
        const now = new Date();
        // Before the claim, the number and the contact: a key that may not
        // send this type creates nothing at all.
        if (
          input.websiteCredentialId !== undefined &&
          !(await credentialPermitsLeadType(tx, {
            workspaceId: input.workspaceId,
            credentialId: input.websiteCredentialId,
            leadType: input.leadType,
          }))
        ) {
          throw new LeadTypeNotPermittedError();
        }
        // The claim comes first: a concurrent duplicate waits here, on the
        // key's unique index, before touching the contact or the lead.
        let claimId: string | undefined;
        if (input.idempotency) {
          const claim = await claimIdempotencyKey(tx, {
            ...input.idempotency,
            workspaceId: input.workspaceId,
            now,
          });
          if (claim.kind === 'conflict') throw new IdempotencyError('idempotency_conflict');
          if (claim.kind === 'in_progress') throw new IdempotencyError('idempotency_in_progress');
          if (claim.kind === 'replay')
            return replayCreatedLead(tx, input.workspaceId, claim.leadId);
          claimId = claim.id;
        }

        const attribution = sanitizeAttribution(input.attribution);
        const status = input.submit ? 'submitted' : 'incomplete';
        // A submitted SIM order is Pending at once; a draft and every other type start at the first stage.
        const firstStage = initialLeadStage(input.leadType);
        const stage = input.submit ? submittedLeadStage(input.leadType) : firstStage;
        const orderDetails = await intakeOrder(tx, input);
        // Numbered after the claim and the order check, so a replay or a
        // refused create takes no number.
        const externalRef = await intakeExternalRef(tx, input);
        const contactId = input.contact?.email
          ? await upsertContact(tx, { ...input.contact, email: input.contact.email })
          : null;

        const [leadRow] = await tx
          .insert(leads)
          .values({
            ...(input.leadId !== undefined ? { id: input.leadId } : {}),
            workspaceId: input.workspaceId,
            leadType: input.leadType,
            status,
            stage,
            fullName: input.contact?.fullName,
            email: input.contact?.email,
            phone: input.contact?.phone,
            countryCode: input.contact?.countryCode,
            contactId,
            externalRef,
            payload: input.form ?? null,
            attribution,
            consentVersion: input.consentVersion,
            ...(orderDetails ? { orderDetails } : {}),
            // When the customer submitted it, for order tracking (#94).
            ...(input.submit && (await submittedAtReady(tx)) ? { submittedAt: now } : {}),
          })
          .returning(summaryColumns);
        if (!leadRow) throw new Error('lead insert did not return a row');

        await tx.insert(auditEvents).values({
          workspaceId: input.workspaceId,
          actorId: input.actorId,
          actorLabel: 'website credential',
          action: 'lead.created',
          entity: 'lead',
          entityId: leadRow.id,
          requestId: input.requestId,
          after: {
            status,
            stage,
            leadType: input.leadType,
            externalRef,
            contactId,
            consentVersion: input.consentVersion,
            ...(orderDetails ? { order: orderDetails } : {}),
          },
        });
        const moved =
          stage !== firstStage ? await recordSubmittedMove(tx, input, leadRow.id) : undefined;
        if (input.submit) {
          await this.fireSubmitFlows(
            tx,
            input,
            { id: leadRow.id, leadType: input.leadType, stage },
            moved,
            queued,
          );
        }

        if (claimId) {
          await completeIdempotencyKey(tx, {
            workspaceId: input.workspaceId,
            id: claimId,
            leadId: leadRow.id,
            now,
          });
        }

        // Websites keep their own conversion events (docs/PLAN.md §5.10: the
        // server-side analytics sink was dropped), so intake queues no
        // analytics job; one with no provider would only fail.
        if (input.submit) return { lead: toSummary(leadRow), grant: null, replayed: false };

        return {
          lead: toSummary(leadRow),
          grant: await issueDraftGrant(tx, input.workspaceId, leadRow.id),
          replayed: false,
        };
      },
    );
    await this.runSubmitFlows(input, queued);
    return result;
  }

  async updateLead(input: UpdateLeadInput): Promise<UpdateLeadOutcome> {
    try {
      return await this.updateLeadInTransaction(input);
    } catch (error) {
      if (error instanceof UpdateRefused) return error.outcome;
      throw error;
    }
  }

  private async updateLeadInTransaction(input: UpdateLeadInput): Promise<UpdateLeadOutcome> {
    const queued: string[] = [];
    const outcome = await this.database.withTenantTx<UpdateLeadOutcome>(
      { workspaceId: input.workspaceId, actorId: input.actorId },
      async (tx) => {
        const tokenHash = hashDraftGrantToken(input.grantToken);
        // Matching on lead_id AND token_hash together means a real grant that
        // simply belongs to a *different* lead is indistinguishable from a
        // forged token — both resolve to zero rows. Joining the lead lets a
        // submitted draft be rejected before any write. Lock through the save
        // so submission and edits cannot act on an earlier incomplete status.
        const [grant] = await tx
          .select({
            id: draftGrants.id,
            expiresAt: draftGrants.expiresAt,
            revokedAt: draftGrants.revokedAt,
            leadStatus: leads.status,
            leadStage: leads.stage,
            leadExternalRef: leads.externalRef,
            leadUpdatedAt: leads.updatedAt,
            leadFullName: leads.fullName,
            leadEmail: leads.email,
            leadPhone: leads.phone,
            leadCountryCode: leads.countryCode,
            leadType: leads.leadType,
            leadPayload: leads.payload,
            orderDetails: leads.orderDetails,
          })
          .from(draftGrants)
          .innerJoin(
            leads,
            and(eq(leads.workspaceId, draftGrants.workspaceId), eq(leads.id, draftGrants.leadId)),
          )
          .where(
            and(
              eq(draftGrants.workspaceId, input.workspaceId),
              isNull(leads.customerDataRestrictedAt),
              isNull(leads.deletedAt),
              eq(draftGrants.leadId, input.leadId),
              eq(draftGrants.tokenHash, tokenHash),
            ),
          )
          .limit(1)
          .for('update');

        if (!grant) return { status: 'grant_invalid' };
        // A draft of a type the key is no longer (or never was) permitted is
        // neither saved nor submitted through it.
        if (
          input.websiteCredentialId !== undefined &&
          !(await credentialPermitsLeadType(tx, {
            workspaceId: input.workspaceId,
            credentialId: input.websiteCredentialId,
            leadType: grant.leadType,
          }))
        ) {
          return { status: 'lead_type_not_permitted' };
        }

        // A keyed submit claims its key under the grant lock, so a retry of
        // the same submit waits for the first and then replays it. Every
        // refusal below throws `UpdateRefused`, rolling the claim back.
        const now = new Date();
        const orderLinkSecret =
          input.submit && grant.leadType === 'sim_order' ? input.orderLinkSecret : undefined;
        const idempotency = input.submit ? input.idempotency : undefined;
        let claimId: string | undefined;
        if (idempotency) {
          const claim = await claimIdempotencyKey(tx, {
            ...idempotency,
            workspaceId: input.workspaceId,
            now,
          });
          if (claim.kind === 'conflict') return { status: 'idempotency_conflict' };
          if (claim.kind === 'in_progress') return { status: 'idempotency_in_progress' };
          if (claim.kind === 'replay') {
            // The key submitted another lead, or never submitted this one.
            if (claim.leadId !== input.leadId || grant.leadStatus === 'incomplete') {
              return { status: 'idempotency_conflict' };
            }
            const lead = toSummary({
              id: input.leadId,
              workspaceId: input.workspaceId,
              status: grant.leadStatus,
              externalRef: grant.leadExternalRef,
              updatedAt: grant.leadUpdatedAt,
            });
            const orderLink = orderLinkSecret
              ? await issueOrderLink(tx, { ...input, secret: orderLinkSecret, now, replayed: true })
              : null;
            return { status: 'updated', lead, replayed: true, orderLink };
          }
          claimId = claim.id;
        }

        if (grant.revokedAt !== null || grant.expiresAt.getTime() <= Date.now()) {
          throw new UpdateRefused({ status: 'grant_expired' });
        }
        // A submitted draft's grant must not authorise further edits to the
        // lead's contact, form or attribution.
        if (grant.leadStatus !== 'incomplete') {
          throw new UpdateRefused({ status: 'draft_submitted' });
        }

        // The form, the submission and the order are settled before anything
        // is written, so a refusal changes nothing.
        const form = checkLeadForm(grant.leadType, input.form);
        if (!form.ok) {
          throw new UpdateRefused({ status: 'submission_incomplete', problem: form.problem });
        }
        const updates: Partial<typeof leads.$inferInsert> = { updatedAt: now };
        const changedFields: string[] = [];
        if (input.order && !isOrderLeadType(grant.leadType)) {
          throw new UpdateRefused({ status: 'order_not_allowed' });
        }
        const draftOrder = toLeadOrder(grant.orderDetails);
        const planId = input.order?.planId ?? draftOrder.planId;
        const quantity = input.order?.quantity ?? draftOrder.quantity;
        if (input.submit) {
          const ready = checkLeadSubmit(grant.leadType, {
            contact: {
              fullName: input.contact?.fullName ?? grant.leadFullName ?? undefined,
              email: input.contact?.email ?? grant.leadEmail ?? undefined,
              phone: input.contact?.phone ?? grant.leadPhone ?? undefined,
            },
            payload: input.form?.payload ?? storedPayload(grant.leadPayload),
            planId,
          });
          if (!ready.ok) {
            throw new UpdateRefused({ status: 'submission_incomplete', problem: ready.problem });
          }
        }
        let planName: string | null = null;
        if (planId !== null && (input.order || input.submit)) {
          const found = await loadPlanForFreeze(tx, input.workspaceId, planId);
          if (!isPlanAvailable(found, grant.leadType)) {
            throw new UpdateRefused({ status: 'plan_not_available' });
          }
          planName = found.plan.name;
          // A draft keeps the plan and quantity only; submission freezes the plan as sold now.
          updates.orderDetails = input.submit
            ? submittedOrder(found, quantity, now)
            : { planId, quantity };
          changedFields.push('order');
        }
        // A submission stands at the type's submitted stage: a SIM order moves
        // from Incomplete to Pending. A draft staff moved into a closing stage
        // (no rescue, so the customer could still finish it) is a fresh
        // submission too, and leaves that stage for the submitted one (the
        // first stage, for every type but a SIM order). Any other staff move
        // submits the lead, so a draft stands nowhere else.
        const movedOnSubmit =
          input.submit === true &&
          submittedLeadStage(grant.leadType) !== grant.leadStage &&
          (grant.leadStage === initialLeadStage(grant.leadType) ||
            isClosingStage(grant.leadType, grant.leadStage));
        if (input.submit) {
          updates.status = 'submitted';
          changedFields.push('status');
          // When the customer submitted it, for order tracking (#94).
          if (await submittedAtReady(tx)) updates.submittedAt = now;
        }
        if (movedOnSubmit) {
          updates.stage = submittedLeadStage(grant.leadType);
          changedFields.push('stage');
        }
        if (input.contact) {
          if (input.contact.fullName !== undefined) updates.fullName = input.contact.fullName;
          if (input.contact.email !== undefined) updates.email = input.contact.email;
          if (input.contact.phone !== undefined) updates.phone = input.contact.phone;
          if (input.contact.countryCode !== undefined) {
            updates.countryCode = input.contact.countryCode;
          }
          changedFields.push('contact');
          // Re-resolve the person whenever an email is known: a draft that
          // started anonymous joins its contact as soon as the address arrives.
          const email = input.contact.email ?? grant.leadEmail ?? undefined;
          if (email) {
            updates.contactId = await upsertContact(tx, { ...input.contact, email });
            changedFields.push('contactId');
          }
        }
        if (input.form !== undefined) {
          updates.payload = input.form;
          changedFields.push('form');
        }
        if (input.consentVersion !== undefined) {
          updates.consentVersion = input.consentVersion;
          changedFields.push('consentVersion');
        }
        if (input.attribution !== undefined) {
          updates.attribution = sanitizeAttribution(input.attribution);
          changedFields.push('attribution');
        }

        const [row] = await tx
          .update(leads)
          .set(updates)
          .where(and(eq(leads.workspaceId, input.workspaceId), eq(leads.id, input.leadId)))
          .returning(summaryColumns);
        // The grant resolved but the lead itself is gone — treat identically
        // to an invalid grant.
        if (!row) throw new UpdateRefused({ status: 'grant_invalid' });

        await tx.insert(auditEvents).values({
          workspaceId: input.workspaceId,
          actorId: input.actorId,
          actorLabel: 'website credential',
          action: 'lead.updated',
          entity: 'lead',
          entityId: input.leadId,
          requestId: input.requestId,
          after: {
            changedFields,
            ...(updates.stage ? { stage: updates.stage } : {}),
            ...(updates.orderDetails ? { order: updates.orderDetails } : {}),
          },
        });
        // Issue #87: what the customer really changed, with the values they
        // filled in, on the staff timeline in this same transaction. A save
        // that changes nothing writes no entry. The values go in `body`
        // only, which a customer's erasure nulls (see `draft-changes.ts`).
        const changes = draftSaveChanges({
          leadType: grant.leadType,
          before: {
            contact: {
              fullName: grant.leadFullName,
              email: grant.leadEmail,
              phone: grant.leadPhone,
              countryCode: grant.leadCountryCode,
            },
            payload: storedPayload(grant.leadPayload),
            planId: draftOrder.planId,
            quantity: draftOrder.quantity,
          },
          contact: input.contact,
          form: input.form,
          order: input.order,
          planName,
        });
        if (changes.fields.length > 0) {
          await tx.insert(leadActivities).values({
            workspaceId: input.workspaceId,
            leadId: input.leadId,
            actorId: input.actorId,
            kind: 'system',
            body: draftSaveBody(changes.values),
            data: { event: 'draft_saved', fields: changes.fields },
          });
        }
        const moved = movedOnSubmit
          ? await recordSubmittedMove(tx, input, input.leadId)
          : undefined;
        if (input.submit) {
          await this.fireSubmitFlows(
            tx,
            input,
            {
              id: input.leadId,
              leadType: grant.leadType,
              stage: updates.stage ?? grant.leadStage,
            },
            moved,
            queued,
          );
        }

        if (claimId) {
          await completeIdempotencyKey(tx, {
            workspaceId: input.workspaceId,
            id: claimId,
            leadId: input.leadId,
            now,
          });
        }

        const orderLink = orderLinkSecret
          ? await issueOrderLink(tx, { ...input, secret: orderLinkSecret, now })
          : null;
        return { status: 'updated', lead: toSummary(row), orderLink };
      },
    );
    await this.runSubmitFlows(input, queued);
    return outcome;
  }

  async listLeads(input: ListLeadsInput): Promise<ListLeadsResult> {
    return this.database.withTenantTx(
      { workspaceId: input.workspaceId, actorId: input.actorId },
      async (tx) => {
        const page = input.page ?? 1;
        const pageSize = input.pageSize ?? 25;
        const result = await selectLeadPage(
          tx,
          {
            workspaceId: input.workspaceId,
            actorId: input.actorId,
            status: input.status,
            leadType: input.leadType,
            stage: input.stage,
            assignee: input.assignee,
            search: input.search,
            importBatchId: input.importBatchId,
            view: input.view,
            dueBy: input.dueBy,
            where: input.where,
            sort: input.sort,
            columns: input.columns,
            catalog: input.catalog,
          },
          page,
          pageSize,
        );
        return { leads: result.leads, page: { page, pageSize, total: result.total } };
      },
    );
  }
}

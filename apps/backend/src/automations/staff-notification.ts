import { and, eq, isNull, sql } from 'drizzle-orm';
import type { EmailAdapter, SenderIdentity } from '@gt-sales/adapters';
import {
  leads,
  outboxJobs,
  withTenantTx,
  type DatabaseClient,
  type TenantTransaction,
} from '@gt-sales/db';
import {
  DEFAULT_EMAIL_BRAND_COLOR,
  leadFormSchema,
  STAFF_NOTIFICATION_JOB_TYPE,
  staffNotificationJobPayloadSchema,
  type FlowStep,
  type PropertyCatalog,
  type RunFailure,
} from '@gt-sales/contracts';
import {
  JobHandlerError,
  sendEmailJob,
  type EmailDeliveryRecorder,
  type EmailEligibilityChecker,
  type JobHandler,
  type JobHandlerResult,
} from '@gt-sales/jobs';
import { z } from 'zod';

import { customerEmailEnvironmentFromEnv, resolveSiteSender } from '../email/senders.js';
import { loadPropertyCatalog } from '../properties/catalog.js';
import type { StepContext, StepResult } from './actions.js';
import { renderLeadAlert, type LeadAlertLead } from './lead-alert-email.js';
import { detailOf } from './records.js';

/**
 * The "notify staff" step and its mail (spec §5, O3, R9). The step queues one
 * `staff_notification_email` job per recipient (the lead's assignee when the
 * step asks, the members it names, and the other addresses it lists), carrying
 * the flow, the site and the lead's link but no customer detail (P8); the
 * handler reads the member's sign-in address (`memberships.notification_email`)
 * when it sends, and skips a member who left or never signed in since. The
 * mail comes from the deployment's own sender (`RESEND_FROM_*`).
 *
 * A step with `includeDetails` sends the lead alert (`lead-alert-email.ts`)
 * instead: everything the customer submitted, read when it sends, under the
 * site's own name, colour and sender (Settings → Email) where it has them. A
 * lead archived, restricted or erased since is not mailed.
 *
 * The same job with `failure` tells a site's owner that a flow stopped for
 * a lead (`run-failure-mail.ts`).
 */

export interface StaffNotificationEnvironment {
  /** The deployment can send staff mail: a provider that can send, its sender and the hash secret. */
  ready: boolean;
  /** The admin's origin, for the link to the lead. */
  adminOrigin: string;
  sender: { fromName: string; fromAddress: string } | null;
  contactHash(address: string): string;
}

const DEFAULT_ADMIN_ORIGIN = 'http://localhost:3000';

/**
 * The admin origin a notification links to. Outside production an unset value
 * is the local admin. In production it must be set to an https origin: a
 * missing or malformed value returns undefined so the step is skipped and the
 * Runs tab says so, rather than mailing staff a link to localhost.
 */
function adminOriginFromEnv(env: NodeJS.ProcessEnv): string | undefined {
  const production = env.NODE_ENV === 'production';
  const raw = env.ADMIN_ORIGIN?.trim();
  if (!raw) return production ? undefined : DEFAULT_ADMIN_ORIGIN;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return undefined;
  }
  if (url.protocol !== 'https:' && (production || url.protocol !== 'http:')) return undefined;
  return url.origin;
}

/**
 * Ready only with `EMAIL_PROVIDER=resend` and its key and `RESEND_FROM_NAME`
 * / `RESEND_FROM_EMAIL`, or the fake outside production; the contact hash
 * secret, as every mail needs; and, in production, an https `ADMIN_ORIGIN`
 * for the lead link. `adminOrigin` is that origin, without a path.
 */
export function staffNotificationEnvironmentFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): StaffNotificationEnvironment {
  const customer = customerEmailEnvironmentFromEnv(env);
  const fromName = env.RESEND_FROM_NAME?.trim();
  const fromAddress = env.RESEND_FROM_EMAIL?.trim();
  const sender = fromName && fromAddress ? { fromName, fromAddress } : null;
  const providerReady =
    env.EMAIL_PROVIDER === 'resend'
      ? Boolean(env.RESEND_API_KEY) && sender !== null
      : env.EMAIL_PROVIDER === 'fake' && env.NODE_ENV !== 'production';
  const adminOrigin = adminOriginFromEnv(env);
  return {
    ready: providerReady && customer.providerReady && adminOrigin !== undefined,
    adminOrigin: adminOrigin ?? DEFAULT_ADMIN_ORIGIN,
    sender,
    contactHash: (address) => customer.contactHash(address),
  };
}

/** A member as the step and the mail need them: still active, and the address they signed in with. */
export interface StaffMember {
  active: boolean;
  notificationEmail: string | null;
}

export interface StaffNotificationMembers {
  readMember(input: {
    workspaceId: string;
    actorId: string;
    memberId: string;
  }): Promise<StaffMember | undefined>;
}

const memberRowSchema = z.object({
  status: z.string(),
  notificationEmail: z.string().nullable(),
});

const memberSql = (workspaceId: string, memberId: string) => sql`
  select m.status, m.notification_email as "notificationEmail"
  from app.memberships m
  where m.workspace_id = ${workspaceId} and m.user_id = ${memberId}
    and m.membership_type = 'staff'
  order by (m.status = 'active') desc
  limit 1
`;

function toMember(row: unknown): StaffMember | undefined {
  const parsed = memberRowSchema.safeParse(row);
  if (!parsed.success) return undefined;
  return {
    active: parsed.data.status === 'active',
    notificationEmail: parsed.data.notificationEmail,
  };
}

const NOTE_LINE = /\r?\n/g;

const siteRowSchema = z.object({ slug: z.string().min(1), name: z.string().min(1) });

/**
 * The site's slug and name, for the mail's subject and the lead's link:
 * `app.current_workspace_identity()` (0020) names the open tenant
 * transaction's own site and nothing else; `app_runtime` has no grant on
 * `app.workspaces`. No row (no site context) is a bug, so it throws: the
 * step is recorded `failed`, not blamed on a member.
 */
export async function siteIdentity(tx: TenantTransaction): Promise<{ slug: string; name: string }> {
  const rows = await tx.execute(sql`
    select workspace_slug as slug, workspace_name as name from app.current_workspace_identity()
  `);
  const parsed = siteRowSchema.safeParse(rows[0]);
  if (!parsed.success) throw new Error('site_identity_unavailable');
  return parsed.data;
}

/**
 * Queues the step's mails. Not ready → `no_staff_sender`; each recipient who
 * is not an active member (`member_unavailable`) or has no address
 * (`member_has_no_address`) is named in `detail` as `<reason>:<actor id>`;
 * done when at least one job was queued, else skipped with the first reason.
 */
export async function notifyStaffStep(
  ctx: StepContext,
  step: Extract<FlowStep, { kind: 'notify_staff' }>,
): Promise<StepResult> {
  const { tx, fire, run, lead } = ctx;
  const environment = fire.staffNotifications ?? staffNotificationEnvironmentFromEnv();
  if (!environment.ready) return { outcome: 'skipped', reason: 'no_staff_sender' };

  const recipients = [
    ...(step.toAssignee && lead.assignedActorId !== null ? [lead.assignedActorId] : []),
    ...step.actorIds,
  ].filter((actorId, index, all) => all.indexOf(actorId) === index);
  const addresses = [...new Set((step.emails ?? []).map((email) => email.toLowerCase()))];
  if (recipients.length + addresses.length === 0) {
    return { outcome: 'skipped', reason: 'member_unavailable' };
  }

  const site = await siteIdentity(tx);

  const problems: Array<{
    reason: 'member_unavailable' | 'member_has_no_address';
    actorId: string;
  }> = [];
  let queued = 0;
  let duplicate = false;
  const queue = async (
    recipient: { actorId: string } | { toAddress: string },
    recipientKey: string,
  ): Promise<void> => {
    const payload = staffNotificationJobPayloadSchema.parse({
      ...recipient,
      ...(step.includeDetails ? { includeDetails: true } : {}),
      flowKey: run.flow.key,
      flowName: run.flow.name.slice(0, 80),
      siteName: site.name.slice(0, 100),
      leadId: run.leadId,
      leadPath: `/w/${site.slug}/leads/${run.leadId}`,
      note: step.note.replace(NOTE_LINE, ' ').trim(),
    });
    const [job] = await tx
      .insert(outboxJobs)
      .values({
        workspaceId: fire.workspaceId,
        jobType: STAFF_NOTIFICATION_JOB_TYPE,
        dedupeKey: [
          run.leadId,
          run.flow.key,
          run.occurrence,
          step.id,
          ...(ctx.meantFor === undefined ? [] : [ctx.meantFor]),
          recipientKey,
        ].join(':'),
        payload,
      })
      .onConflictDoNothing({
        target: [outboxJobs.workspaceId, outboxJobs.jobType, outboxJobs.dedupeKey],
      })
      .returning({ id: outboxJobs.id });
    if (job) queued += 1;
    else duplicate = true;
  };
  const memberAddresses = new Set<string>();
  for (const actorId of recipients) {
    const [row] = await tx.execute(memberSql(fire.workspaceId, actorId));
    const member = toMember(row);
    if (!member?.active) {
      problems.push({ reason: 'member_unavailable', actorId });
      continue;
    }
    if (!member.notificationEmail) {
      problems.push({ reason: 'member_has_no_address', actorId });
      continue;
    }
    memberAddresses.add(member.notificationEmail.toLowerCase());
    await queue({ actorId }, actorId);
  }
  for (const toAddress of addresses) {
    // A member named above already gets this mail at the same address.
    if (memberAddresses.has(toAddress)) continue;
    // Only the address's keyed hash is kept in the job's key, which outlives the address (rule 7).
    await queue({ toAddress }, environment.contactHash(toAddress));
  }

  const detail =
    problems.length > 0
      ? { detail: detailOf(problems.map((problem) => `${problem.reason}:${problem.actorId}`)) }
      : {};
  if (queued > 0) return { outcome: 'done', ...detail };
  if (duplicate) return { outcome: 'skipped', reason: 'already_sent', ...detail };
  return { outcome: 'skipped', reason: problems[0]?.reason ?? 'member_unavailable', ...detail };
}

/** Why a run failed, for the mail about it; History says which step it was. */
const FAILURE_WORDS: Readonly<Record<RunFailure, string>> = {
  step_failed: 'a step failed',
  resume_failed: 'it could not carry on after the wait, after five tries',
};

const escapeHtml = (text: string) =>
  text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

/** The members' addresses as stored, read in the job's own tenant transaction. */
function databaseMembers(database: Pick<DatabaseClient, 'withTenantTx'>): StaffNotificationMembers {
  return {
    readMember: (input) =>
      database.withTenantTx(
        { workspaceId: input.workspaceId, actorId: input.actorId },
        async (tx) => {
          const [row] = await tx.execute(memberSql(input.workspaceId, input.memberId));
          return toMember(row);
        },
      ),
  };
}

/** What the lead alert is drawn from: the lead, its site's catalogue, name, colour and sender. */
export interface LeadAlertSource {
  lead: LeadAlertLead;
  catalog: PropertyCatalog;
  siteName: string | null;
  brandColor: string;
  sender: SenderIdentity | null;
}

export interface LeadAlertReader {
  /** Undefined when the lead is archived, restricted, erased or gone. */
  readLeadAlert(input: {
    workspaceId: string;
    actorId: string;
    leadId: string;
  }): Promise<LeadAlertSource | undefined>;
}

const storedValuesSchema = z.record(z.string(), z.unknown());

/** The lead and its site as stored now, read in the job's own tenant transaction. */
export function databaseLeadAlerts(
  database: Pick<DatabaseClient, 'withTenantTx'>,
): LeadAlertReader {
  return {
    readLeadAlert: (input) =>
      database.withTenantTx(
        { workspaceId: input.workspaceId, actorId: input.actorId },
        async (tx) => {
          const [row] = await tx
            .select({
              leadType: leads.leadType,
              fullName: leads.fullName,
              email: leads.email,
              phone: leads.phone,
              payload: leads.payload,
              customValues: leads.customValues,
            })
            .from(leads)
            .where(
              and(
                eq(leads.workspaceId, input.workspaceId),
                eq(leads.id, input.leadId),
                isNull(leads.deletedAt),
                isNull(leads.customerDataRestrictedAt),
              ),
            )
            .limit(1);
          if (!row) return undefined;
          const form = leadFormSchema.safeParse(row.payload);
          const customValues = storedValuesSchema.safeParse(row.customValues);
          const catalog = await loadPropertyCatalog(tx);
          const site = await resolveSiteSender(tx, input.workspaceId);
          return {
            lead: {
              leadType: row.leadType,
              fullName: row.fullName,
              email: row.email,
              phone: row.phone,
              form: form.success ? form.data.payload : {},
              customValues: customValues.success ? customValues.data : {},
            },
            catalog,
            siteName: site?.branding.siteName ?? null,
            brandColor: site?.branding.brandColor ?? DEFAULT_EMAIL_BRAND_COLOR,
            sender: site?.sender ?? null,
          };
        },
      ),
  };
}

/**
 * The `staff_notification_email` handler: the payload, the member as they
 * are now (gone or without an address: completed `skipped:<reason>`) or the
 * address it carries, the suppression check on the address's keyed hash, then
 * the mail (subject `<site>: <flow>`, a line naming the flow with the lead's
 * link, the note on its own line; or the lead alert), its delivery record and
 * its send. Never logs the address.
 */
export function createStaffNotificationHandler(options: {
  email: EmailAdapter;
  eligibility: EmailEligibilityChecker;
  delivery?: EmailDeliveryRecorder;
  environment: StaffNotificationEnvironment;
  database?: Pick<DatabaseClient, 'withTenantTx'>;
  /** Tests only: the member read without a database. */
  members?: StaffNotificationMembers;
  /** Tests only: the lead read without a database. */
  leadAlerts?: LeadAlertReader;
}): JobHandler {
  const members = options.members ?? databaseMembers(options.database ?? { withTenantTx });
  const leadAlerts = options.leadAlerts ?? databaseLeadAlerts(options.database ?? { withTenantTx });
  const skip = (reason: string): JobHandlerResult => ({
    status: 'completed',
    providerId: `skipped:${reason}`,
  });
  return async (job) => {
    if (job.payloadVersion !== 1) throw new JobHandlerError('unsupported_payload_version', false);
    const parsed = staffNotificationJobPayloadSchema.safeParse(job.payload);
    const actor = z.uuid().safeParse(job.actorId);
    if (!parsed.success || !actor.success) throw new JobHandlerError('invalid_job_payload', false);
    const payload = parsed.data;
    const { environment } = options;
    if (!environment.ready) return skip('no_staff_sender');

    let toAddress = payload.toAddress ?? null;
    if (payload.actorId !== undefined) {
      const member = await members.readMember({
        workspaceId: job.workspaceId,
        actorId: actor.data,
        memberId: payload.actorId,
      });
      if (!member?.active) return skip('member_unavailable');
      toAddress = member.notificationEmail;
    }
    if (!toAddress) return skip('member_has_no_address');

    const contactHash = environment.contactHash(toAddress);
    const check = await options.eligibility.checkTransactional({
      workspaceId: job.workspaceId,
      actorId: actor.data,
      contactHash,
    });
    if (!check.eligible) return skip('suppressed');

    const link = `${environment.adminOrigin}${payload.leadPath}`;
    let sender: SenderIdentity | null = environment.sender;
    let rendered: { subject: string; text: string; html: string };
    if (payload.includeDetails) {
      const alert = await leadAlerts.readLeadAlert({
        workspaceId: job.workspaceId,
        actorId: actor.data,
        leadId: payload.leadId,
      });
      if (!alert) return skip('lead_unavailable');
      sender = alert.sender ?? environment.sender;
      rendered = renderLeadAlert({
        siteName: alert.siteName ?? payload.siteName,
        brandColor: alert.brandColor,
        lead: alert.lead,
        catalog: alert.catalog,
        link,
        note: payload.note,
      });
    } else if (payload.failure) {
      const lines = [
        `The automation "${payload.flowName}" stopped for a lead and will not go on by itself: ${link}`,
        `Why: ${FAILURE_WORDS[payload.failure]}.`,
        'Other leads may have the same problem. Automations › History in the CRM lists them all. This email comes at most once a day for each automation.',
      ];
      rendered = {
        subject: `${payload.siteName}: ${payload.flowName} stopped for a lead`,
        text: lines.join('\n'),
        html: lines.map((line) => `<p>${escapeHtml(line)}</p>`).join('\n'),
      };
    } else {
      const lines = [
        `The automation "${payload.flowName}" asks you to look at a lead: ${link}`,
        ...(payload.note ? [payload.note] : []),
      ];
      rendered = {
        subject: `${payload.siteName}: ${payload.flowName}`,
        text: lines.join('\n'),
        html: lines.map((line) => `<p>${escapeHtml(line)}</p>`).join('\n'),
      };
    }
    return sendEmailJob(
      options,
      job,
      { contactHash, template: 'staff_notification', messageClass: 'transactional' },
      {
        template: 'staff_notification',
        toAddress,
        ...(sender ? { sender } : {}),
        rendered,
      },
    );
  };
}

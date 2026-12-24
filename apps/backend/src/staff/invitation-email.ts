import { sql } from 'drizzle-orm';
import type { EmailAdapter } from '@gt-sales/adapters';
import { outboxJobs, type TenantTransaction } from '@gt-sales/db';
import {
  STAFF_INVITATION_JOB_TYPE,
  staffInvitationJobPayloadSchema,
  type StaffInvitationJobPayload,
} from '@gt-sales/contracts';
import {
  JobHandlerError,
  type EmailDeliveryRecorder,
  type EmailEligibilityChecker,
  type JobHandler,
  type JobHandlerResult,
} from '@gt-sales/jobs';
import { z } from 'zod';

import type { StaffNotificationEnvironment } from '../automations/staff-notification.js';

/**
 * The staff invitation email (docs/superpowers/specs/2026-12-13-staff-invitation-design.md).
 * Queued in the invitation's own transaction and again on each resend; the
 * handler renders and sends it from the deployment's staff sender
 * (`RESEND_FROM_*`). The address travels in the payload, since an invitee has
 * no member record yet, and is scrubbed when the job ends (jobs/store.ts).
 */

const ROLE_LABELS: Record<string, string> = {
  owner: 'Owner',
  manager: 'Manager',
  leads: 'Agent',
  orders: 'Orders',
  partners: 'Partners',
  finance: 'Finance',
  content: 'Content',
  viewer: 'Viewer',
  hiring: 'Hiring',
};

const escapeHtml = (text: string) =>
  text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

function expiryDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-CA', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: 'America/Toronto',
  });
}

/**
 * Subject, text and HTML of an invitation. A new address is sent to /join to
 * create an account; one that already signs in as staff is sent to /login,
 * where signing in accepts the invitation.
 */
export function renderStaffInvitationEmail(
  payload: StaffInvitationJobPayload,
  adminOrigin: string,
): { subject: string; text: string; html: string } {
  const roles = payload.roles.map((role) => ROLE_LABELS[role] ?? role).join(', ');
  const link = payload.hasAccount ? `${adminOrigin}/login` : `${adminOrigin}/join`;
  const action = payload.hasAccount ? 'Sign in to accept' : 'Create your account';
  const invitedBy = payload.inviterName
    ? `${payload.inviterName} has invited you`
    : "You've been invited";
  const sites = payload.siteNames
    ? new Intl.ListFormat('en', { type: 'conjunction' }).format(payload.siteNames)
    : payload.siteName;
  const intro = `${invitedBy} to join ${sites} on GT Sales CRM as ${roles}.`;
  const how = payload.hasAccount
    ? 'Sign in with your invited account to accept. If you use Google, choose this email address.'
    : 'Open the link and choose Continue with Google if available, using this email address. You can also enter this address to get a one-time code and set a password.';
  const once = payload.siteNames ? ['This one link gives you access to all of these sites.'] : [];
  const expiry = `This invitation expires on ${expiryDate(payload.expiresAt)}.`;

  const text = [intro, ...once, '', how, '', `${action}: ${link}`, '', expiry].join('\n');
  const html = [
    `<p>${escapeHtml([intro, ...once].join(' '))}</p>`,
    `<p>${escapeHtml(how)}</p>`,
    `<p><a href="${escapeHtml(link)}" style="display:inline-block;padding:10px 18px;background:#111827;color:#ffffff;border-radius:6px;text-decoration:none">${escapeHtml(action)}</a></p>`,
    `<p style="color:#6b7280">${escapeHtml(expiry)}</p>`,
  ].join('\n');
  return {
    subject: `You're invited to GT Sales CRM — ${payload.siteNames ? `${payload.siteNames.length} sites` : payload.siteName}`,
    text,
    html,
  };
}

const siteRowSchema = z.object({ name: z.string().min(1) });
const flagRowSchema = z.object({ value: z.boolean() });
const nameRowSchema = z.object({ name: z.string().nullable() });

/**
 * Queues one invitation email inside the caller's tenant transaction (the
 * invite, or a resend). `dedupeSuffix` keeps each resend its own job.
 */
export async function queueStaffInvitationEmail(
  tx: TenantTransaction,
  input: {
    workspaceId: string;
    actorId: string;
    membershipId: string;
    toAddress: string;
    roles: readonly string[];
    invitedAt: Date;
    ttlDays: number;
    dedupeSuffix: string;
    /** Every site the invitation covers, when it is more than this one. */
    siteNames?: readonly string[];
  },
): Promise<void> {
  const [siteRow] = await tx.execute(sql`
    select workspace_name as name from app.current_workspace_identity()
  `);
  const site = siteRowSchema.safeParse(siteRow);
  if (!site.success) throw new Error('site_identity_unavailable');

  const [accountRow] = await tx.execute(sql`
    select app.staff_has_account(${input.toAddress}) as value
  `);
  const [inviterRow] = await tx.execute(sql`
    select display_name as name from app.memberships
    where workspace_id = ${input.workspaceId} and user_id = ${input.actorId}
      and membership_type = 'staff' and status = 'active'
    limit 1
  `);
  const inviterName = nameRowSchema.safeParse(inviterRow).data?.name?.trim() || null;

  const expiresAt = new Date(input.invitedAt.getTime() + input.ttlDays * 24 * 60 * 60 * 1000);
  const payload = staffInvitationJobPayloadSchema.parse({
    payloadVersion: 1,
    membershipId: input.membershipId,
    toAddress: input.toAddress,
    siteName: site.data.name.slice(0, 100),
    ...(input.siteNames && input.siteNames.length > 1
      ? { siteNames: input.siteNames.map((name) => name.slice(0, 100)) }
      : {}),
    roles: [...input.roles],
    inviterName: inviterName ? inviterName.slice(0, 80) : null,
    hasAccount: flagRowSchema.safeParse(accountRow).data?.value === true,
    expiresAt: expiresAt.toISOString(),
  });
  await tx
    .insert(outboxJobs)
    .values({
      workspaceId: input.workspaceId,
      jobType: STAFF_INVITATION_JOB_TYPE,
      dedupeKey: `invite:${input.membershipId}:${input.dedupeSuffix}`,
      payload,
    })
    .onConflictDoNothing({
      target: [outboxJobs.workspaceId, outboxJobs.jobType, outboxJobs.dedupeKey],
    });
}

/**
 * The `staff_invitation_email` handler: the payload, the suppression check on
 * the address's keyed hash, then the mail, its delivery record and its send.
 * An invitation past its expiry is skipped. Never logs the address.
 */
export function createStaffInvitationHandler(options: {
  email: EmailAdapter;
  eligibility: EmailEligibilityChecker;
  delivery?: EmailDeliveryRecorder;
  environment: StaffNotificationEnvironment;
  now?: () => Date;
}): JobHandler {
  const now = options.now ?? (() => new Date());
  const skip = (reason: string): JobHandlerResult => ({
    status: 'completed',
    providerId: `skipped:${reason}`,
  });
  return async (job) => {
    if (job.payloadVersion !== 1) throw new JobHandlerError('unsupported_payload_version', false);
    const parsed = staffInvitationJobPayloadSchema.safeParse(job.payload);
    const actor = z.uuid().safeParse(job.actorId);
    if (!parsed.success || !actor.success) throw new JobHandlerError('invalid_job_payload', false);
    const payload = parsed.data;
    const { environment } = options;
    if (!environment.ready) return skip('no_staff_sender');
    if (new Date(payload.expiresAt).getTime() <= now().getTime()) return skip('invitation_expired');

    const contactHash = environment.contactHash(payload.toAddress);
    const check = await options.eligibility.checkTransactional({
      workspaceId: job.workspaceId,
      actorId: actor.data,
      contactHash,
    });
    if (!check.eligible) return skip('suppressed');

    const rendered = renderStaffInvitationEmail(payload, environment.adminOrigin);
    await options.delivery?.prepare({
      workspaceId: job.workspaceId,
      actorId: actor.data,
      messageId: job.messageId,
      contactHash,
      template: 'staff_invitation',
      messageClass: 'transactional',
    });
    const result = await options.email.send({
      workspaceId: job.workspaceId,
      messageId: job.messageId,
      template: 'staff_invitation',
      toAddress: payload.toAddress,
      ...(environment.sender ? { sender: environment.sender } : {}),
      rendered,
    });
    await options.delivery?.recordResult({
      workspaceId: job.workspaceId,
      actorId: actor.data,
      messageId: job.messageId,
      result,
    });
    if (result.status === 'refused') throw new JobHandlerError(result.errorCode, true);
    return result.status === 'delivered'
      ? { status: 'completed', providerId: result.providerId }
      : { status: 'uncertain', errorCode: 'provider_uncertain' };
  };
}

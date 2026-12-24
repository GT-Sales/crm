import { FakeEmailAdapter } from '@gt-sales/adapters';
import type { ClaimedJob, EmailEligibilityChecker } from '@gt-sales/jobs';
import { describe, expect, it } from 'vitest';

import type { StaffNotificationEnvironment } from '../src/automations/staff-notification.js';
import {
  createStaffInvitationHandler,
  renderStaffInvitationEmail,
} from '../src/staff/invitation-email.js';

const SITE = '18000000-0000-4000-8000-000000008801';
const RUNNER = '28000000-0000-4000-8000-000000008899';

const environment: StaffNotificationEnvironment = {
  ready: true,
  adminOrigin: 'https://crm.gtsales.ca',
  sender: { fromName: 'GT Sales CRM', fromAddress: 'crm@gt.example' },
  contactHash: (address) => `hash:${address.length}`,
};

const payload = {
  payloadVersion: 1 as const,
  membershipId: '48000000-0000-4000-8000-000000008801',
  toAddress: 'ana@example.test',
  siteName: 'Get Canada Sim',
  roles: ['leads', 'orders'],
  inviterName: 'Takib',
  hasAccount: false,
  expiresAt: '2026-12-27T15:00:00.000Z',
};

const job = (body: unknown): ClaimedJob => ({
  id: '58000000-0000-4000-8000-000000008801',
  workspaceId: SITE,
  jobType: 'staff_invitation_email',
  messageId: '68000000-0000-4000-8000-000000008801',
  payloadVersion: 1,
  payload: body,
  attempts: 1,
  leaseOwnerId: 'test',
  actorId: RUNNER,
});

const eligible: EmailEligibilityChecker = {
  checkTransactional: async () => ({ eligible: true }),
  checkMarketing: async () => ({ eligible: true }),
};

const before = () => new Date('2026-12-14T00:00:00.000Z');

describe('the staff invitation email', () => {
  it('renders the join link, site, roles, inviter and expiry', () => {
    const mail = renderStaffInvitationEmail(payload, environment.adminOrigin);
    expect(mail.subject).toBe("You're invited to GT Sales CRM — Get Canada Sim");
    expect(mail.text).toContain(
      'Takib has invited you to join Get Canada Sim on GT Sales CRM as Agent, Orders.',
    );
    expect(mail.text).toContain('Continue with Google if available, using this email address');
    expect(mail.text).toContain('Create your account: https://crm.gtsales.ca/join');
    expect(mail.text).toContain('This invitation expires on December 27, 2026.');
    expect(mail.html).toContain('href="https://crm.gtsales.ca/join"');
  });

  it('names every site of one invitation and says one link opens them all', () => {
    const mail = renderStaffInvitationEmail(
      { ...payload, siteNames: ['CanadaWide', 'Get Canada Sim', 'GT Sales'] },
      environment.adminOrigin,
    );
    expect(mail.subject).toBe("You're invited to GT Sales CRM — 3 sites");
    expect(mail.text).toContain('to join CanadaWide, Get Canada Sim, and GT Sales on GT Sales CRM');
    expect(mail.text).toContain('This one link gives you access to all of these sites.');
    expect(mail.html).toContain('This one link gives you access to all of these sites.');
  });

  it('escapes the site and inviter names in the HTML', () => {
    const mail = renderStaffInvitationEmail(
      { ...payload, siteName: '<b>GCS</b>', inviterName: 'A & B' },
      environment.adminOrigin,
    );
    expect(mail.html).toContain('&lt;b&gt;GCS&lt;/b&gt;');
    expect(mail.html).toContain('A &amp; B');
    expect(mail.html).not.toContain('<b>GCS</b>');
  });

  it('points an address that already signs in at sign-in', () => {
    const mail = renderStaffInvitationEmail(
      { ...payload, hasAccount: true },
      environment.adminOrigin,
    );
    expect(mail.text).toContain('Sign in to accept: https://crm.gtsales.ca/login');
    expect(mail.text).not.toContain('/join');
  });

  it('says who was invited without an inviter name', () => {
    const mail = renderStaffInvitationEmail(
      { ...payload, inviterName: null },
      environment.adminOrigin,
    );
    expect(mail.text).toMatch(/^You've been invited to join Get Canada Sim/);
  });

  it('sends it to the invited address from the deployment sender', async () => {
    const email = new FakeEmailAdapter();
    const handler = createStaffInvitationHandler({
      email,
      eligibility: eligible,
      environment,
      now: before,
    });
    const result = await handler(job(payload));
    expect(result).toMatchObject({ status: 'completed' });
    expect(email.deliveries).toHaveLength(1);
    expect(email.deliveries[0]).toMatchObject({
      workspaceId: SITE,
      template: 'staff_invitation',
      toAddress: 'ana@example.test',
      sender: { fromName: 'GT Sales CRM', fromAddress: 'crm@gt.example' },
    });
  });

  it('skips an invitation past its expiry', async () => {
    const email = new FakeEmailAdapter();
    const handler = createStaffInvitationHandler({
      email,
      eligibility: eligible,
      environment,
      now: () => new Date('2026-12-28T00:00:00.000Z'),
    });
    expect(await handler(job(payload))).toEqual({
      status: 'completed',
      providerId: 'skipped:invitation_expired',
    });
    expect(email.deliveries).toHaveLength(0);
  });

  it('skips a suppressed address and an unready deployment', async () => {
    const email = new FakeEmailAdapter();
    const suppressed = createStaffInvitationHandler({
      email,
      eligibility: { ...eligible, checkTransactional: async () => ({ eligible: false }) },
      environment,
      now: before,
    });
    expect(await suppressed(job(payload))).toMatchObject({ providerId: 'skipped:suppressed' });
    const unready = createStaffInvitationHandler({
      email,
      eligibility: eligible,
      environment: { ...environment, ready: false },
      now: before,
    });
    expect(await unready(job(payload))).toMatchObject({ providerId: 'skipped:no_staff_sender' });
    expect(email.deliveries).toHaveLength(0);
  });

  it('refuses a malformed payload without retrying', async () => {
    const handler = createStaffInvitationHandler({
      email: new FakeEmailAdapter(),
      eligibility: eligible,
      environment,
      now: before,
    });
    await expect(handler(job({ ...payload, toAddress: 'nope' }))).rejects.toMatchObject({
      code: 'invalid_job_payload',
      retryable: false,
    });
  });
});

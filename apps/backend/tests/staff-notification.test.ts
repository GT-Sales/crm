import { FakeEmailAdapter } from '@gt-sales/adapters';
import { codePropertyCatalog } from '@gt-sales/contracts';
import type { ClaimedJob, EmailDeliveryRecorder, EmailEligibilityChecker } from '@gt-sales/jobs';
import { describe, expect, it } from 'vitest';

import {
  createStaffNotificationHandler,
  staffNotificationEnvironmentFromEnv,
  type StaffNotificationEnvironment,
  type StaffNotificationMembers,
} from '../src/automations/staff-notification.js';

const SITE = '18000000-0000-4000-8000-000000008501';
const MEMBER = '28000000-0000-4000-8000-000000008501';
const RUNNER = '28000000-0000-4000-8000-000000008599';
const LEAD = '38000000-0000-4000-8000-000000008501';

const environment: StaffNotificationEnvironment = {
  ready: true,
  adminOrigin: 'https://crm.example',
  sender: { fromName: 'GT Sales CRM', fromAddress: 'crm@gt.example' },
  contactHash: (address) => `hash:${address.length}`,
};

const payload = (note: string) => ({
  actorId: MEMBER,
  flowKey: 'flow_abcdefghij012345',
  flowName: 'Follow up new orders',
  siteName: 'GetCanadaSim',
  leadId: LEAD,
  leadPath: `/w/getcanadasim/leads/${LEAD}`,
  note,
});

const job = (body: unknown): ClaimedJob => ({
  id: '58000000-0000-4000-8000-000000008501',
  workspaceId: SITE,
  jobType: 'staff_notification_email',
  messageId: '68000000-0000-4000-8000-000000008501',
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

const members = (
  member: Awaited<ReturnType<StaffNotificationMembers['readMember']>>,
): StaffNotificationMembers => ({ readMember: async () => member });

describe('the staff notification mail', () => {
  it('names the flow and links the lead, with the note on its own line, from the deployment sender', async () => {
    const email = new FakeEmailAdapter();
    const prepared: Array<Parameters<EmailDeliveryRecorder['prepare']>[0]> = [];
    const handler = createStaffNotificationHandler({
      email,
      eligibility: eligible,
      delivery: {
        prepare: async (input) => {
          prepared.push(input);
        },
        recordResult: async () => {},
      },
      environment,
      members: members({ active: true, notificationEmail: 'sam@staff.example' }),
    });
    const result = await handler(job(payload('Call them before noon.')));
    expect(result).toMatchObject({ status: 'completed' });
    expect(email.deliveries).toHaveLength(1);
    const [sent] = email.deliveries;
    expect(sent).toMatchObject({
      workspaceId: SITE,
      template: 'staff_notification',
      toAddress: 'sam@staff.example',
      sender: { fromName: 'GT Sales CRM', fromAddress: 'crm@gt.example' },
    });
    expect(sent?.rendered?.subject).toBe('GetCanadaSim: Follow up new orders');
    const lines = sent?.rendered?.text.split('\n') ?? [];
    expect(lines[0]).toBe(
      `The automation "Follow up new orders" asks you to look at a lead: https://crm.example/w/getcanadasim/leads/${LEAD}`,
    );
    expect(lines).toContain('Call them before noon.');
    expect(sent?.rendered?.html).toContain('<p>Call them before noon.</p>');
    expect(prepared).toEqual([
      expect.objectContaining({
        template: 'staff_notification',
        messageClass: 'transactional',
        contactHash: 'hash:17',
      }),
    ]);
  });

  it('says that a flow stopped for a lead, and why', async () => {
    const email = new FakeEmailAdapter();
    await createStaffNotificationHandler({
      email,
      eligibility: eligible,
      environment,
      members: members({ active: true, notificationEmail: 'sam@staff.example' }),
    })(job({ ...payload(''), failure: 'resume_failed' }));
    const rendered = email.deliveries[0]?.rendered;
    expect(rendered?.subject).toBe('GetCanadaSim: Follow up new orders stopped for a lead');
    const lines = rendered?.text.split('\n') ?? [];
    expect(lines[0]).toContain(`https://crm.example/w/getcanadasim/leads/${LEAD}`);
    expect(lines[1]).toBe('Why: it could not carry on after the wait, after five tries.');
  });

  it('escapes the note in the HTML and leaves a missing note out', async () => {
    const email = new FakeEmailAdapter();
    const handler = createStaffNotificationHandler({
      email,
      eligibility: eligible,
      environment,
      members: members({ active: true, notificationEmail: 'sam@staff.example' }),
    });
    await handler(job(payload('<b>now</b>')));
    expect(email.deliveries[0]?.rendered?.html).toContain('&lt;b&gt;now&lt;/b&gt;');
    const plain = new FakeEmailAdapter();
    await createStaffNotificationHandler({
      email: plain,
      eligibility: eligible,
      environment,
      members: members({ active: true, notificationEmail: 'sam@staff.example' }),
    })(job(payload('')));
    expect(plain.deliveries[0]?.rendered?.text.split('\n')).toHaveLength(1);
  });

  it('asks for a retry when the provider refused the send, and reports an unconfirmed one as uncertain', async () => {
    const handler = (result: Awaited<ReturnType<FakeEmailAdapter['send']>>) =>
      createStaffNotificationHandler({
        email: { send: async () => result },
        eligibility: eligible,
        environment,
        members: members({ active: true, notificationEmail: 'sam@staff.example' }),
      });
    await expect(
      handler({ status: 'refused', errorCode: 'resend_http_429' })(job(payload(''))),
    ).rejects.toMatchObject({ code: 'resend_http_429', retryable: true });
    expect(
      await handler({ status: 'uncertain', errorCode: 'resend_http_500' })(job(payload(''))),
    ).toEqual({ status: 'uncertain', errorCode: 'resend_http_500' });
  });

  it('skips a revoked member and a member without an address', async () => {
    for (const [member, reason] of [
      [undefined, 'member_unavailable'],
      [{ active: false, notificationEmail: 'sam@staff.example' }, 'member_unavailable'],
      [{ active: true, notificationEmail: null }, 'member_has_no_address'],
    ] as const) {
      const email = new FakeEmailAdapter();
      const handler = createStaffNotificationHandler({
        email,
        eligibility: eligible,
        environment,
        members: members(member),
      });
      expect(await handler(job(payload('')))).toEqual({
        status: 'completed',
        providerId: `skipped:${reason}`,
      });
      expect(email.deliveries).toEqual([]);
    }
  });

  it('carries no customer detail: the mail is the payload’s keys and names only', async () => {
    const email = new FakeEmailAdapter();
    await createStaffNotificationHandler({
      email,
      eligibility: eligible,
      environment,
      members: members({ active: true, notificationEmail: 'sam@staff.example' }),
    })(job(payload('')));
    const text = email.deliveries[0]?.rendered?.text ?? '';
    expect(text).not.toContain('@');
    expect(text).toBe(
      `The automation "Follow up new orders" asks you to look at a lead: https://crm.example/w/getcanadasim/leads/${LEAD}`,
    );
  });

  it('sends the lead alert to an address outside the team, from the site’s own sender', async () => {
    const email = new FakeEmailAdapter();
    const { actorId: _member, ...body } = payload('');
    const result = await createStaffNotificationHandler({
      email,
      eligibility: eligible,
      environment,
      members: members(undefined),
      leadAlerts: {
        readLeadAlert: async () => ({
          lead: {
            leadType: 'internet',
            fullName: 'Jane Sample',
            email: 'jane@customer.example',
            phone: '+1 512 555 0100',
            form: { planLabel: 'Fiber 1 Gig', zipCode: '78701' },
            customValues: {},
          },
          catalog: codePropertyCatalog,
          siteName: 'USA Wide Internet',
          brandColor: '#d8006c',
          sender: { fromName: 'USA Wide Internet', fromAddress: 'orders@site.example' },
        }),
      },
    })(job({ ...body, toAddress: 'desk@partner.example', includeDetails: true }));
    expect(result).toMatchObject({ status: 'completed' });
    expect(email.deliveries[0]).toMatchObject({
      toAddress: 'desk@partner.example',
      sender: { fromName: 'USA Wide Internet', fromAddress: 'orders@site.example' },
    });
    expect(email.deliveries[0]?.rendered?.subject).toBe('New USA Wide Internet lead | Jane Sample');
    expect(email.deliveries[0]?.rendered?.text).toContain('ZIP code: 78701');
  });

  it('sends nothing when the lead is archived, restricted or erased since', async () => {
    const email = new FakeEmailAdapter();
    const result = await createStaffNotificationHandler({
      email,
      eligibility: eligible,
      environment,
      members: members({ active: true, notificationEmail: 'sam@staff.example' }),
      leadAlerts: { readLeadAlert: async () => undefined },
    })(job({ ...payload(''), includeDetails: true }));
    expect(result).toEqual({ status: 'completed', providerId: 'skipped:lead_unavailable' });
    expect(email.deliveries).toEqual([]);
  });

  it('refuses a payload that does not parse', async () => {
    const handler = createStaffNotificationHandler({
      email: new FakeEmailAdapter(),
      eligibility: eligible,
      environment,
      members: members({ active: true, notificationEmail: 'sam@staff.example' }),
    });
    await expect(handler(job({ ...payload(''), leadPath: '/w/../leads/x' }))).rejects.toThrow(
      'invalid_job_payload',
    );
  });

  it('is ready only with a sender the deployment can send from', () => {
    const secret = { EMAIL_CONTACT_HASH_SECRET: 'ci-email-contact-hash-secret-0123456789' };
    expect(
      staffNotificationEnvironmentFromEnv({
        ...secret,
        EMAIL_PROVIDER: 'resend',
        RESEND_API_KEY: 're_test',
        RESEND_FROM_NAME: 'GT Sales CRM',
        RESEND_FROM_EMAIL: 'crm@gt.example',
        ADMIN_ORIGIN: 'https://crm.example/',
      }),
    ).toMatchObject({
      ready: true,
      adminOrigin: 'https://crm.example',
      sender: { fromName: 'GT Sales CRM', fromAddress: 'crm@gt.example' },
    });
    expect(
      staffNotificationEnvironmentFromEnv({
        ...secret,
        EMAIL_PROVIDER: 'resend',
        RESEND_API_KEY: 'k',
      }).ready,
    ).toBe(false);
    expect(
      staffNotificationEnvironmentFromEnv({ ...secret, EMAIL_PROVIDER: 'fake', NODE_ENV: 'test' })
        .ready,
    ).toBe(true);
    expect(
      staffNotificationEnvironmentFromEnv({
        ...secret,
        EMAIL_PROVIDER: 'fake',
        NODE_ENV: 'production',
      }).ready,
    ).toBe(false);
    expect(staffNotificationEnvironmentFromEnv({}).ready).toBe(false);
  });

  it('never links staff to localhost in production', () => {
    const resend = {
      EMAIL_CONTACT_HASH_SECRET: 'ci-email-contact-hash-secret-0123456789',
      EMAIL_PROVIDER: 'resend',
      RESEND_API_KEY: 're_test',
      RESEND_FROM_NAME: 'GT Sales CRM',
      RESEND_FROM_EMAIL: 'crm@gt.example',
      NODE_ENV: 'production',
    };
    // Unset, malformed or plain http: the step is skipped (no_staff_sender), not sent.
    expect(staffNotificationEnvironmentFromEnv(resend).ready).toBe(false);
    expect(
      staffNotificationEnvironmentFromEnv({ ...resend, ADMIN_ORIGIN: 'not a url' }).ready,
    ).toBe(false);
    expect(
      staffNotificationEnvironmentFromEnv({ ...resend, ADMIN_ORIGIN: 'http://crm.example' }).ready,
    ).toBe(false);
    // A path or query on the variable never reaches the link.
    expect(
      staffNotificationEnvironmentFromEnv({
        ...resend,
        ADMIN_ORIGIN: 'https://crm.example/admin?x=1',
      }),
    ).toMatchObject({ ready: true, adminOrigin: 'https://crm.example' });
    // Outside production the local admin remains the default.
    expect(
      staffNotificationEnvironmentFromEnv({ ...resend, NODE_ENV: 'development' }),
    ).toMatchObject({ ready: true, adminOrigin: 'http://localhost:3000' });
  });
});

import { describe, expect, it } from 'vitest';

import {
  STAFF_INVITATION_JOB_TYPE,
  staffInvitationJobPayloadSchema,
  staffInvitationScrubbedPayloadSchema,
} from './customer-email';
import { joinCheckRequestSchema, listInvitationsResponseSchema } from './staff-auth';

const payload = {
  payloadVersion: 1,
  membershipId: '11111111-1111-4111-8111-111111111111',
  toAddress: 'ana@example.test',
  siteName: 'Get Canada Sim',
  roles: ['leads'],
  inviterName: 'Takib',
  hasAccount: false,
  expiresAt: '2026-12-27T10:00:00.000Z',
};

describe('staff invitation contracts', () => {
  it('names the job type', () => {
    expect(STAFF_INVITATION_JOB_TYPE).toBe('staff_invitation_email');
  });

  it('accepts a valid join check and refuses a malformed address', () => {
    expect(joinCheckRequestSchema.safeParse({ email: 'ana@example.test' }).success).toBe(true);
    expect(joinCheckRequestSchema.safeParse({ email: 'not-an-email' }).success).toBe(false);
  });

  it('parses an invitation payload and refuses unknown keys', () => {
    expect(staffInvitationJobPayloadSchema.parse(payload)).toEqual(payload);
    expect(staffInvitationJobPayloadSchema.safeParse({ ...payload, extra: 1 }).success).toBe(false);
  });

  it('keeps no address once the job ends', () => {
    const { toAddress: _dropped, ...scrubbed } = payload;
    expect(staffInvitationScrubbedPayloadSchema.parse(scrubbed)).toEqual(scrubbed);
    expect(staffInvitationScrubbedPayloadSchema.safeParse(payload).success).toBe(false);
  });

  it('lists pending invitations with their expiry', () => {
    const parsed = listInvitationsResponseSchema.parse({
      invitations: [
        {
          membershipId: payload.membershipId,
          email: 'ana@example.test',
          roles: ['leads'],
          invitedAt: '2026-12-13T10:00:00.000Z',
          expiresAt: '2026-12-27T10:00:00.000Z',
        },
      ],
      requestId: '22222222-2222-4222-8222-222222222222',
    });
    expect(parsed.invitations).toHaveLength(1);
  });
});

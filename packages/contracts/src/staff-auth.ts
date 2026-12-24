import { z } from 'zod';

import {
  assignableStaffRoleNames,
  membershipStatuses,
  staffPermissionNames,
  staffRoleNames,
} from '@gt-sales/types';

import { domainErrorCodeSchema, errorDetailsSchema, requestIdSchema } from './common';
import { siteBrandingSchema } from './site-branding';
import { websiteAuthErrorCodeSchema } from './website-auth';

export const staffRoleNameSchema = z.enum(staffRoleNames);
/** The roles someone may be given now; the retired ones are only read. */
export const assignableStaffRoleNameSchema = z.enum(assignableStaffRoleNames);
export const staffPermissionNameSchema = z.enum(staffPermissionNames);
export const membershipStatusSchema = z.enum(membershipStatuses);

export const staffAuthErrorCodeSchema = z.enum([
  'invalid_request',
  'missing_session',
  'invalid_session',
  'mfa_required',
  'workspace_not_found',
  'membership_missing',
  'membership_pending',
  'membership_revoked',
  'permission_denied',
  'membership_not_found',
  'membership_conflict',
  'internal_error',
]);

export type StaffAuthErrorCode = z.infer<typeof staffAuthErrorCodeSchema>;

/**
 * Every authentication error code: staff, website credential, and machine
 * identity. `apiErrorCodeSchema` below widens this with the request-family
 * domain codes so one envelope validates all callers.
 */
export const authErrorCodeSchema = z.enum([
  ...staffAuthErrorCodeSchema.options,
  ...websiteAuthErrorCodeSchema.options,
]);

export type AuthErrorCode = z.infer<typeof authErrorCodeSchema>;

/**
 * The full `/api/v1` error-code vocabulary: authentication codes plus the
 * request-family domain codes (leads, quotes, orders, uploads, files,
 * partners, exports, tracking, webhooks). A superset of `authErrorCodeSchema`,
 * so anything that parsed before still parses.
 */
export const apiErrorCodeSchema = z.enum([
  ...authErrorCodeSchema.options,
  ...domainErrorCodeSchema.options,
]);

export type ApiErrorCode = z.infer<typeof apiErrorCodeSchema>;

/**
 * The canonical error envelope `{ code, message, requestId, details? }`
 * `details` is optional structured context and never
 * carries PII (AGENTS.md rule 7). The wire response nests it under `error`.
 */
export const apiErrorSchema = z.object({
  code: apiErrorCodeSchema,
  message: z.string(),
  requestId: requestIdSchema,
  details: errorDetailsSchema.optional(),
});

export type ApiError = z.infer<typeof apiErrorSchema>;

export const apiErrorResponseSchema = z.object({
  error: apiErrorSchema,
});

export type ApiErrorResponse = z.infer<typeof apiErrorResponseSchema>;

export const staffWorkspaceSchema = z.object({
  id: z.uuid(),
  slug: z.string().min(1).max(80),
  name: z.string().min(1).max(160),
  membershipId: z.uuid(),
  roles: z.array(staffRoleNameSchema),
  /** Settings → Branding; null or absent (an older backend) until an owner saves it. */
  branding: siteBrandingSchema.nullable().optional(),
});

export type StaffWorkspace = z.infer<typeof staffWorkspaceSchema>;

// Central access is an independent grant. It carries no site permissions.
export const centralAdminSessionResponseSchema = z.strictObject({
  capabilities: z.strictObject({ centralAccess: z.literal(true) }),
  requestId: z.uuid(),
});

export type CentralAdminSessionResponse = z.infer<typeof centralAdminSessionResponseSchema>;

/** What the caller has told colleagues about themselves; the admin asks for what is missing. */
export const staffProfileSchema = z.object({
  displayName: z.string().nullable(),
  hasPhoto: z.boolean(),
});
export type StaffProfile = z.infer<typeof staffProfileSchema>;

export const staffWorkspacesResponseSchema = z.object({
  workspaces: z.array(staffWorkspaceSchema),
  /** Absent while the database keeps no photos yet, or the profile could not be read. */
  profile: staffProfileSchema.optional(),
  requestId: z.uuid(),
});

export type StaffWorkspacesResponse = z.infer<typeof staffWorkspacesResponseSchema>;

export const staffWorkspaceAccessResponseSchema = z.object({
  workspace: staffWorkspaceSchema,
  permissions: z.array(staffPermissionNameSchema),
  requestId: z.uuid(),
});

export type StaffWorkspaceAccessResponse = z.infer<typeof staffWorkspaceAccessResponseSchema>;

export const inviteStaffRequestSchema = z.object({
  email: z.email().max(254),
  roles: z.array(assignableStaffRoleNameSchema).min(1).max(assignableStaffRoleNames.length),
});

export type InviteStaffRequest = z.infer<typeof inviteStaffRequestSchema>;

export const inviteStaffResponseSchema = z.object({
  membershipId: z.uuid(),
  status: z.literal('pending'),
  requestId: z.uuid(),
});

export type InviteStaffResponse = z.infer<typeof inviteStaffResponseSchema>;

/**
 * The public /join check: does this address have a staff invitation it can
 * still claim? Answered before Supabase sends a one-time code, so only invited
 * people get one. Yes/no only.
 */
export const joinCheckRequestSchema = z.object({ email: z.email().max(254) });
export type JoinCheckRequest = z.infer<typeof joinCheckRequestSchema>;

export const joinCheckResponseSchema = z.object({ invited: z.boolean() });
export type JoinCheckResponse = z.infer<typeof joinCheckResponseSchema>;

/** A staff invitation not yet accepted, as owners see it in Settings → Team. */
export const pendingInvitationSchema = z.object({
  membershipId: z.uuid(),
  email: z.string().min(1).max(254),
  roles: z.array(staffRoleNameSchema),
  invitedAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
});
export type PendingInvitation = z.infer<typeof pendingInvitationSchema>;

export const listInvitationsResponseSchema = z.object({
  invitations: z.array(pendingInvitationSchema),
  requestId: z.uuid(),
});
export type ListInvitationsResponse = z.infer<typeof listInvitationsResponseSchema>;

export const resendInvitationResponseSchema = z.object({
  membershipId: z.uuid(),
  requestId: z.uuid(),
});
export type ResendInvitationResponse = z.infer<typeof resendInvitationResponseSchema>;

export const revokeStaffResponseSchema = z.object({
  membershipId: z.uuid(),
  status: z.literal('revoked'),
  requestId: z.uuid(),
});

export type RevokeStaffResponse = z.infer<typeof revokeStaffResponseSchema>;

/**
 * `PUT /staff/workspaces/{workspaceId}/memberships/{membershipId}/roles` — an
 * owner replaces an active member's roles (Settings → Team, "Edit access").
 * The whole set is sent; at least one role, no repeats.
 */
export const setMemberRolesRequestSchema = z
  .object({
    roles: z
      .array(assignableStaffRoleNameSchema)
      .min(1)
      .max(assignableStaffRoleNames.length)
      .refine((roles) => new Set(roles).size === roles.length, 'roles must not repeat'),
  })
  .strict();
export type SetMemberRolesRequest = z.infer<typeof setMemberRolesRequestSchema>;

export const setMemberRolesResponseSchema = z.object({
  membershipId: z.uuid(),
  roles: z.array(staffRoleNameSchema),
  requestId: z.uuid(),
});
export type SetMemberRolesResponse = z.infer<typeof setMemberRolesResponseSchema>;

const staffTarget = z.strictObject({ workspaceId: z.uuid(), email: z.email().max(254) });
const uniqueRoles = inviteStaffRequestSchema.shape.roles.refine(
  (items) => new Set(items).size === items.length,
);
export const centralStaffRequestSchema = z.discriminatedUnion('operation', [
  staffTarget.extend({ operation: z.literal('lookup') }),
  staffTarget.extend({ operation: z.literal('invite'), roles: uniqueRoles }),
  staffTarget.extend({
    operation: z.literal('update'),
    membershipId: z.uuid(),
    roles: uniqueRoles,
  }),
  staffTarget.extend({ operation: z.literal('revoke'), membershipId: z.uuid() }),
]);
export const centralStaffResponseSchema = z.strictObject({
  requestId: z.uuid(),
  membership: z
    .strictObject({
      membershipId: z.uuid(),
      status: z.enum(['active', 'pending']),
      roles: z.array(staffRoleNameSchema),
      isSelf: z.boolean(),
    })
    .nullable(),
});
/** One invitation to any number of sites, with the same role on each and one email. */
export const centralInviteRequestSchema = z.strictObject({
  email: z.email().max(254),
  roles: uniqueRoles,
  workspaceIds: z
    .array(z.uuid())
    .min(1)
    .max(32)
    .refine((ids) => new Set(ids).size === ids.length),
});
export const centralInviteResponseSchema = z.strictObject({
  requestId: z.uuid(),
  sites: z.array(
    z.strictObject({
      workspaceId: z.uuid(),
      /**
       * `resent`: the same live invitation was waiting already, and is in the
       * email again. `conflict`: they have access, or an invitation with
       * another role. `forbidden`: the caller is not an owner there.
       */
      outcome: z.enum(['invited', 'resent', 'conflict', 'forbidden']),
    }),
  ),
});
export type CentralInviteRequest = z.infer<typeof centralInviteRequestSchema>;
export type CentralInviteResponse = z.infer<typeof centralInviteResponseSchema>;
export type CentralStaffRequest = z.infer<typeof centralStaffRequestSchema>;
export type CentralStaffResponse = z.infer<typeof centralStaffResponseSchema>;

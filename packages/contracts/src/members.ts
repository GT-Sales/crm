import { z } from 'zod';

import { requestIdSchema } from './common';
import { staffRoleNameSchema } from './staff-auth';

/**
 * Active workspace members offered as assignee options —
 * `GET /staff/workspaces/{workspaceId}/members`. Carries the actor id leads
 * and tasks are assigned to, the roles, and the name each member chose for
 * themselves (`displayName`, null until they set one). Never an email, so the
 * list is safe for any workspace reader and the assignee picker never becomes
 * a staff directory.
 */
export const staffDisplayNameSchema = z.string().trim().min(1).max(80);

export const assignableMemberSchema = z.object({
  membershipId: z.uuid(),
  actorId: z.uuid(),
  displayName: z.string().min(1).max(80).nullable(),
  roles: z.array(staffRoleNameSchema),
  isSelf: z.boolean(),
});
export type AssignableMember = z.infer<typeof assignableMemberSchema>;

export const listAssignableMembersResponseSchema = z.object({
  members: z.array(assignableMemberSchema),
  requestId: requestIdSchema,
});
export type ListAssignableMembersResponse = z.infer<typeof listAssignableMembersResponseSchema>;

/** The longest staff photo the API keeps: a 160 px square photo is far below it. */
export const STAFF_PHOTO_MAX_CHARS = 40_000;

/** A photo as the admin makes it: a small square image as a base64 data URL, never a link. */
export const staffPhotoSchema = z
  .string()
  .max(STAFF_PHOTO_MAX_CHARS)
  .regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/, 'a png, jpeg or webp image');

/**
 * `PATCH /staff/profile` — the caller's own display name and photo, for every
 * site they are an active member of. Whatever is left out stays as it is.
 */
export const updateStaffProfileRequestSchema = z
  .object({ displayName: staffDisplayNameSchema.optional(), photo: staffPhotoSchema.optional() })
  .strict()
  .refine((body) => body.displayName !== undefined || body.photo !== undefined, 'nothing to save');
export type UpdateStaffProfileRequest = z.infer<typeof updateStaffProfileRequestSchema>;

export const updateStaffProfileResponseSchema = z.object({
  /** The saved name; absent when only the photo was sent. */
  displayName: z.string().min(1).max(80).optional(),
  /** How many site memberships now carry the name. */
  memberships: z.int().nonnegative(),
  requestId: requestIdSchema,
});
export type UpdateStaffProfileResponse = z.infer<typeof updateStaffProfileResponseSchema>;

/** `GET /staff/photos` — the caller's photo and those of the active staff on their sites. */
export const listStaffPhotosResponseSchema = z.object({
  photos: z.array(z.object({ actorId: z.uuid(), photo: staffPhotoSchema, isSelf: z.boolean() })),
  requestId: requestIdSchema,
});
export type ListStaffPhotosResponse = z.infer<typeof listStaffPhotosResponseSchema>;

import { LEGACY_IMPORT_ACTOR_ID, type AssignableMember } from '@gt-sales/contracts';
import {
  assignableStaffRoleNames,
  type AssignableStaffRoleName,
  type StaffRoleName,
} from '@gt-sales/types';

export const STAFF_DISPLAY_NAME_CHANGED = 'crm:staff-display-name-changed';

/**
 * How staff appear to each other: the name a member chose for themselves
 * (Settings → Your name), or their role until they choose one. The members
 * list never carries an email, so neither does anything shown here.
 */

export const ROLE_LABELS: Record<StaffRoleName, string> = {
  owner: 'Owner',
  manager: 'Manager',
  leads: 'Agent',
  // Retired: shown only for someone who still holds one.
  orders: 'Orders',
  partners: 'Partners',
  finance: 'Finance',
  content: 'Content',
  viewer: 'Viewer',
  hiring: 'Hiring',
};

/** What each role someone can be given is for, beside the choice. */
export const ROLE_SUMMARIES: Record<AssignableStaffRoleName, string> = {
  owner: 'Everything, including money, Excel export, settings and roles.',
  manager:
    'Leads, documents, SINs, plans and hiring. Can archive leads and invite or remove agents.',
  leads: 'Works on leads and hiring. Can open ID files, approve documents and see SINs.',
};

/** The role a member holds among those in use: the one with most access. */
export function currentRole(
  roles: readonly StaffRoleName[] | undefined,
): AssignableStaffRoleName | undefined {
  return assignableStaffRoleNames.find((name) => roles?.includes(name));
}

/**
 * The roles someone with `roles` may invite people to (the backend's
 * `mayGiveRoles`): an owner any, a manager Agent, anyone else none.
 */
export function rolesToGive(
  roles: readonly StaffRoleName[] | undefined,
): readonly AssignableStaffRoleName[] {
  const own = currentRole(roles);
  if (own === 'owner') return assignableStaffRoleNames;
  return own === 'manager' ? ['leads'] : [];
}

/** Whether someone with `roles` may remove, or re-invite, a person holding `target`. */
export function mayManagePerson(
  roles: readonly StaffRoleName[] | undefined,
  target: readonly StaffRoleName[],
): boolean {
  const own = currentRole(roles);
  if (own === 'owner') return true;
  return own === 'manager' && !target.some((role) => role === 'owner' || role === 'manager');
}

export function memberName(member: AssignableMember): string {
  if (member.displayName) return member.displayName;
  const role = member.roles[0];
  return role ? `Unnamed ${ROLE_LABELS[role].toLowerCase()}` : 'Unnamed teammate';
}

/** The person behind a timeline entry or a task, as the viewer reads it. */
export function actorName(actorId: string, members: readonly AssignableMember[]): string {
  if (actorId === LEGACY_IMPORT_ACTOR_ID) return 'Old admin';
  const member = members.find((entry) => entry.actorId === actorId);
  if (!member) return 'Former teammate';
  return member.isSelf ? 'You' : memberName(member);
}

/** The assignee column: the member's name, `You` for the viewer, or a former teammate. */
export function assigneeName(
  actorId: string | null,
  members: readonly AssignableMember[],
): string | undefined {
  if (actorId === null) return undefined;
  const member = members.find((entry) => entry.actorId === actorId);
  if (!member) return 'Former teammate';
  return member.isSelf ? `${memberName(member)} (you)` : memberName(member);
}

export function initials(name: string): string {
  const words = name
    .replace(/\(.*?\)/g, '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const letters = (words.length > 1 ? [words[0], words[words.length - 1]] : words.slice(0, 1))
    .map((word) => word?.[0] ?? '')
    .join('');
  return letters.toUpperCase() || '?';
}

import type {
  MembershipStatus,
  PermissionEffect,
  StaffPermissionName,
  StaffRoleName,
} from '@gt-sales/types';

const tuple = <const Values extends readonly string[]>(...values: Values): Values => values;

const actionNames = tuple(
  'workspace.read',
  'daily_reports.own',
  'daily_reports.team',
  'agent_performance.leaderboard',
  'agent_performance.personal',
  'agent_performance.goals',
  'agent_performance.admin',
  'lead.manage',
  // Archiving and restoring leads: the owner and managers (owner, 24 Dec 2026).
  'lead.archive',
  // Approving or rejecting a lead's documents.
  'order.manage',
  // Adding and changing the site's plans: the owner and managers.
  'plan.manage',
  // Making and deleting the site's lead tags: the owner and managers (owner,
  // 2 Jan 2027). Everyone who works leads puts existing ones on them.
  'tag.manage',
  'staff.invite',
  'staff.remove',
  'staff.roles.manage',
  'document.download',
  'financial.read',
  'export.bulk',
  'record.delete',
  'invoice.approve',
  'integration.manage',
  // Opening a sealed value (a customer's SIN), audited each time. Every role in
  // use has it (owner, 24 Dec 2026); no individual permission grants it.
  'sensitive.reveal',
  // Defining the site's properties and record layouts (custom properties,
  // built-in relabels and hides). Owner only; no individual permission grants it.
  'property.manage',
  // Moving an order on without its required documents approved, with a reason.
  // The owner and managers have it; no individual permission grants it.
  'order.override',
  // Seeing money: plan commissions, commission earned and expected, revenue
  // totals. Owner only; no individual permission grants it (owner, 8 Nov 2026).
  'revenue.view',
  // Exporting leads to Excel (`POST /leads/export`). Owner only (owner, 24 Dec
  // 2026; until then every role that saw contact details had it); the
  // individual `bulk_export` permission grants it to anyone else (who then
  // gets only what the list shows their role: no contact, form or order
  // column) and, as a deny, takes it away (owner, 11 Nov 2026).
  'lead.export',
  'lead.import',
  // Hiring: the site's job posts and the applications its careers page sends
  // (CVs, voice notes, applicants' contact details). Every role in
  // use has it (owner, 24 Dec 2026); no individual permission grants it.
  'hiring.manage',
);

export type StaffAction = (typeof actionNames)[number];

const actions = (...values: StaffAction[]): ReadonlySet<StaffAction> => new Set(values);

const roleActions = {
  owner: actions(
    ...actionNames.filter(
      (action) => action !== 'daily_reports.own' && action !== 'agent_performance.personal',
    ),
  ),
  // Runs the site's leads, plans, hiring and agents; no export, money, settings
  // or role changes. `staff.invite` and `staff.remove` reach agents only
  // (`mayGiveRoles` and staff/store.ts).
  manager: actions(
    'workspace.read',
    'daily_reports.own',
    'agent_performance.leaderboard',
    'agent_performance.goals',
    'lead.manage',
    'lead.archive',
    'order.manage',
    'order.override',
    'plan.manage',
    'tag.manage',
    'document.download',
    'sensitive.reveal',
    'hiring.manage',
    'staff.invite',
    'staff.remove',
  ),
  // Shown as "Agent".
  leads: actions(
    'workspace.read',
    'daily_reports.own',
    'agent_performance.leaderboard',
    'agent_performance.personal',
    'lead.manage',
    'order.manage',
    'document.download',
    'sensitive.reveal',
    'hiring.manage',
  ),
  // The roles below are retired: nobody can be given one any more.
  orders: actions('workspace.read', 'order.manage', 'order.override'),
  partners: actions('workspace.read'),
  finance: actions('workspace.read', 'financial.read', 'invoice.approve'),
  content: actions('workspace.read'),
  viewer: actions('workspace.read'),
  // Job posts and applicants only: no lead, contact, order or money.
  hiring: actions('workspace.read', 'hiring.manage'),
} satisfies Record<StaffRoleName, ReadonlySet<StaffAction>>;

/** The actions each individual permission allows or denies; `bulk_export` covers every export. */
const permissionActions = {
  document_download: actions('document.download'),
  financial_data: actions('financial.read'),
  bulk_export: actions('export.bulk', 'lead.export'),
  deletion: actions('record.delete'),
  invoice_approval: actions('invoice.approve'),
  integration_management: actions('integration.manage'),
} satisfies Record<StaffPermissionName, ReadonlySet<StaffAction>>;

export interface IndividualPermission {
  name: StaffPermissionName;
  effect: PermissionEffect;
}

export interface StaffAccessSnapshot {
  membershipId: string;
  status: MembershipStatus;
  roles: readonly StaffRoleName[];
  permissions: readonly IndividualPermission[];
}

export interface StaffAccessStore {
  loadStaffAccess(actorId: string, workspaceId: string): Promise<StaffAccessSnapshot | undefined>;
}

export type AuthorizationAllowReason = 'role_allowed' | 'individual_allowed';

export type AuthorizationDenyReason =
  'membership_missing' | 'membership_pending' | 'membership_revoked' | 'permission_denied';

export type AuthorizationDecision =
  | { allowed: true; reason: AuthorizationAllowReason; access: StaffAccessSnapshot }
  | { allowed: false; reason: AuthorizationDenyReason };

/**
 * Extracts the deny reason from a denied decision, for callers that already
 * checked `!decision.allowed`. Narrows via a `switch` on `decision.reason`
 * (ordinary literal-union narrowing) rather than on `decision.allowed`:
 * narrowing `AuthorizationDecision` on its `allowed` discriminant has been
 * observed to not apply under Vercel's isolated Node.js function type-check
 * (reproducible there, never locally, across every tsconfig variant tried),
 * even though the two members are a standard discriminated union. This
 * avoids that specific path without an `as` assertion.
 */
export function denyReasonOf(decision: AuthorizationDecision): AuthorizationDenyReason {
  switch (decision.reason) {
    case 'membership_missing':
    case 'membership_pending':
    case 'membership_revoked':
    case 'permission_denied':
      return decision.reason;
    default:
      throw new Error('denyReasonOf called with an allowed AuthorizationDecision');
  }
}

export interface AuthorizeInput {
  actorId: string;
  workspaceId: string;
  action: StaffAction;
}

/**
 * The decision for one action against an access snapshot that is already
 * loaded: an active membership, then an individual deny, then an individual
 * allow or a role allow. Owner decision (25 Oct 2026): there is no
 * multi-factor step, so a signed-in session with the right role or permission
 * is the whole gate, privileged actions included. Pure, so a request that
 * needs several decisions for one actor loads the membership once.
 */
export function decideAccess(
  access: StaffAccessSnapshot | undefined,
  action: StaffAction,
): AuthorizationDecision {
  if (!access) return { allowed: false, reason: 'membership_missing' };
  if (access.status === 'pending') return { allowed: false, reason: 'membership_pending' };
  if (access.status === 'revoked') return { allowed: false, reason: 'membership_revoked' };

  const matchingOverrides = access.permissions.filter((permission) =>
    permissionActions[permission.name].has(action),
  );
  if (matchingOverrides.some((permission) => permission.effect === 'deny')) {
    return { allowed: false, reason: 'permission_denied' };
  }

  const individualAllowed = matchingOverrides.some((permission) => permission.effect === 'allow');
  const roleAllowed = access.roles.some((role) => roleActions[role].has(action));
  if (!individualAllowed && !roleAllowed) {
    return { allowed: false, reason: 'permission_denied' };
  }

  return {
    allowed: true,
    reason: individualAllowed ? 'individual_allowed' : 'role_allowed',
    access,
  };
}

/**
 * Whether this member may invite someone with `roles`, or invite them again:
 * whoever may change roles (the owner) may give any, a manager only Agent.
 */
export function mayGiveRoles(
  access: StaffAccessSnapshot,
  roles: readonly StaffRoleName[],
): boolean {
  if (!decideAccess(access, 'staff.invite').allowed) return false;
  if (decideAccess(access, 'staff.roles.manage').allowed) return true;
  return roles.length > 0 && roles.every((role) => role === 'leads');
}

/** Per-action authorization from a live membership read. */
export function createAuthorize(options: { accessStore: StaffAccessStore }) {
  return async function authorize(input: AuthorizeInput): Promise<AuthorizationDecision> {
    const access = await options.accessStore.loadStaffAccess(input.actorId, input.workspaceId);
    return decideAccess(access, input.action);
  };
}

/**
 * @gt-sales/types — shared domain TypeScript types: the vocabularies the
 * database schema, the API contracts and the apps all derive from. Define a
 * value list once here; the Zod schemas and Drizzle checks read it.
 */
export type Brand<T, TBrand extends string> = T & { readonly __brand: TBrand };

const tuple = <const Values extends readonly string[]>(...values: Values): Values => values;

/**
 * Staff roles within one workspace (one website). Three are in use (owner,
 * 24 Dec 2026): `owner` holds every action; `manager` runs the site's leads,
 * plans, hiring and agents; `leads`, shown as "Agent", works leads and hiring.
 * The others are retired: `orders`, `partners`, `finance`, `content`, `viewer`
 * and `hiring` stay in the vocabulary because the database enum and past audit
 * entries hold them, but nobody can be given one (`assignableStaffRoleNames`).
 * Site access is the membership itself — a role never crosses sites.
 */
export const staffRoleNames = tuple(
  'owner',
  'leads',
  'orders',
  'partners',
  'finance',
  'content',
  'viewer',
  'hiring',
  'manager',
);
export type StaffRoleName = (typeof staffRoleNames)[number];

/** The roles an invitation or a role change may name, from most to least access. */
export const assignableStaffRoleNames = tuple('owner', 'manager', 'leads');
export type AssignableStaffRoleName = (typeof assignableStaffRoleNames)[number];

export const staffPermissionNames = tuple(
  'document_download',
  'financial_data',
  'bulk_export',
  'deletion',
  'invoice_approval',
  'integration_management',
);
export type StaffPermissionName = (typeof staffPermissionNames)[number];

export const permissionEffects = tuple('allow', 'deny');
export type PermissionEffect = (typeof permissionEffects)[number];

export const membershipStatuses = tuple('pending', 'active', 'revoked');
export type MembershipStatus = (typeof membershipStatuses)[number];

/**
 * A lead is `incomplete` while the customer is still filling in the form
 * (repeated saves update the same row) and becomes `submitted` once the form
 * is complete. Per-type working statuses (contacted, qualified, won…) arrive
 * with the lead-type registry.
 */
export const leadStatuses = tuple('incomplete', 'submitted');
export type LeadStatus = (typeof leadStatuses)[number];

/**
 * Scopes a website service credential may hold. A website may only create and
 * resume its own drafts and upload documents against them, and with
 * `tracking` let a customer who proved their email with a code see and ask
 * to change that email's orders; it can never list records or take a staff
 * action.
 */
export const websiteScopeNames = tuple('leads:write', 'uploads:customer', 'tracking');
export type WebsiteScopeName = (typeof websiteScopeNames)[number];

/**
 * Scopes a verified machine identity may hold. Scheduler identities in the
 * server-only registry are granted an explicit subset.
 */
export const machineScopeNames = tuple('outbox:run', 'reconcile:run', 'synthetic:check');
export type MachineScopeName = (typeof machineScopeNames)[number];

/**
 * The lead types that are orders of a plan a site sells: each carries order
 * details (the chosen plan frozen at submission, quantity, payment and the
 * carrier's commission) beside its form.
 */
export const orderLeadTypes = tuple('sim_order', 'internet', 'mobility');
export type OrderLeadType = (typeof orderLeadTypes)[number];

/** How often a plan's price is charged; `one_time` is a single payment. */
export const billingPeriods = tuple('one_time', 'month', '30_days', '90_days', 'year');
export type BillingPeriod = (typeof billingPeriods)[number];

/** Whether the customer owes, or has paid, for an order; `not_needed` when the plan takes no payment. */
export const paymentStatuses = tuple('not_needed', 'pending', 'paid');
export type PaymentStatus = (typeof paymentStatuses)[number];

/** The commission the carrier pays on an order, tracked by hand. */
export const carrierCommissionStatuses = tuple('not_yet', 'invoiced', 'received', 'clawback');

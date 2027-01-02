import { sql } from 'drizzle-orm';
import {
  leadStatuses,
  membershipStatuses,
  permissionEffects,
  staffPermissionNames,
  staffRoleNames,
} from '@gt-sales/types';
import {
  bigint,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgPolicy,
  pgRole,
  pgSchema,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';

/**
 * The CRM schema. Every tenant table carries `workspace_id` (one workspace =
 * one website) and a row-level policy that reads the transaction-local
 * `app.workspace_id` / `app.actor_id` settings `withTenantTx` sets. The
 * backend connects as `app_runtime`, a role without BYPASSRLS, so a query
 * that forgets its tenant filter sees nothing rather than everything. Every
 * RLS table also carries `backupReadPolicy(...)`, so the backup job's
 * `backup_reader` login can dump its rows (grants in `drizzle/0007_*.sql`).
 *
 * drizzle-kit generates tables, indexes, checks, policies and ENABLE RLS from
 * this file. Role grants, FORCE RLS, the SECURITY DEFINER bootstrap functions
 * and the restriction triggers are hand-written in `drizzle/0001_*.sql` and
 * must be kept in step with any table added here.
 */
export const appSchema = pgSchema('app');

export const membershipType = appSchema.enum('membership_type', ['staff']);
export const roleName = appSchema.enum('role_name', staffRoleNames);
export const permissionName = appSchema.enum('permission_name', staffPermissionNames);
export const permissionEffect = appSchema.enum('permission_effect', permissionEffects);

const appRuntimeRole = pgRole('app_runtime').existing();
const backupReaderRole = pgRole('backup_reader').existing();

const actorPresent = sql`nullif(
      (select current_setting('app.actor_id', true)),
      ''
    )::uuid is not null`;

/** Row visible and writable only inside the matching tenant transaction with a verified actor. */
function tenantPolicy(name: string, workspaceId: AnyPgColumn) {
  const predicate = sql`${workspaceId} = nullif(
      (select current_setting('app.workspace_id', true)),
      ''
    )::uuid and ${actorPresent}`;

  return pgPolicy(name, {
    for: 'all',
    to: appRuntimeRole,
    using: predicate,
    withCheck: predicate,
  });
}

/**
 * Row visible and writable only to its own actor inside the matching tenant
 * transaction: `tenantPolicy` plus the actor equality, for private rows
 * (a person's saved views).
 */
function ownerPolicy(name: string, workspaceId: AnyPgColumn, actorId: AnyPgColumn) {
  const predicate = sql`${workspaceId} = nullif(
      (select current_setting('app.workspace_id', true)),
      ''
    )::uuid and ${actorId} = nullif(
      (select current_setting('app.actor_id', true)),
      ''
    )::uuid`;

  return pgPolicy(name, {
    for: 'all',
    to: appRuntimeRole,
    using: predicate,
    withCheck: predicate,
  });
}

/**
 * For the one deliberately global table (`contacts`): any verified actor in a
 * tenant transaction. Tenant scoping is enforced by the backend, which only
 * ever reaches a contact through a lead of the current workspace.
 */
function actorPolicy(name: string) {
  return pgPolicy(name, {
    for: 'all',
    to: appRuntimeRole,
    using: actorPresent,
    withCheck: actorPresent,
  });
}

/** The backup job's read-only login reads every row of every tenant table (spec §10). */
function backupReadPolicy(table: string) {
  return pgPolicy(`${table}_backup_reader_read`, {
    for: 'select',
    to: backupReaderRole,
    using: sql`true`,
  });
}

const createdAt = () =>
  timestamp('created_at', { withTimezone: true, mode: 'date' }).defaultNow().notNull();
const updatedAt = () =>
  timestamp('updated_at', { withTimezone: true, mode: 'date' }).defaultNow().notNull();

/** A plain address check; the backend validates addresses properly before they are stored. */
const emailAddressPattern = sql.raw(`'^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$'`);
const membershipStatusList = sql.raw(membershipStatuses.map((status) => `'${status}'`).join(', '));
const leadStatusList = sql.raw(leadStatuses.map((status) => `'${status}'`).join(', '));

// ---------------------------------------------------------------------------
// Sites and staff access
// ---------------------------------------------------------------------------

// Append-only report defaults shared by central operators. Site configuration remains tenant-local.
export const centralReportSettings = appSchema
  .table(
    'central_report_settings',
    {
      revision: integer('revision').primaryKey(),
      actorId: uuid('actor_id').notNull(),
      requestId: uuid('request_id').notNull().unique(),
      days: integer('days').notNull(),
      status: text('status').notNull(),
      createdAt: createdAt(),
    },
    (table) => [
      check('central_report_days_check', sql`${table.days} in (7,30,90)`),
      check(
        'central_report_status_check',
        sql`${table.status} in ('all','incomplete','submitted')`,
      ),
      backupReadPolicy('central_report_settings'),
    ],
  )
  .enableRLS();

/**
 * Each time a staff member signed in to the CRM, once per Supabase Auth session.
 * Global: a sign-in belongs to the person, not to a site. Written and read only
 * through `app.record_staff_sign_in` and `app.central_staff_sign_ins`.
 */
export const staffSignIns = appSchema
  .table(
    'staff_sign_ins',
    {
      id: uuid('id').defaultRandom().primaryKey(),
      sessionId: uuid('session_id').notNull().unique(),
      actorId: uuid('actor_id').notNull(),
      createdAt: createdAt(),
    },
    (table) => [
      index('staff_sign_ins_created_idx').on(table.createdAt, table.id),
      backupReadPolicy('staff_sign_ins'),
    ],
  )
  .enableRLS();

/**
 * A staff member's own photo, one per person for every site. A small raster
 * data URL the browser made, as a site's logo is. Written and read only through
 * `app.set_staff_photo` and `app.list_staff_photos`.
 */
export const staffPhotos = appSchema
  .table(
    'staff_photos',
    {
      actorId: uuid('actor_id').primaryKey(),
      photoData: text('photo_data').notNull(),
      updatedAt: updatedAt(),
    },
    (table) => [
      check(
        'staff_photos_photo_data_check',
        sql`char_length(${table.photoData}) <= 40000 and ${table.photoData} ~ '^data:image/(png|jpeg|webp)\\u003bbase64,[A-Za-z0-9+/]+={0,2}$'`,
      ),
      backupReadPolicy('staff_photos'),
    ],
  )
  .enableRLS();

/** Global authority is explicitly provisioned by Supabase user UUID. */
export const centralAdminGrants = appSchema
  .table(
    'central_admin_grants',
    {
      actorId: uuid('actor_id').primaryKey(),
      grantedBy: uuid('granted_by').notNull(),
      grantedAt: timestamp('granted_at', { withTimezone: true, mode: 'date' }).notNull(),
      revokedAt: timestamp('revoked_at', { withTimezone: true, mode: 'date' }),
    },
    (table) => [
      check('central_admin_grants_revocation_check', sql`${table.revokedAt} >= ${table.grantedAt}`),
      backupReadPolicy('central_admin_grants'),
    ],
  )
  .enableRLS();

/** Global decision and grant history, writable through restricted routines. */
export const centralAdminAuditEvents = appSchema
  .table(
    'central_admin_audit_events',
    {
      id: uuid('id').defaultRandom().primaryKey(),
      actorId: uuid('actor_id').notNull(),
      requestId: uuid('request_id').notNull(),
      action: text('action').notNull(),
      outcome: text('outcome').notNull(),
      workspaceId: uuid('workspace_id'),
      subjectActorId: uuid('subject_actor_id'),
      createdAt: createdAt(),
    },
    (table) => [
      check(
        'central_admin_audit_action_check',
        sql`${table.action} ~ '^[a-z]+([.][a-z]+){1,3}$' and length(${table.action}) <= 64`,
      ),
      check(
        'central_admin_audit_outcome_check',
        sql`${table.outcome} in ('allowed', 'grant_missing', 'grant_revoked', 'site_denied', 'unavailable', 'applied')`,
      ),
      check(
        'central_admin_audit_scope_check',
        sql`(${table.workspaceId} is null or ${table.outcome} = 'allowed')
          and ((${table.subjectActorId} is not null) = (${table.outcome} = 'applied'))`,
      ),
      index('central_admin_audit_request_idx').on(table.requestId),
      index('central_admin_audit_actor_created_idx').on(table.actorId, table.createdAt),
      backupReadPolicy('central_admin_audit_events'),
    ],
  )
  .enableRLS();

/**
 * Global site registry ("Site" in the admin, `workspace` in code). The runtime
 * role has no grant on it: staff discover their sites through
 * `app.list_staff_workspaces()` and websites resolve theirs through their
 * credential, so neither can enumerate the registry.
 */
export const workspaces = appSchema
  .table(
    'workspaces',
    {
      id: uuid('id').defaultRandom().primaryKey(),
      slug: text('slug').notNull().unique(),
      name: text('name').notNull(),
      /** The site's public hostname, e.g. `getcanadasim.com`; informational. */
      domain: text('domain'),
      status: text('status').default('active').notNull(),
      createdAt: createdAt(),
    },
    (table) => [
      check('workspaces_slug_check', sql`${table.slug} ~ '^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$'`),
      check('workspaces_status_check', sql`${table.status} in ('active', 'paused')`),
      // No tenant policy (a site is not in a site) and no policy for the runtime
      // role; only the backup login may read it, or a backup would dump no sites.
      backupReadPolicy('workspaces'),
    ],
  )
  // Row security on, with no policy and (migration 0033) forced: the one table
  // that had none. The runtime role has no grant, so nothing reads it today;
  // this makes a future grant or an API exposure of the `app` schema fail closed.
  .enableRLS();

export const memberships = appSchema
  .table(
    'memberships',
    {
      id: uuid('id').defaultRandom().primaryKey(),
      workspaceId: uuid('workspace_id')
        .notNull()
        .references(() => workspaces.id, { onDelete: 'cascade' }),
      userId: uuid('user_id'),
      invitedEmail: text('invited_email'),
      membershipType: membershipType('membership_type').notNull(),
      status: text('status').notNull(),
      /**
       * The name colleagues see on assignments, tasks and the timeline, set by
       * the member themselves. Deliberately not the email: the members list is
       * readable by every role, and it must not become a staff directory.
       */
      displayName: text('display_name'),
      /**
       * Where a flow's staff notification goes: the member's verified sign-in
       * address, recorded by `app.record_staff_notification_email` when they
       * sign in (spec ruling R9). Never returned by any route.
       */
      notificationEmail: text('notification_email'),
      acceptedAt: timestamp('accepted_at', { withTimezone: true, mode: 'date' }),
      revokedAt: timestamp('revoked_at', { withTimezone: true, mode: 'date' }),
      createdAt: createdAt(),
    },
    (table) => [
      unique('memberships_workspace_id_id_unique').on(table.workspaceId, table.id),
      unique('memberships_workspace_id_user_id_unique').on(table.workspaceId, table.userId),
      uniqueIndex('memberships_workspace_pending_email_unique')
        .on(table.workspaceId, sql`lower(${table.invitedEmail})`)
        .where(sql`${table.status} = 'pending'`),
      index('memberships_workspace_id_status_idx').on(
        table.workspaceId,
        table.status,
        table.userId,
      ),
      index('memberships_user_id_status_workspace_id_idx').on(
        table.userId,
        table.status,
        table.workspaceId,
      ),
      check('memberships_status_check', sql`${table.status} in (${membershipStatusList})`),
      check(
        'memberships_display_name_check',
        sql`${table.displayName} is null or (char_length(${table.displayName}) between 1 and 80 and ${table.displayName} = btrim(${table.displayName}))`,
      ),
      check(
        'memberships_notification_email_check',
        sql`${table.notificationEmail} is null or (char_length(${table.notificationEmail}) <= 254 and ${table.notificationEmail} ~ ${emailAddressPattern})`,
      ),
      check(
        'memberships_identity_state_check',
        sql`(
          ${table.status} = 'pending'
          and ${table.userId} is null
          and ${table.invitedEmail} is not null
        ) or (
          ${table.status} = 'active'
          and ${table.userId} is not null
          and ${table.invitedEmail} is null
        ) or ${table.status} = 'revoked'`,
      ),
      tenantPolicy('memberships_tenant_policy', table.workspaceId),
      backupReadPolicy('memberships'),
    ],
  )
  .enableRLS();

export const roles = appSchema
  .table(
    'roles',
    {
      id: uuid('id').defaultRandom().primaryKey(),
      workspaceId: uuid('workspace_id')
        .notNull()
        .references(() => workspaces.id, { onDelete: 'cascade' }),
      name: roleName('name').notNull(),
      createdAt: createdAt(),
    },
    (table) => [
      unique('roles_workspace_id_id_unique').on(table.workspaceId, table.id),
      unique('roles_workspace_id_name_unique').on(table.workspaceId, table.name),
      tenantPolicy('roles_tenant_policy', table.workspaceId),
      backupReadPolicy('roles'),
    ],
  )
  .enableRLS();

export const membershipRoles = appSchema
  .table(
    'membership_roles',
    {
      id: uuid('id').defaultRandom().primaryKey(),
      workspaceId: uuid('workspace_id')
        .notNull()
        .references(() => workspaces.id, { onDelete: 'cascade' }),
      membershipId: uuid('membership_id').notNull(),
      roleId: uuid('role_id').notNull(),
      createdAt: createdAt(),
    },
    (table) => [
      unique('membership_roles_workspace_id_id_unique').on(table.workspaceId, table.id),
      unique('membership_roles_workspace_membership_role_unique').on(
        table.workspaceId,
        table.membershipId,
        table.roleId,
      ),
      foreignKey({
        name: 'membership_roles_workspace_membership_fk',
        columns: [table.workspaceId, table.membershipId],
        foreignColumns: [memberships.workspaceId, memberships.id],
      }).onDelete('cascade'),
      foreignKey({
        name: 'membership_roles_workspace_role_fk',
        columns: [table.workspaceId, table.roleId],
        foreignColumns: [roles.workspaceId, roles.id],
      }).onDelete('cascade'),
      index('membership_roles_workspace_id_role_id_idx').on(table.workspaceId, table.roleId),
      tenantPolicy('membership_roles_tenant_policy', table.workspaceId),
      backupReadPolicy('membership_roles'),
    ],
  )
  .enableRLS();

export const permissions = appSchema
  .table(
    'permissions',
    {
      id: uuid('id').defaultRandom().primaryKey(),
      workspaceId: uuid('workspace_id')
        .notNull()
        .references(() => workspaces.id, { onDelete: 'cascade' }),
      name: permissionName('name').notNull(),
      createdAt: createdAt(),
    },
    (table) => [
      unique('permissions_workspace_id_id_unique').on(table.workspaceId, table.id),
      unique('permissions_workspace_id_name_unique').on(table.workspaceId, table.name),
      tenantPolicy('permissions_tenant_policy', table.workspaceId),
      backupReadPolicy('permissions'),
    ],
  )
  .enableRLS();

export const membershipPermissions = appSchema
  .table(
    'membership_permissions',
    {
      id: uuid('id').defaultRandom().primaryKey(),
      workspaceId: uuid('workspace_id')
        .notNull()
        .references(() => workspaces.id, { onDelete: 'cascade' }),
      membershipId: uuid('membership_id').notNull(),
      permissionId: uuid('permission_id').notNull(),
      effect: permissionEffect('effect').default('allow').notNull(),
      createdAt: createdAt(),
    },
    (table) => [
      unique('membership_permissions_workspace_id_id_unique').on(table.workspaceId, table.id),
      unique('membership_permissions_workspace_membership_permission_unique').on(
        table.workspaceId,
        table.membershipId,
        table.permissionId,
      ),
      foreignKey({
        name: 'membership_permissions_workspace_membership_fk',
        columns: [table.workspaceId, table.membershipId],
        foreignColumns: [memberships.workspaceId, memberships.id],
      }).onDelete('cascade'),
      foreignKey({
        name: 'membership_permissions_workspace_permission_fk',
        columns: [table.workspaceId, table.permissionId],
        foreignColumns: [permissions.workspaceId, permissions.id],
      }).onDelete('cascade'),
      index('membership_permissions_workspace_id_permission_id_idx').on(
        table.workspaceId,
        table.permissionId,
      ),
      tenantPolicy('membership_permissions_tenant_policy', table.workspaceId),
      backupReadPolicy('membership_permissions'),
    ],
  )
  .enableRLS();

// ---------------------------------------------------------------------------
// Contacts and leads
// ---------------------------------------------------------------------------

/**
 * One person across every site, merged by normalized email (owner decision
 * 2026-10-25: email only, lower-cased and trimmed; Gmail dots and `+tags` are
 * kept). This is the documented exception to "every table carries
 * workspace_id": the same customer ordering a SIM on one site and asking about
 * internet on another must resolve to one row, so intake on either site needs
 * to find-or-create it. The policy therefore requires only a verified actor;
 * the backend exposes a contact to staff only through a lead of the current
 * workspace, never by listing this table.
 */
export const contacts = appSchema
  .table(
    'contacts',
    {
      id: uuid('id').defaultRandom().primaryKey(),
      /** Normalized: `lower(btrim(email))`. The unique key the merge runs on. */
      email: text('email').notNull(),
      fullName: text('full_name'),
      phone: text('phone'),
      countryCode: text('country_code'),
      createdAt: createdAt(),
      updatedAt: updatedAt(),
    },
    (table) => [
      unique('contacts_email_unique').on(table.email),
      check(
        'contacts_email_normalized_check',
        sql`${table.email} = lower(btrim(${table.email})) and position('@' in ${table.email}) > 1`,
      ),
      actorPolicy('contacts_actor_policy'),
      backupReadPolicy('contacts'),
    ],
  )
  .enableRLS();

/**
 * The tags a site keeps (Settings, Tags): made there or on a lead by the owner
 * or a manager, or saved the first time one is put on a lead. It holds the
 * names only; which leads carry one is `leads.tags`. `key` is the name as
 * contracts `leadTagKey` compares it, so two capitalisations are one tag.
 */
export const leadTagCatalog = appSchema
  .table(
    'lead_tags',
    {
      workspaceId: uuid('workspace_id')
        .notNull()
        .references(() => workspaces.id, { onDelete: 'cascade' }),
      key: text('key').notNull(),
      name: text('name').notNull(),
      /** Null for the tags already on leads when the table was made. */
      createdBy: uuid('created_by'),
      createdAt: createdAt(),
    },
    (table) => [
      primaryKey({ columns: [table.workspaceId, table.key] }),
      check('lead_tags_name_check', sql`char_length(${table.name}) between 1 and 40`),
      tenantPolicy('lead_tags_tenant_policy', table.workspaceId),
      backupReadPolicy('lead_tags'),
    ],
  )
  .enableRLS();

/**
 * Every submission a website sends: a SIM order, an internet or mobility
 * enquiry, a partner application, a contact message. `lead_type` names the
 * entry in the lead-type registry, which owns the `payload` schema and the
 * per-type working stages; `external_ref` is the source system's own
 * identifier (an order number such as `MS-123`) so a migrated or mirrored
 * record is created once per site and type.
 *
 * `status` is the form's lifecycle (`incomplete` while the customer is still
 * filling it in, then `submitted`); `stage` is where staff are working it
 * (`new`, `contacted`, `won`…), one of the type's registry stages. The column
 * only checks the slug shape: which stages a type has is the registry's call,
 * enforced by the backend.
 */
export const leads = appSchema
  .table(
    'leads',
    {
      id: uuid('id').defaultRandom().primaryKey(),
      workspaceId: uuid('workspace_id')
        .notNull()
        .references(() => workspaces.id, { onDelete: 'cascade' }),
      leadType: text('lead_type').notNull(),
      status: text('status').notNull(),
      stage: text('stage').default('new').notNull(),
      fullName: text('full_name'),
      email: text('email'),
      phone: text('phone'),
      countryCode: text('country_code'),
      contactId: uuid('contact_id').references(() => contacts.id, { onDelete: 'set null' }),
      assignedActorId: uuid('assigned_actor_id'),
      externalRef: text('external_ref'),
      payload: jsonb('payload'),
      attribution: jsonb('attribution').notNull().default({}),
      /**
       * Values of the site's custom properties (`app.properties`, origin
       * `custom`), keyed by property key. Staff-written only; the backend
       * parses each value by its property's kind before it is stored.
       */
      customValues: jsonb('custom_values').notNull().default({}),
      /** The tags staff and automations put on it (contracts `leadTagSchema`), in the order added. */
      tags: text('tags').array().notNull().default([]),
      /**
       * An order lead's order (`sim_order`, `internet`, `mobility`): the plan
       * link, the plan frozen at submission, `quantity`, `paymentStatus` and
       * `carrierCommission` (contracts `leadOrderSchema`). `{}` for every
       * other type, and for an order not yet given one (the backend reads it
       * as the default order).
       */
      orderDetails: jsonb('order_details').notNull().default({}),
      consentVersion: text('consent_version').notNull(),
      /**
       * When the lead was submitted: by the website, or by staff rescuing the
       * checkout (issue #94). Null while it is a draft, and for an imported
       * order, which keeps its own `created_at` as its date. Migration 0046
       * filled it for the leads submitted before it.
       */
      submittedAt: timestamp('submitted_at', { withTimezone: true, mode: 'date' }),
      customerDataRestrictedAt: timestamp('customer_data_restricted_at', {
        withTimezone: true,
        mode: 'date',
      }),
      deletedAt: timestamp('deleted_at', { withTimezone: true, mode: 'date' }),
      createdAt: createdAt(),
      updatedAt: updatedAt(),
    },
    (table) => [
      unique('leads_workspace_id_id_unique').on(table.workspaceId, table.id),
      check('leads_status_check', sql`${table.status} in (${leadStatusList})`),
      check('leads_stage_check', sql`${table.stage} ~ '^[a-z0-9_]{1,64}$'`),
      check('leads_lead_type_check', sql`${table.leadType} ~ '^[a-z0-9_]{1,64}$'`),
      check('leads_custom_values_check', sql`jsonb_typeof(${table.customValues}) = 'object'`),
      check('leads_order_details_check', sql`jsonb_typeof(${table.orderDetails}) = 'object'`),
      check(
        'leads_external_ref_check',
        sql`${table.externalRef} is null or char_length(${table.externalRef}) between 1 and 128`,
      ),
      uniqueIndex('leads_workspace_type_external_ref_unique')
        .on(table.workspaceId, table.leadType, table.externalRef)
        .where(sql`${table.externalRef} is not null`),
      index('leads_workspace_id_status_idx').on(table.workspaceId, table.status),
      index('leads_workspace_id_updated_at_idx').on(table.workspaceId, table.updatedAt),
      index('leads_workspace_id_lead_type_idx').on(
        table.workspaceId,
        table.leadType,
        table.updatedAt,
      ),
      // The board: one type's leads grouped by stage, newest first.
      index('leads_workspace_type_stage_idx').on(
        table.workspaceId,
        table.leadType,
        table.stage,
        table.updatedAt,
      ),
      index('leads_workspace_id_contact_id_idx').on(table.workspaceId, table.contactId),
      // Covers the single-column contacts FK, so removing a contact does not scan leads.
      index('leads_contact_id_idx').on(table.contactId),
      index('leads_workspace_id_assigned_actor_idx').on(table.workspaceId, table.assignedActorId),
      // Customer tracking finds a site's leads by the normalized email (`/track`).
      index('leads_workspace_email_idx').on(table.workspaceId, sql`lower(btrim(${table.email}))`),
      tenantPolicy('leads_tenant_policy', table.workspaceId),
      backupReadPolicy('leads'),
    ],
  )
  .enableRLS();

export const leadImportBatches = appSchema
  .table(
    'lead_import_batches',
    {
      id: uuid('id').notNull(),
      workspaceId: uuid('workspace_id')
        .notNull()
        .references(() => workspaces.id, { onDelete: 'cascade' }),
      actorId: uuid('actor_id').notNull(),
      fileName: text('file_name').notNull(),
      requestFingerprint: text('request_fingerprint').notNull(),
      assignedActorId: uuid('assigned_actor_id'),
      tags: text('tags').array().notNull().default([]),
      total: integer('total').notNull(),
      unique: integer('unique_count').notNull(),
      duplicateExisting: integer('duplicate_existing').notNull(),
      duplicateInFile: integer('duplicate_in_file').notNull(),
      invalid: integer('invalid').notNull(),
      imported: integer('imported').notNull().default(0),
      processed: integer('processed').notNull(),
      createdAt: createdAt(),
    },
    (table) => [
      primaryKey({ columns: [table.workspaceId, table.id] }),
      index('lead_import_batches_workspace_created_idx').on(table.workspaceId, table.createdAt),
      check(
        'lead_import_batches_counts_check',
        sql`
        ${table.total} between 1 and 10000
        and ${table.unique} >= 0 and ${table.duplicateExisting} >= 0 and ${table.duplicateInFile} >= 0
        and ${table.invalid} >= 0
        and ${table.unique} + ${table.duplicateExisting} + ${table.duplicateInFile} + ${table.invalid} = ${table.total}
        and ${table.imported} between 0 and ${table.unique}
        and ${table.processed} = ${table.total} - ${table.unique} + ${table.imported}
      `,
      ),
      tenantPolicy('lead_import_batches_tenant_policy', table.workspaceId),
      backupReadPolicy('lead_import_batches'),
    ],
  )
  .enableRLS();

export const leadImportRows = appSchema
  .table(
    'lead_import_rows',
    {
      workspaceId: uuid('workspace_id').notNull(),
      batchId: uuid('batch_id').notNull(),
      rowNumber: integer('row_number').notNull(),
      status: text('status').notNull(),
      messages: text('messages').array().notNull(),
      /** Only unprocessed rows contain contact data. Processing clears this value. */
      pendingLead: jsonb('pending_lead'),
    },
    (table) => [
      primaryKey({ columns: [table.workspaceId, table.batchId, table.rowNumber] }),
      foreignKey({
        name: 'lead_import_rows_batch_fk',
        columns: [table.workspaceId, table.batchId],
        foreignColumns: [leadImportBatches.workspaceId, leadImportBatches.id],
      }).onDelete('cascade'),
      check(
        'lead_import_rows_status_check',
        sql`
        ${table.status} in ('unique','duplicate_existing','duplicate_in_file','invalid')
        and (${table.status} = 'unique' or ${table.pendingLead} is null)
      `,
      ),
      index('lead_import_rows_pending_idx')
        .on(table.workspaceId, table.batchId, table.rowNumber)
        .where(sql`${table.pendingLead} is not null`),
      tenantPolicy('lead_import_rows_tenant_policy', table.workspaceId),
      backupReadPolicy('lead_import_rows'),
    ],
  )
  .enableRLS();

/**
 * Append-only timeline of a lead: notes, status changes, assignments, calls,
 * emails, edits, documents, merges. `app_runtime` is granted SELECT/INSERT
 * only, so history cannot be rewritten from the application.
 */
export const leadActivities = appSchema
  .table(
    'lead_activities',
    {
      id: uuid('id').defaultRandom().primaryKey(),
      workspaceId: uuid('workspace_id')
        .notNull()
        .references(() => workspaces.id, { onDelete: 'cascade' }),
      leadId: uuid('lead_id').notNull(),
      actorId: uuid('actor_id').notNull(),
      kind: text('kind').notNull(),
      body: text('body'),
      data: jsonb('data'),
      // The clock, not the transaction's start: one write can record several
      // moves (a flow's move chained after a person's), and a stage timer
      // tells which move came last by this time.
      createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' })
        .default(sql`clock_timestamp()`)
        .notNull(),
    },
    (table) => [
      unique('lead_activities_workspace_id_id_unique').on(table.workspaceId, table.id),
      foreignKey({
        name: 'lead_activities_workspace_lead_fk',
        columns: [table.workspaceId, table.leadId],
        foreignColumns: [leads.workspaceId, leads.id],
      }).onDelete('cascade'),
      check(
        'lead_activities_kind_check',
        sql`${table.kind} in ('note', 'status_change', 'assignment', 'email', 'call', 'edit', 'document', 'merge', 'system')`,
      ),
      check(
        'lead_activities_body_check',
        sql`${table.body} is null or char_length(${table.body}) between 1 and 4000`,
      ),
      index('lead_activities_workspace_actor_created_idx').on(
        table.workspaceId,
        table.actorId,
        table.createdAt,
      ),
      index('lead_activities_workspace_lead_created_idx').on(
        table.workspaceId,
        table.leadId,
        table.createdAt,
      ),
      // Which leads someone has opened (migration 0049): the sidebar's count of
      // new leads on every navigation, each list row's "New" badge and the
      // unopened filter all ask this of the whole site's timeline.
      index('lead_activities_opened_idx')
        .on(table.workspaceId, table.leadId)
        .where(sql`${table.kind} = 'system' and (${table.data} ->> 'event') = 'opened'`),
      tenantPolicy('lead_activities_tenant_policy', table.workspaceId),
      backupReadPolicy('lead_activities'),
    ],
  )
  .enableRLS();

/**
 * A task with an optional due time and assignee: a follow-up on a lead, or a
 * **plain task** with no lead (`lead_id` null, migration 0038). The composite
 * foreign key stays: under Postgres's default MATCH SIMPLE it is not checked
 * for a null `lead_id` and still ties every other task to a lead of its own
 * site.
 */
export const leadTasks = appSchema
  .table(
    'lead_tasks',
    {
      id: uuid('id').defaultRandom().primaryKey(),
      workspaceId: uuid('workspace_id')
        .notNull()
        .references(() => workspaces.id, { onDelete: 'cascade' }),
      leadId: uuid('lead_id'),
      title: text('title').notNull(),
      dueAt: timestamp('due_at', { withTimezone: true, mode: 'date' }),
      assignedActorId: uuid('assigned_actor_id'),
      status: text('status').default('open').notNull(),
      completedAt: timestamp('completed_at', { withTimezone: true, mode: 'date' }),
      createdBy: uuid('created_by').notNull(),
      createdAt: createdAt(),
      updatedAt: updatedAt(),
    },
    (table) => [
      unique('lead_tasks_workspace_id_id_unique').on(table.workspaceId, table.id),
      foreignKey({
        name: 'lead_tasks_workspace_lead_fk',
        columns: [table.workspaceId, table.leadId],
        foreignColumns: [leads.workspaceId, leads.id],
      }).onDelete('cascade'),
      check('lead_tasks_title_check', sql`char_length(${table.title}) between 1 and 200`),
      check(
        'lead_tasks_status_check',
        sql`${table.status} in ('backlog', 'open', 'in_progress', 'in_review', 'done', 'cancelled')`,
      ),
      check(
        'lead_tasks_completion_check',
        sql`(${table.status} = 'done') = (${table.completedAt} is not null)`,
      ),
      index('lead_tasks_workspace_status_due_idx').on(table.workspaceId, table.status, table.dueAt),
      index('lead_tasks_workspace_lead_idx').on(table.workspaceId, table.leadId),
      // "My tasks": one assignee's open tasks by due time.
      index('lead_tasks_workspace_assignee_status_due_idx').on(
        table.workspaceId,
        table.assignedActorId,
        table.status,
        table.dueAt,
      ),
      tenantPolicy('lead_tasks_tenant_policy', table.workspaceId),
      backupReadPolicy('lead_tasks'),
    ],
  )
  .enableRLS();

/**
 * A scoped bearer token letting an anonymous visitor resume their own draft
 * lead. Verified within the already-established website tenant context —
 * unlike the service credential itself, this never needs a pre-tenant lookup.
 */
export const draftGrants = appSchema
  .table(
    'draft_grants',
    {
      id: uuid('id').defaultRandom().primaryKey(),
      workspaceId: uuid('workspace_id')
        .notNull()
        .references(() => workspaces.id, { onDelete: 'cascade' }),
      leadId: uuid('lead_id').notNull(),
      tokenHash: text('token_hash').notNull(),
      expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'date' }).notNull(),
      revokedAt: timestamp('revoked_at', { withTimezone: true, mode: 'date' }),
      createdAt: createdAt(),
    },
    (table) => [
      unique('draft_grants_token_hash_unique').on(table.tokenHash),
      foreignKey({
        name: 'draft_grants_workspace_lead_fk',
        columns: [table.workspaceId, table.leadId],
        foreignColumns: [leads.workspaceId, leads.id],
      }).onDelete('cascade'),
      index('draft_grants_workspace_id_lead_id_idx').on(table.workspaceId, table.leadId),
      tenantPolicy('draft_grants_tenant_policy', table.workspaceId),
      backupReadPolicy('draft_grants'),
    ],
  )
  .enableRLS();

// ---------------------------------------------------------------------------
// Outbox
// ---------------------------------------------------------------------------

export const outboxJobs = appSchema
  .table(
    'outbox_jobs',
    {
      id: uuid('id').defaultRandom().primaryKey(),
      workspaceId: uuid('workspace_id')
        .notNull()
        .references(() => workspaces.id, { onDelete: 'cascade' }),
      jobType: text('job_type').notNull(),
      dedupeKey: text('dedupe_key').notNull(),
      messageId: uuid('message_id').defaultRandom().notNull(),
      payloadVersion: integer('payload_version').default(1).notNull(),
      payload: jsonb('payload').notNull(),
      status: text('status').default('pending').notNull(),
      attempts: integer('attempts').default(0).notNull(),
      availableAt: timestamp('available_at', { withTimezone: true, mode: 'date' })
        .defaultNow()
        .notNull(),
      lockedAt: timestamp('locked_at', { withTimezone: true, mode: 'date' }),
      leaseOwnerId: uuid('lease_owner_id'),
      leaseExpiresAt: timestamp('lease_expires_at', { withTimezone: true, mode: 'date' }),
      lastAttemptAt: timestamp('last_attempt_at', { withTimezone: true, mode: 'date' }),
      completedAt: timestamp('completed_at', { withTimezone: true, mode: 'date' }),
      uncertainAt: timestamp('uncertain_at', { withTimezone: true, mode: 'date' }),
      lastErrorCode: text('last_error_code'),
      providerId: text('provider_id'),
      outcome: jsonb('outcome'),
      createdAt: createdAt(),
      updatedAt: updatedAt(),
    },
    (table) => [
      unique('outbox_jobs_workspace_id_id_unique').on(table.workspaceId, table.id),
      unique('outbox_jobs_workspace_type_dedupe_unique').on(
        table.workspaceId,
        table.jobType,
        table.dedupeKey,
      ),
      check(
        'outbox_jobs_status_check',
        sql`${table.status} in ('pending', 'processing', 'completed', 'failed', 'uncertain')`,
      ),
      check('outbox_jobs_attempts_check', sql`${table.attempts} >= 0`),
      check('outbox_jobs_payload_version_check', sql`${table.payloadVersion} > 0`),
      check(
        'outbox_jobs_lease_check',
        sql`(${table.status} = 'processing' and ${table.leaseOwnerId} is not null and ${table.leaseExpiresAt} is not null and ${table.lockedAt} is not null) or (${table.status} <> 'processing' and ${table.leaseOwnerId} is null and ${table.leaseExpiresAt} is null)`,
      ),
      index('outbox_jobs_workspace_status_available_idx').on(
        table.workspaceId,
        table.status,
        table.availableAt,
      ),
      tenantPolicy('outbox_jobs_tenant_policy', table.workspaceId),
      backupReadPolicy('outbox_jobs'),
    ],
  )
  .enableRLS();

export const outboxJobAlerts = appSchema
  .table(
    'outbox_job_alerts',
    {
      id: uuid('id').defaultRandom().primaryKey(),
      workspaceId: uuid('workspace_id')
        .notNull()
        .references(() => workspaces.id, { onDelete: 'cascade' }),
      jobId: uuid('job_id').notNull(),
      alertCode: text('alert_code').notNull(),
      resolvedAt: timestamp('resolved_at', { withTimezone: true, mode: 'date' }),
      createdAt: createdAt(),
    },
    (table) => [
      unique('outbox_job_alerts_workspace_id_id_unique').on(table.workspaceId, table.id),
      foreignKey({
        name: 'outbox_job_alerts_workspace_job_fk',
        columns: [table.workspaceId, table.jobId],
        foreignColumns: [outboxJobs.workspaceId, outboxJobs.id],
      }).onDelete('cascade'),
      index('outbox_job_alerts_workspace_unresolved_idx').on(
        table.workspaceId,
        table.resolvedAt,
        table.createdAt,
      ),
      index('outbox_job_alerts_workspace_job_idx').on(table.workspaceId, table.jobId),
      tenantPolicy('outbox_job_alerts_tenant_policy', table.workspaceId),
      backupReadPolicy('outbox_job_alerts'),
    ],
  )
  .enableRLS();

// ---------------------------------------------------------------------------
// Website credentials, rate limits, audit
// ---------------------------------------------------------------------------

export const serviceCredentials = appSchema
  .table(
    'service_credentials',
    {
      id: uuid('id').defaultRandom().primaryKey(),
      workspaceId: uuid('workspace_id')
        .notNull()
        .references(() => workspaces.id, { onDelete: 'cascade' }),
      secretHash: text('secret_hash').notNull(),
      scopes: text('scopes')
        .array()
        .default(sql`array[]::text[]`)
        .notNull(),
      /**
       * The lead types this key may create and save (issue #84, migration
       * 0043): a website lead of any other type is refused and nothing is
       * stored. The backend always writes a list. Null means "not limited":
       * only a key made by a backend from before the column has it, between
       * the migration and that backend's replacement.
       */
      leadTypes: text('lead_types').array(),
      revokedAt: timestamp('revoked_at', { withTimezone: true, mode: 'date' }),
      createdAt: createdAt(),
    },
    (table) => [
      unique('service_credentials_workspace_id_id_unique').on(table.workspaceId, table.id),
      // A credential secret resolves to exactly one workspace before tenant
      // context exists (the website bootstrap lookup); a global unique hash
      // guarantees that resolution is unambiguous.
      unique('service_credentials_secret_hash_unique').on(table.secretHash),
      index('service_credentials_workspace_id_revoked_at_idx').on(
        table.workspaceId,
        table.revokedAt,
      ),
      tenantPolicy('service_credentials_tenant_policy', table.workspaceId),
      backupReadPolicy('service_credentials'),
    ],
  )
  .enableRLS();

/**
 * Durable, bounded per-key rate-limit buckets for public (pre-tenant) requests.
 * There is no tenant policy and no `app_runtime` table grant: the runtime role
 * reaches these rows only through the SECURITY DEFINER `app.rate_limit_hit`
 * function, so a bug in application code cannot read or scan the counters. Rows
 * are keyed per credential/IP + fixed window, never a single global counter.
 */
export const rateLimitBuckets = appSchema
  .table(
    'rate_limit_buckets',
    {
      bucketKey: text('bucket_key').notNull(),
      windowStart: timestamp('window_start', { withTimezone: true, mode: 'date' }).notNull(),
      requestCount: integer('request_count').default(1).notNull(),
      expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'date' }).notNull(),
    },
    (table) => [
      primaryKey({ columns: [table.bucketKey, table.windowStart] }),
      index('rate_limit_buckets_expires_at_idx').on(table.expiresAt),
      backupReadPolicy('rate_limit_buckets'),
    ],
  )
  .enableRLS();

/**
 * Append-only record of who did what. `app_runtime` may SELECT and INSERT, and
 * may UPDATE only `before`/`after` — and only to SQL null (privacy redaction,
 * enforced by the `audit_events_redaction_only` trigger), never to new values.
 */
export const auditEvents = appSchema
  .table(
    'audit_events',
    {
      id: uuid('id').defaultRandom().primaryKey(),
      workspaceId: uuid('workspace_id')
        .notNull()
        .references(() => workspaces.id, { onDelete: 'cascade' }),
      actorId: uuid('actor_id').notNull(),
      actorLabel: text('actor_label').notNull(),
      action: text('action').notNull(),
      entity: text('entity').notNull(),
      entityId: uuid('entity_id').notNull(),
      before: jsonb('before'),
      after: jsonb('after'),
      requestId: uuid('request_id').notNull(),
      createdAt: createdAt(),
    },
    (table) => [
      unique('audit_events_workspace_id_id_unique').on(table.workspaceId, table.id),
      index('audit_events_daily_report_idx')
        .on(table.workspaceId, table.actorId, table.createdAt)
        .where(
          sql`${table.actorLabel} = 'staff actor' and ${table.action} in ('lead.created', 'lead.task_created', 'lead.task_updated')`,
        ),
      index('audit_events_workspace_id_created_at_idx').on(table.workspaceId, table.createdAt),
      index('audit_events_workspace_id_entity_idx').on(
        table.workspaceId,
        table.entity,
        table.entityId,
      ),
      index('audit_events_workspace_id_request_id_idx').on(table.workspaceId, table.requestId),
      tenantPolicy('audit_events_tenant_policy', table.workspaceId),
      backupReadPolicy('audit_events'),
    ],
  )
  .enableRLS();

/** Check-in/checkout history, with employee-authored notes published at checkout. */
/** Workspace rules used when a lead enters a qualifying or reversal stage. */
export const agentPerformanceSettings = appSchema
  .table(
    'agent_performance_settings',
    {
      workspaceId: uuid('workspace_id')
        .primaryKey()
        .references(() => workspaces.id, { onDelete: 'cascade' }),
      stageRules: jsonb('stage_rules').default({}).notNull(),
      defaultModel: text('default_model').default('per_conversion').notNull(),
      defaultAmountMinor: integer('default_amount_minor').default(0).notNull(),
    },
    (table) => [
      check(
        'agent_performance_settings_rules_check',
        sql`jsonb_typeof(${table.stageRules}) = 'object'`,
      ),
      check(
        'agent_performance_settings_terms_check',
        sql`${table.defaultAmountMinor} between 0 and 10000000 and ${table.defaultModel} in ('per_conversion', 'unlock_all', 'above_target', 'fixed_bonus')`,
      ),
      tenantPolicy('agent_performance_settings_tenant_policy', table.workspaceId),
      backupReadPolicy('agent_performance_settings'),
    ],
  )
  .enableRLS();

/** Optional commission terms overriding the workspace defaults for one agent. */
export const agentCommissionSettings = appSchema
  .table(
    'agent_commission_settings',
    {
      workspaceId: uuid('workspace_id')
        .notNull()
        .references(() => workspaces.id, { onDelete: 'cascade' }),
      actorId: uuid('actor_id').notNull(),
      model: text('model').notNull(),
      amountMinor: integer('amount_minor').notNull(),
    },
    (table) => [
      unique('agent_commission_settings_workspace_actor_unique').on(
        table.workspaceId,
        table.actorId,
      ),
      check(
        'agent_commission_settings_terms_check',
        sql`${table.amountMinor} between 0 and 10000000 and ${table.model} in ('per_conversion', 'unlock_all', 'above_target', 'fixed_bonus')`,
      ),
      tenantPolicy('agent_commission_settings_tenant_policy', table.workspaceId),
      backupReadPolicy('agent_commission_settings'),
    ],
  )
  .enableRLS();

/** The first qualifying transition pins the attribution and reporting period. */
export const agentConversions = appSchema
  .table(
    'agent_conversions',
    {
      workspaceId: uuid('workspace_id')
        .notNull()
        .references(() => workspaces.id, { onDelete: 'cascade' }),
      // Keep the sales record after lead removal. No contact information is copied.
      leadId: uuid('lead_id').notNull(),
      leadType: text('lead_type').notNull(),
      stage: text('stage').notNull(),
      actorId: uuid('actor_id'),
      convertedAt: timestamp('converted_at', { withTimezone: true, mode: 'date' }).notNull(),
      reversedAt: timestamp('reversed_at', { withTimezone: true, mode: 'date' }),
    },
    (table) => [
      unique('agent_conversions_workspace_lead_unique').on(table.workspaceId, table.leadId),
      index('agent_conversions_workspace_actor_time_idx')
        .on(table.workspaceId, table.actorId, table.convertedAt)
        .where(sql`${table.reversedAt} is null`),
      index('agent_conversions_workspace_time_idx')
        .on(table.workspaceId, table.convertedAt)
        .where(sql`${table.reversedAt} is null`),
      tenantPolicy('agent_conversions_tenant_policy', table.workspaceId),
      backupReadPolicy('agent_conversions'),
    ],
  )
  .enableRLS();

export const agentGoals = appSchema
  .table(
    'agent_goals',
    {
      id: uuid('id').defaultRandom().primaryKey(),
      workspaceId: uuid('workspace_id')
        .notNull()
        .references(() => workspaces.id, { onDelete: 'cascade' }),
      actorId: uuid('actor_id').notNull(),
      target: integer('target').notNull(),
      period: text('period').notNull(),
      startDay: date('start_day').notNull(),
      endDay: date('end_day').notNull(),
      /** Effective range is [startsAt, endsAt), no matter the agent's local clock. */
      startsAt: timestamp('starts_at', { withTimezone: true, mode: 'date' }).notNull(),
      endsAt: timestamp('ends_at', { withTimezone: true, mode: 'date' }).notNull(),
      renew: boolean('renew').notNull(),
      model: text('model').notNull(),
      amountMinor: integer('amount_minor').notNull(),
      paidAt: timestamp('paid_at', { withTimezone: true, mode: 'date' }),
      paidMinor: bigint('paid_minor', { mode: 'number' }),
    },
    (table) => [
      index('agent_goals_workspace_actor_period_idx').on(
        table.workspaceId,
        table.actorId,
        table.startsAt,
        table.endsAt,
      ),
      index('agent_goals_workspace_renew_idx')
        .on(table.workspaceId, table.endsAt)
        .where(sql`${table.renew}`),
      check(
        'agent_goals_period_check',
        sql`${table.startDay} < ${table.endDay} and ${table.startsAt} < ${table.endsAt} and ${table.period} in ('daily', 'weekly', 'monthly', 'custom')`,
      ),
      check(
        'agent_goals_terms_check',
        sql`${table.target} between 1 and 100000 and ${table.amountMinor} between 0 and 10000000 and ${table.model} in ('per_conversion', 'unlock_all', 'above_target', 'fixed_bonus')`,
      ),
      check(
        'agent_goals_payment_check',
        sql`(${table.paidAt} is null and ${table.paidMinor} is null) or (${table.paidAt} >= ${table.endsAt} and ${table.paidMinor} >= 0 and ${table.paidMinor} is not null and ${table.paidAt} is not null)`,
      ),
      tenantPolicy('agent_goals_tenant_policy', table.workspaceId),
      backupReadPolicy('agent_goals'),
    ],
  )
  .enableRLS();

export const staffWorkSessions = appSchema
  .table(
    'staff_work_sessions',
    {
      id: uuid('id').defaultRandom().primaryKey(),
      workspaceId: uuid('workspace_id').notNull(),
      actorId: uuid('actor_id').notNull(),
      day: date('day').notNull(),
      checkedInAt: timestamp('checked_in_at', {
        withTimezone: true,
        mode: 'date',
        precision: 3,
      }).notNull(),
      checkedOutAt: timestamp('checked_out_at', { withTimezone: true, mode: 'date', precision: 3 }),
      challenges: text('challenges'),
      nextSteps: text('next_steps'),
      summary: jsonb('summary'),
      activity: jsonb('activity'),
    },
    (table) => {
      const actor = sql`nullif((select current_setting('app.actor_id', true)), '')::uuid`;
      const inWorkspace = sql`${table.workspaceId} = nullif((select current_setting('app.workspace_id', true)), '')::uuid`;
      const self = sql`${inWorkspace} and ${table.actorId} = ${actor}`;
      return [
        unique('staff_work_sessions_workspace_id_actor_unique').on(
          table.workspaceId,
          table.id,
          table.actorId,
        ),
        foreignKey({
          name: 'staff_work_sessions_workspace_actor_fk',
          columns: [table.workspaceId, table.actorId],
          foreignColumns: [memberships.workspaceId, memberships.userId],
        }).onDelete('cascade'),
        uniqueIndex('staff_work_sessions_one_open_idx')
          .on(table.workspaceId, table.actorId)
          .where(sql`${table.checkedOutAt} is null`),
        index('staff_work_sessions_workspace_day_idx').on(
          table.workspaceId,
          table.day,
          table.actorId,
        ),
        index('staff_work_sessions_workspace_actor_day_idx').on(
          table.workspaceId,
          table.actorId,
          table.day,
        ),
        check(
          'staff_work_sessions_day_check',
          sql`${table.day} = (${table.checkedInAt} at time zone 'America/Toronto')::date`,
        ),
        check(
          'staff_work_sessions_checkout_check',
          sql`
          (${table.checkedOutAt} is null and ${table.challenges} is null and ${table.nextSteps} is null
            and ${table.summary} is null and ${table.activity} is null)
          or (${table.checkedOutAt} is not null and ${table.checkedOutAt} >= ${table.checkedInAt}
            and ${table.challenges} is not null and char_length(${table.challenges}) <= 2000
            and ${table.nextSteps} is not null and char_length(${table.nextSteps}) <= 2000
            and ${table.summary} is not null and jsonb_typeof(${table.summary}) = 'object'
            and ${table.activity} is not null and jsonb_typeof(${table.activity}) = 'array')`,
        ),
        pgPolicy('staff_work_sessions_read', {
          for: 'select',
          to: appRuntimeRole,
          using: sql`${inWorkspace} and (${table.actorId} = ${actor} or exists (
            select 1 from app.memberships m
            join app.membership_roles mr on mr.workspace_id = m.workspace_id and mr.membership_id = m.id
            join app.roles r on r.workspace_id = mr.workspace_id and r.id = mr.role_id
            where m.workspace_id = ${table.workspaceId} and m.user_id = ${actor}
              and m.membership_type = 'staff' and m.status = 'active' and r.name = 'owner'
          ))`,
        }),
        pgPolicy('staff_work_sessions_insert', {
          for: 'insert',
          to: appRuntimeRole,
          withCheck: sql`${self} and ${table.checkedOutAt} is null`,
        }),
        pgPolicy('staff_work_sessions_checkout', {
          for: 'update',
          to: appRuntimeRole,
          using: sql`${self} and ${table.checkedOutAt} is null`,
          withCheck: sql`${self} and ${table.checkedOutAt} is not null`,
        }),
        backupReadPolicy('staff_work_sessions'),
      ];
    },
  )
  .enableRLS();

/** Draft text is visible to the author and is removed when the report is submitted. */
export const staffWorkReportDrafts = appSchema
  .table(
    'staff_work_report_drafts',
    {
      id: uuid('id').defaultRandom().primaryKey(),
      workspaceId: uuid('workspace_id').notNull(),
      sessionId: uuid('session_id').notNull(),
      actorId: uuid('actor_id').notNull(),
      challenges: text('challenges').notNull(),
      nextSteps: text('next_steps').notNull(),
    },
    (table) => [
      unique('staff_work_report_drafts_workspace_session_unique').on(
        table.workspaceId,
        table.sessionId,
      ),
      foreignKey({
        name: 'staff_work_report_drafts_workspace_session_actor_fk',
        columns: [table.workspaceId, table.sessionId, table.actorId],
        foreignColumns: [
          staffWorkSessions.workspaceId,
          staffWorkSessions.id,
          staffWorkSessions.actorId,
        ],
      }).onDelete('cascade'),
      check(
        'staff_work_report_drafts_note_length_check',
        sql`char_length(${table.challenges}) <= 2000 and char_length(${table.nextSteps}) <= 2000`,
      ),
      ownerPolicy('staff_work_report_drafts_actor_policy', table.workspaceId, table.actorId),
      backupReadPolicy('staff_work_report_drafts'),
    ],
  )
  .enableRLS();

// ---------------------------------------------------------------------------
// Documents
// ---------------------------------------------------------------------------

/**
 * Document metadata. An upload is staged under a presigned PUT, verified by
 * file signature on finalize, then attached; the object itself lives in the
 * Storage bucket named in `bucket`. `record_type`/`record_id` name the owning
 * record (a lead: an order is a lead's order details).
 */
export const files = appSchema
  .table(
    'files',
    {
      id: uuid('id').defaultRandom().primaryKey(),
      workspaceId: uuid('workspace_id')
        .notNull()
        .references(() => workspaces.id, { onDelete: 'cascade' }),
      recordType: text('record_type').notNull(),
      recordId: uuid('record_id').notNull(),
      documentType: text('document_type').notNull(),
      bucket: text('bucket').notNull(),
      /** The uploader-writable staging object the presigned PUT targets. */
      stagingKey: text('staging_key').notNull(),
      /** The private candidate the uploader cannot write to; set when finalize is claimed. */
      candidateKey: text('candidate_key'),
      /** The attached, verified object served to staff. Equals the candidate key. */
      objectKey: text('object_key'),
      declaredContentType: text('declared_content_type').notNull(),
      detectedMime: text('detected_mime'),
      declaredSizeBytes: integer('declared_size_bytes').notNull(),
      sizeBytes: integer('size_bytes'),
      checksumSha256: text('checksum_sha256'),
      status: text('status').default('uploading').notNull(),
      rejectReason: text('reject_reason'),
      revision: integer('revision').default(1).notNull(),
      /** Set on a superseded object when a replacement is attached to the same slot. */
      supersededByFileId: uuid('superseded_by_file_id'),
      /**
       * A customer's document sent with a pending change request (`/track`):
       * attached to the lead but not current until staff approve the request,
       * so the Documents card and the documents check ignore it meanwhile.
       */
      heldForChangeRequest: boolean('held_for_change_request').default(false).notNull(),
      uploadedBy: uuid('uploaded_by').notNull(),
      expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'date' }).notNull(),
      finalizedAt: timestamp('finalized_at', { withTimezone: true, mode: 'date' }),
      deletedAt: timestamp('deleted_at', { withTimezone: true, mode: 'date' }),
      createdAt: createdAt(),
      updatedAt: updatedAt(),
    },
    (table) => [
      unique('files_workspace_id_id_unique').on(table.workspaceId, table.id),
      uniqueIndex('files_staging_key_unique').on(table.stagingKey),
      uniqueIndex('files_object_key_unique')
        .on(table.objectKey)
        .where(sql`${table.objectKey} is not null`),
      check(
        'files_status_check',
        sql`${table.status} in ('uploading', 'verifying', 'available', 'rejected', 'deleted')`,
      ),
      check(
        'files_record_type_check',
        sql`${table.recordType} in ('lead', 'order', 'job_application')`,
      ),
      // Word and audio are a job application's CV and voice note only
      // (contracts `documentMediaTypesFor`); a lead's documents stay images and PDFs.
      check(
        'files_content_type_check',
        sql`${table.declaredContentType} in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')
          or (${table.recordType} = 'job_application' and ${table.declaredContentType} in (
            'application/msword',
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            'audio/mpeg', 'audio/mp4', 'audio/wav', 'audio/ogg'))`,
      ),
      check('files_declared_size_check', sql`${table.declaredSizeBytes} > 0`),
      check('files_size_check', sql`${table.sizeBytes} is null or ${table.sizeBytes} >= 0`),
      check('files_revision_positive_check', sql`${table.revision} > 0`),
      // An available object must carry the verified provenance; a non-available
      // object must not (so an unchecked object can never look attached).
      check(
        'files_available_provenance_check',
        sql`(
          ${table.status} = 'available'
          and ${table.objectKey} is not null
          and ${table.detectedMime} is not null
          and ${table.checksumSha256} is not null
          and ${table.sizeBytes} is not null
        ) or (
          ${table.status} <> 'available'
        )`,
      ),
      index('files_workspace_record_idx').on(
        table.workspaceId,
        table.recordType,
        table.recordId,
        table.status,
      ),
      index('files_workspace_status_expires_idx').on(
        table.workspaceId,
        table.status,
        table.expiresAt,
      ),
      // One current file per record and document type (#81): attached, not
      // replaced, not held for a change request. Attach, release and import
      // supersede the earlier one first, under a per-slot lock.
      uniqueIndex('files_one_current_per_slot')
        .on(table.workspaceId, table.recordType, table.recordId, table.documentType)
        .where(
          sql`${table.status} = 'available' and ${table.supersededByFileId} is null and not ${table.heldForChangeRequest}`,
        ),
      // The deletion sweep's check that no live file still points at a key (#82).
      index('files_candidate_key_idx')
        .on(table.candidateKey)
        .where(sql`${table.candidateKey} is not null`),
      tenantPolicy('files_tenant_policy', table.workspaceId),
      backupReadPolicy('files'),
    ],
  )
  .enableRLS();

/**
 * The identity a customer gave for a credit check (CanadaWide's mobility order,
 * step 2): a driver's licence photo, held as a verified `files` row, or a SIN.
 * A SIN is never stored readable: `sin_sealed` is AES-256-GCM under
 * `SENSITIVE_FIELDS_KEY`, which only the backend holds, bound to this row;
 * `sin_last3` is what staff see (`*** *** 123`). Append-only for the runtime
 * role: a correction is a new row.
 */
export const leadIdentities = appSchema
  .table(
    'lead_identities',
    {
      id: uuid('id').defaultRandom().primaryKey(),
      workspaceId: uuid('workspace_id')
        .notNull()
        .references(() => workspaces.id, { onDelete: 'cascade' }),
      leadId: uuid('lead_id').notNull(),
      idType: text('id_type').notNull(),
      fileId: uuid('file_id'),
      sinSealed: text('sin_sealed'),
      sinLast3: text('sin_last3'),
      dateOfBirth: date('date_of_birth', { mode: 'string' }),
      creditCheckConsentAt: timestamp('credit_check_consent_at', {
        withTimezone: true,
        mode: 'date',
      }).notNull(),
      createdBy: uuid('created_by').notNull(),
      createdAt: createdAt(),
    },
    (table) => [
      unique('lead_identities_workspace_id_id_unique').on(table.workspaceId, table.id),
      foreignKey({
        name: 'lead_identities_workspace_lead_fk',
        columns: [table.workspaceId, table.leadId],
        foreignColumns: [leads.workspaceId, leads.id],
      }).onDelete('cascade'),
      foreignKey({
        name: 'lead_identities_workspace_file_fk',
        columns: [table.workspaceId, table.fileId],
        foreignColumns: [files.workspaceId, files.id],
      }),
      check('lead_identities_id_type_check', sql`${table.idType} in ('drivers_licence', 'sin')`),
      // A licence is a file and nothing else; a SIN is the sealed number, its
      // last three digits and the date of birth, and no file.
      check(
        'lead_identities_shape_check',
        sql`(
          ${table.idType} = 'drivers_licence'
          and ${table.fileId} is not null
          and ${table.sinSealed} is null
          and ${table.sinLast3} is null
          and ${table.dateOfBirth} is null
        ) or (
          ${table.idType} = 'sin'
          and ${table.fileId} is null
          and ${table.sinSealed} is not null
          and ${table.sinLast3} ~ '^[0-9]{3}$'
          and ${table.dateOfBirth} is not null
        )`,
      ),
      index('lead_identities_workspace_lead_idx').on(
        table.workspaceId,
        table.leadId,
        table.createdAt,
      ),
      index('lead_identities_workspace_file_idx').on(table.workspaceId, table.fileId),
      tenantPolicy('lead_identities_tenant_policy', table.workspaceId),
      backupReadPolicy('lead_identities'),
    ],
  )
  .enableRLS();

/**
 * Immutable provenance of every verified object. One row is written when a
 * file's candidate is attached; a replacement adds the next revision, so
 * review/version history survives even after the current `files` row is
 * tombstoned. `app_runtime` is granted only SELECT/INSERT.
 */
export const fileRevisions = appSchema
  .table(
    'file_revisions',
    {
      id: uuid('id').defaultRandom().primaryKey(),
      workspaceId: uuid('workspace_id')
        .notNull()
        .references(() => workspaces.id, { onDelete: 'cascade' }),
      fileId: uuid('file_id').notNull(),
      revision: integer('revision').notNull(),
      objectKey: text('object_key').notNull(),
      detectedMime: text('detected_mime').notNull(),
      sizeBytes: integer('size_bytes').notNull(),
      checksumSha256: text('checksum_sha256').notNull(),
      createdBy: uuid('created_by').notNull(),
      createdAt: createdAt(),
    },
    (table) => [
      unique('file_revisions_workspace_id_id_unique').on(table.workspaceId, table.id),
      unique('file_revisions_workspace_file_revision_unique').on(
        table.workspaceId,
        table.fileId,
        table.revision,
      ),
      foreignKey({
        name: 'file_revisions_workspace_file_fk',
        columns: [table.workspaceId, table.fileId],
        foreignColumns: [files.workspaceId, files.id],
      }).onDelete('cascade'),
      check('file_revisions_revision_positive_check', sql`${table.revision} > 0`),
      index('file_revisions_workspace_file_idx').on(
        table.workspaceId,
        table.fileId,
        table.revision,
      ),
      index('file_revisions_object_key_idx').on(table.objectKey),
      tenantPolicy('file_revisions_tenant_policy', table.workspaceId),
      backupReadPolicy('file_revisions'),
    ],
  )
  .enableRLS();

/**
 * The storage objects of document files waiting to be deleted (#82, #108):
 * one row per object, written in the same transaction that makes the object
 * disposable (a file tombstoned, a finalize's staging copy, a rejected or
 * expired upload), so a storage failure or a restart between the commit and
 * the delete leaves the work recorded. The `document_cleanup` sweep deletes
 * due rows in batches and marks a row completed only once storage answers
 * that the object is gone (already absent counts); a row whose key a live
 * file still references is completed as `kept_referenced` and nothing is
 * deleted. Completed rows stay, so the backfill of older leftovers never
 * enqueues the same object twice. Keys are the opaque server-generated ones
 * (`staging/…`, `candidate/…`).
 */
export const fileObjectDeletions = appSchema
  .table(
    'file_object_deletions',
    {
      id: uuid('id').defaultRandom().primaryKey(),
      workspaceId: uuid('workspace_id')
        .notNull()
        .references(() => workspaces.id, { onDelete: 'cascade' }),
      bucket: text('bucket').notNull(),
      objectKey: text('object_key').notNull(),
      /** The file the object belonged to; no foreign key, as the row may be erased first. */
      fileId: uuid('file_id'),
      reason: text('reason').notNull(),
      /** Not attempted before this: a staging copy waits out its upload link; a failure backs off. */
      notBefore: timestamp('not_before', { withTimezone: true, mode: 'date' })
        .defaultNow()
        .notNull(),
      attempts: integer('attempts').default(0).notNull(),
      /** The last failure's code (`r2_cleanup_failed`, …), never a key or a message. */
      lastError: text('last_error'),
      completedAt: timestamp('completed_at', { withTimezone: true, mode: 'date' }),
      /** `deleted`, or `kept_referenced` when a live file still pointed at the key. */
      outcome: text('outcome'),
      createdAt: createdAt(),
      updatedAt: updatedAt(),
    },
    (table) => [
      uniqueIndex('file_object_deletions_object_unique').on(
        table.workspaceId,
        table.bucket,
        table.objectKey,
      ),
      index('file_object_deletions_due_idx')
        .on(table.workspaceId, table.notBefore)
        .where(sql`${table.completedAt} is null`),
      check(
        'file_object_deletions_reason_check',
        sql`${table.reason} in ('staging_after_attach', 'upload_rejected', 'upload_expired', 'file_deleted', 'backfill')`,
      ),
      check(
        'file_object_deletions_outcome_check',
        sql`(${table.completedAt} is null and ${table.outcome} is null) or (${table.completedAt} is not null and ${table.outcome} in ('deleted', 'kept_referenced'))`,
      ),
      check('file_object_deletions_attempts_check', sql`${table.attempts} >= 0`),
      tenantPolicy('file_object_deletions_tenant_policy', table.workspaceId),
      backupReadPolicy('file_object_deletions'),
    ],
  )
  .enableRLS();

/**
 * Staff review decisions on a file (approve/reject with a note). Append-only
 * and independent of the signature-verification `status`: a file can be
 * byte-verified (`available`) yet business-rejected by staff.
 */
export const fileReviewEvents = appSchema
  .table(
    'file_review_events',
    {
      id: uuid('id').defaultRandom().primaryKey(),
      workspaceId: uuid('workspace_id')
        .notNull()
        .references(() => workspaces.id, { onDelete: 'cascade' }),
      fileId: uuid('file_id').notNull(),
      actorId: uuid('actor_id').notNull(),
      decision: text('decision').notNull(),
      note: text('note'),
      createdAt: createdAt(),
    },
    (table) => [
      unique('file_review_events_workspace_id_id_unique').on(table.workspaceId, table.id),
      foreignKey({
        name: 'file_review_events_workspace_file_fk',
        columns: [table.workspaceId, table.fileId],
        foreignColumns: [files.workspaceId, files.id],
      }).onDelete('cascade'),
      check(
        'file_review_events_decision_check',
        sql`${table.decision} in ('approved', 'rejected')`,
      ),
      check(
        'file_review_events_note_check',
        sql`${table.note} is null or char_length(${table.note}) between 1 and 2000`,
      ),
      index('file_review_events_workspace_file_created_idx').on(
        table.workspaceId,
        table.fileId,
        table.createdAt,
      ),
      tenantPolicy('file_review_events_tenant_policy', table.workspaceId),
      backupReadPolicy('file_review_events'),
    ],
  )
  .enableRLS();

export type FileReviewEvent = typeof fileReviewEvents.$inferSelect;

// ---------------------------------------------------------------------------
// Email
// ---------------------------------------------------------------------------

/**
 * One row per logical email send. `messageId` is the stable logical job
 * identifier used for provider-level dedupe, never regenerated on retry.
 * `contactHash` is a keyed digest, never the raw address, so this table never
 * carries an unhashed contact detail.
 */
export const emailMessages = appSchema
  .table(
    'email_messages',
    {
      id: uuid('id').defaultRandom().primaryKey(),
      workspaceId: uuid('workspace_id')
        .notNull()
        .references(() => workspaces.id, { onDelete: 'cascade' }),
      messageId: uuid('message_id').notNull(),
      template: text('template').notNull(),
      messageClass: text('message_class').notNull(),
      leadId: uuid('lead_id'),
      contactHash: text('contact_hash').notNull(),
      status: text('status').default('queued').notNull(),
      providerId: text('provider_id'),
      provider: text('provider'),
      providerAccount: text('provider_account'),
      lastErrorCode: text('last_error_code'),
      lastEventAt: timestamp('last_event_at', { withTimezone: true, mode: 'date' }),
      /**
       * The `app.email_template_versions` version a site-content email was
       * rendered from (`0` for the built-in copy); null for an email that is
       * not from a site template.
       */
      templateVersion: integer('template_version'),
      createdAt: createdAt(),
      updatedAt: updatedAt(),
    },
    (table) => [
      unique('email_messages_workspace_id_id_unique').on(table.workspaceId, table.id),
      check(
        'email_messages_template_version_check',
        sql`${table.templateVersion} is null or ${table.templateVersion} >= 0`,
      ),
      unique('email_messages_workspace_message_id_unique').on(table.workspaceId, table.messageId),
      check(
        'email_messages_class_check',
        sql`${table.messageClass} in ('transactional', 'marketing')`,
      ),
      check(
        'email_messages_status_check',
        sql`${table.status} in ('queued', 'sent', 'delivered', 'bounced', 'complained', 'failed', 'uncertain')`,
      ),
      foreignKey({
        name: 'email_messages_workspace_lead_fk',
        columns: [table.workspaceId, table.leadId],
        foreignColumns: [leads.workspaceId, leads.id],
      }),
      unique('email_messages_provider_id_unique').on(
        table.workspaceId,
        table.provider,
        table.providerAccount,
        table.providerId,
      ),
      check(
        'email_messages_provider_pair_check',
        sql`(${table.provider} is null) = (${table.providerAccount} is null)`,
      ),
      index('email_messages_workspace_status_idx').on(table.workspaceId, table.status),
      index('email_messages_workspace_contact_hash_idx').on(table.workspaceId, table.contactHash),
      index('email_messages_workspace_lead_idx').on(table.workspaceId, table.leadId),
      tenantPolicy('email_messages_tenant_policy', table.workspaceId),
      backupReadPolicy('email_messages'),
    ],
  )
  .enableRLS();

/** Minimal provider dedupe tombstones prevent late events from recreating erased associations. */
export const deletedEmailMessages = appSchema
  .table(
    'deleted_email_messages',
    {
      workspaceId: uuid('workspace_id')
        .notNull()
        .references(() => workspaces.id, { onDelete: 'cascade' }),
      messageId: uuid('message_id').notNull(),
      provider: text('provider'),
      providerAccount: text('provider_account'),
      providerId: text('provider_id'),
      createdAt: createdAt(),
    },
    (table) => [
      unique('deleted_email_messages_workspace_message_unique').on(
        table.workspaceId,
        table.messageId,
      ),
      index('deleted_email_messages_provider_idx').on(
        table.workspaceId,
        table.provider,
        table.providerAccount,
        table.providerId,
      ),
      tenantPolicy('deleted_email_messages_tenant_policy', table.workspaceId),
      backupReadPolicy('deleted_email_messages'),
    ],
  )
  .enableRLS();

/**
 * Deliverability suppression — hard bounce, complaint, or manual address
 * block. Deliberately separate from `marketing_consents.marketingOptIn`: a
 * marketing opt-out never lands here, and transactional sends only ever check
 * this table, never the opt-out flag.
 */
export const emailSuppressions = appSchema
  .table(
    'email_suppressions',
    {
      id: uuid('id').defaultRandom().primaryKey(),
      workspaceId: uuid('workspace_id')
        .notNull()
        .references(() => workspaces.id, { onDelete: 'cascade' }),
      contactHash: text('contact_hash').notNull(),
      reason: text('reason').notNull(),
      sourceEventId: text('source_event_id'),
      createdAt: createdAt(),
    },
    (table) => [
      unique('email_suppressions_workspace_id_id_unique').on(table.workspaceId, table.id),
      unique('email_suppressions_workspace_contact_reason_unique').on(
        table.workspaceId,
        table.contactHash,
        table.reason,
      ),
      check(
        'email_suppressions_reason_check',
        sql`${table.reason} in ('hard_bounce', 'complaint', 'manual')`,
      ),
      index('email_suppressions_workspace_contact_hash_idx').on(
        table.workspaceId,
        table.contactHash,
      ),
      tenantPolicy('email_suppressions_tenant_policy', table.workspaceId),
      backupReadPolicy('email_suppressions'),
    ],
  )
  .enableRLS();

/**
 * Marketing opt-in state (CASL). Recorded per lead at capture with the consent
 * version; unsubscribe writes a new row rather than mutating history so the
 * capture record is preserved. Only a false consent with the fixed
 * retained-opt-out version may omit the lead link, preventing older opt-ins
 * from becoming effective again after a lead is removed.
 */
export const marketingConsents = appSchema
  .table(
    'marketing_consents',
    {
      id: uuid('id').defaultRandom().primaryKey(),
      workspaceId: uuid('workspace_id')
        .notNull()
        .references(() => workspaces.id, { onDelete: 'cascade' }),
      leadId: uuid('lead_id'),
      contactHash: text('contact_hash').notNull(),
      marketingOptIn: boolean('marketing_opt_in').notNull(),
      version: text('version').notNull(),
      capturedAt: timestamp('captured_at', { withTimezone: true, mode: 'date' }).notNull(),
      createdAt: createdAt(),
    },
    (table) => [
      unique('marketing_consents_workspace_id_id_unique').on(table.workspaceId, table.id),
      foreignKey({
        name: 'marketing_consents_workspace_lead_fk',
        columns: [table.workspaceId, table.leadId],
        foreignColumns: [leads.workspaceId, leads.id],
      }),
      check(
        'marketing_consents_reference_check',
        sql`${table.leadId} is not null or (${table.marketingOptIn} = false and ${table.version} = 'retained-opt-out')`,
      ),
      index('marketing_consents_workspace_contact_hash_idx').on(
        table.workspaceId,
        table.contactHash,
        table.capturedAt,
      ),
      index('marketing_consents_workspace_lead_idx').on(table.workspaceId, table.leadId),
      tenantPolicy('marketing_consents_tenant_policy', table.workspaceId),
      backupReadPolicy('marketing_consents'),
    ],
  )
  .enableRLS();

/**
 * Centrally stored follow-up due dates and eligibility. Staff can cancel a
 * scheduled sequence; the runner re-checks lead state, consent and
 * suppression immediately before sending, never trusting this row alone.
 */
export const followUpSchedules = appSchema
  .table(
    'follow_up_schedules',
    {
      id: uuid('id').defaultRandom().primaryKey(),
      workspaceId: uuid('workspace_id')
        .notNull()
        .references(() => workspaces.id, { onDelete: 'cascade' }),
      leadId: uuid('lead_id').notNull(),
      template: text('template').notNull(),
      dueAt: timestamp('due_at', { withTimezone: true, mode: 'date' }).notNull(),
      status: text('status').default('scheduled').notNull(),
      cancelledReason: text('cancelled_reason'),
      cancelledByActorId: uuid('cancelled_by_actor_id'),
      sentMessageId: uuid('sent_message_id'),
      createdAt: createdAt(),
      updatedAt: updatedAt(),
    },
    (table) => [
      unique('follow_up_schedules_workspace_id_id_unique').on(table.workspaceId, table.id),
      foreignKey({
        name: 'follow_up_schedules_workspace_lead_fk',
        columns: [table.workspaceId, table.leadId],
        foreignColumns: [leads.workspaceId, leads.id],
      }),
      check(
        'follow_up_schedules_status_check',
        sql`${table.status} in ('scheduled', 'sent', 'cancelled', 'skipped')`,
      ),
      index('follow_up_schedules_workspace_due_idx').on(
        table.workspaceId,
        table.status,
        table.dueAt,
      ),
      index('follow_up_schedules_workspace_lead_idx').on(table.workspaceId, table.leadId),
      tenantPolicy('follow_up_schedules_tenant_policy', table.workspaceId),
      backupReadPolicy('follow_up_schedules'),
    ],
  )
  .enableRLS();

/**
 * Verified provider delivery-event inbox. Deduplicated by provider event ID
 * within a workspace/account so a replayed or duplicated webhook never
 * double-applies a bounce/complaint suppression.
 */
export const emailProviderEvents = appSchema
  .table(
    'email_provider_events',
    {
      id: uuid('id').defaultRandom().primaryKey(),
      workspaceId: uuid('workspace_id')
        .notNull()
        .references(() => workspaces.id, { onDelete: 'cascade' }),
      providerEventId: text('provider_event_id').notNull(),
      provider: text('provider').notNull(),
      providerAccount: text('provider_account').notNull(),
      eventType: text('event_type').notNull(),
      messageId: uuid('message_id'),
      contactHash: text('contact_hash'),
      receivedAt: timestamp('received_at', { withTimezone: true, mode: 'date' }).notNull(),
      appliedAt: timestamp('applied_at', { withTimezone: true, mode: 'date' }),
      createdAt: createdAt(),
    },
    (table) => [
      unique('email_provider_events_workspace_id_id_unique').on(table.workspaceId, table.id),
      unique('email_provider_events_workspace_provider_event_unique').on(
        table.workspaceId,
        table.provider,
        table.providerAccount,
        table.providerEventId,
      ),
      check(
        'email_provider_events_type_check',
        sql`${table.eventType} in ('delivered', 'bounce', 'complaint', 'reject')`,
      ),
      index('email_provider_events_workspace_message_idx').on(table.workspaceId, table.messageId),
      tenantPolicy('email_provider_events_tenant_policy', table.workspaceId),
      backupReadPolicy('email_provider_events'),
    ],
  )
  .enableRLS();

// ---------------------------------------------------------------------------
// Properties, layouts and saved views (phase 2)
// ---------------------------------------------------------------------------

const propertyObjectList = sql.raw(['lead', 'plan'].map((object) => `'${object}'`).join(', '));
const propertyKindList = sql.raw(
  [
    'text',
    'longText',
    'number',
    'money',
    'date',
    'dateTime',
    'count',
    'yesNo',
    'choice',
    'email',
    'phone',
    'url',
  ]
    .map((kind) => `'${kind}'`)
    .join(', '),
);

/**
 * A site's property definitions per object (`lead` or `plan`): a custom
 * property (`origin = 'custom'`, its values in `leads.custom_values` or
 * `plans.custom_values`) or an override of a built-in from the code catalogue (`origin =
 * 'builtin'`: a relabel or a hide). The runtime role cannot DELETE: a custom
 * property is tombstoned with `deleted_at`, and the unique key includes
 * tombstones, so a deleted key is reserved forever. `drizzle/0010_*.sql`
 * keeps a row's site, object, key, kind and origin fixed, a tombstone
 * permanent, and built-ins un-deletable.
 */
export const properties = appSchema
  .table(
    'properties',
    {
      id: uuid('id').defaultRandom().primaryKey(),
      workspaceId: uuid('workspace_id')
        .notNull()
        .references(() => workspaces.id, { onDelete: 'cascade' }),
      object: text('object').notNull(),
      key: text('key').notNull(),
      origin: text('origin').notNull(),
      label: text('label').notNull(),
      kind: text('kind').notNull(),
      options: jsonb('options').notNull().default([]),
      staffOnly: boolean('staff_only').default(false).notNull(),
      sensitive: boolean('sensitive').default(false).notNull(),
      hidden: boolean('hidden').default(false).notNull(),
      /**
       * A plan property's value is shown to the website (in its plan list
       * and in the plan frozen onto an order). Meaningful for `object =
       * 'plan'` only; the backend refuses it elsewhere.
       */
      websiteVisible: boolean('website_visible').default(false).notNull(),
      /** The lead types the property applies to; empty means every type. */
      leadTypes: text('lead_types')
        .array()
        .default(sql`'{}'::text[]`)
        .notNull(),
      position: integer('position').default(0).notNull(),
      version: integer('version').default(1).notNull(),
      createdBy: uuid('created_by'),
      updatedBy: uuid('updated_by'),
      createdAt: createdAt(),
      updatedAt: updatedAt(),
      deletedAt: timestamp('deleted_at', { withTimezone: true, mode: 'date' }),
    },
    (table) => [
      unique('properties_workspace_id_id_unique').on(table.workspaceId, table.id),
      // Tombstones included on purpose: a deleted key is never reused.
      unique('properties_workspace_object_key_unique').on(
        table.workspaceId,
        table.object,
        table.key,
      ),
      check('properties_object_check', sql`${table.object} in (${propertyObjectList})`),
      check('properties_key_check', sql`${table.key} ~ '^[a-z][A-Za-z0-9_]{0,63}$'`),
      check('properties_origin_check', sql`${table.origin} in ('builtin', 'custom')`),
      check('properties_label_check', sql`length(${table.label}) between 1 and 80`),
      check('properties_kind_check', sql`${table.kind} in (${propertyKindList})`),
      check('properties_options_check', sql`jsonb_typeof(${table.options}) = 'array'`),
      tenantPolicy('properties_tenant_policy', table.workspaceId),
      backupReadPolicy('properties'),
    ],
  )
  .enableRLS();

/**
 * A site's record layout per object and lead type (`''` = the object's
 * default): ordered sections of property keys. One row per
 * `(site, object, lead type)`, replaced in place with `version`.
 */
export const propertyLayouts = appSchema
  .table(
    'property_layouts',
    {
      id: uuid('id').defaultRandom().primaryKey(),
      workspaceId: uuid('workspace_id')
        .notNull()
        .references(() => workspaces.id, { onDelete: 'cascade' }),
      object: text('object').notNull(),
      leadType: text('lead_type').default('').notNull(),
      layout: jsonb('layout').notNull(),
      version: integer('version').default(1).notNull(),
      updatedBy: uuid('updated_by'),
      createdAt: createdAt(),
      updatedAt: updatedAt(),
    },
    (table) => [
      unique('property_layouts_workspace_object_lead_type_unique').on(
        table.workspaceId,
        table.object,
        table.leadType,
      ),
      check('property_layouts_object_check', sql`${table.object} in (${propertyObjectList})`),
      check('property_layouts_lead_type_check', sql`${table.leadType} ~ '^[a-z0-9_]{0,64}$'`),
      check('property_layouts_layout_check', sql`jsonb_typeof(${table.layout}) = 'object'`),
      tenantPolicy('property_layouts_tenant_policy', table.workspaceId),
      backupReadPolicy('property_layouts'),
    ],
  )
  .enableRLS();

/**
 * A person's private saved view of a list (the inbox state minus the
 * free-text search). The owner policy shows a row only to its own actor in
 * its own site, so a colleague's view id reads as missing; removing the
 * membership removes its views.
 */
export const savedViews = appSchema
  .table(
    'saved_views',
    {
      id: uuid('id').defaultRandom().primaryKey(),
      workspaceId: uuid('workspace_id')
        .notNull()
        .references(() => workspaces.id, { onDelete: 'cascade' }),
      actorId: uuid('actor_id').notNull(),
      object: text('object').notNull(),
      name: text('name').notNull(),
      state: jsonb('state').notNull(),
      version: integer('version').default(1).notNull(),
      createdAt: createdAt(),
      updatedAt: updatedAt(),
    },
    (table) => [
      foreignKey({
        name: 'saved_views_workspace_actor_fk',
        columns: [table.workspaceId, table.actorId],
        foreignColumns: [memberships.workspaceId, memberships.userId],
      }).onDelete('cascade'),
      uniqueIndex('saved_views_owner_name_unique').on(
        table.workspaceId,
        table.actorId,
        table.object,
        sql`lower(${table.name})`,
      ),
      check('saved_views_object_check', sql`${table.object} in ('lead')`),
      check('saved_views_name_check', sql`length(btrim(${table.name})) between 1 and 60`),
      check('saved_views_state_check', sql`jsonb_typeof(${table.state}) = 'object'`),
      ownerPolicy('saved_views_owner_policy', table.workspaceId, table.actorId),
      backupReadPolicy('saved_views'),
    ],
  )
  .enableRLS();

// ---------------------------------------------------------------------------
// Plans
// ---------------------------------------------------------------------------

const billingPeriodList = sql.raw(
  ['one_time', 'month', '30_days', '90_days', 'year'].map((period) => `'${period}'`).join(', '),
);

/**
 * A site's plans, one order lead type each (`sim_order`, `internet`,
 * `mobility`): the built-in name, price (integer cents, CAD or USD), billing period,
 * payment rule, active switch and required documents, plus the site's custom
 * plan properties in `custom_values` (`app.properties` with `object =
 * 'plan'`). An order keeps its own frozen copy of the plan in
 * `leads.order_details`, so changing a plan rewrites no order. The runtime
 * role cannot DELETE: a plan that is no longer sold is made inactive.
 * Grants, FORCE RLS and the Get Canada Sim seed are in `drizzle/0012_*.sql`.
 */
export const plans = appSchema
  .table(
    'plans',
    {
      id: uuid('id').defaultRandom().primaryKey(),
      workspaceId: uuid('workspace_id')
        .notNull()
        .references(() => workspaces.id, { onDelete: 'cascade' }),
      leadType: text('lead_type').notNull(),
      name: text('name').notNull(),
      priceMinor: bigint('price_minor', { mode: 'number' }).default(0).notNull(),
      currency: text('currency').default('CAD').notNull(),
      billingPeriod: text('billing_period').default('month').notNull(),
      paymentRequired: boolean('payment_required').default(false).notNull(),
      active: boolean('active').default(true).notNull(),
      requiredDocuments: text('required_documents')
        .array()
        .default(sql`'{}'::text[]`)
        .notNull(),
      customValues: jsonb('custom_values').notNull().default({}),
      position: integer('position').default(0).notNull(),
      /** Staff-only: what the site earns per unit sold, none, a percent of the price or a fixed amount. */
      commissionType: text('commission_type').default('none').notNull(),
      /** Percent × 100 (basis points, 0–10000) when the commission is a percent. */
      commissionRateBps: integer('commission_rate_bps'),
      /** Minor units (cents, the plan's currency) when the commission is fixed. */
      commissionMinor: bigint('commission_minor', { mode: 'number' }),
      version: integer('version').default(1).notNull(),
      createdBy: uuid('created_by'),
      updatedBy: uuid('updated_by'),
      createdAt: createdAt(),
      updatedAt: updatedAt(),
    },
    (table) => [
      unique('plans_workspace_id_id_unique').on(table.workspaceId, table.id),
      uniqueIndex('plans_workspace_type_name_unique').on(
        table.workspaceId,
        table.leadType,
        sql`lower(${table.name})`,
      ),
      check('plans_lead_type_check', sql`${table.leadType} ~ '^[a-z0-9_]{1,64}$'`),
      check('plans_name_check', sql`length(btrim(${table.name})) between 1 and 120`),
      check('plans_price_minor_check', sql`${table.priceMinor} >= 0`),
      check('plans_currency_check', sql`${table.currency} in ('CAD', 'USD')`),
      check('plans_billing_period_check', sql`${table.billingPeriod} in (${billingPeriodList})`),
      check('plans_custom_values_check', sql`jsonb_typeof(${table.customValues}) = 'object'`),
      check(
        'plans_commission_check',
        sql`(${table.commissionType} = 'none' and ${table.commissionRateBps} is null and ${table.commissionMinor} is null)
          or (${table.commissionType} = 'percent' and ${table.commissionRateBps} between 0 and 10000 and ${table.commissionMinor} is null)
          or (${table.commissionType} = 'fixed' and ${table.commissionMinor} >= 0 and ${table.commissionRateBps} is null)`,
      ),
      tenantPolicy('plans_tenant_policy', table.workspaceId),
      backupReadPolicy('plans'),
    ],
  )
  .enableRLS();

// ---------------------------------------------------------------------------
// Hiring
// ---------------------------------------------------------------------------

/**
 * A site's job posts (contracts `hiring.ts`): written in blocks (key details
 * and bullet sections as jsonb lists the contract checks), what the apply
 * form asks for the job, and the fields Google's job search reads. A post is
 * never deleted (the runtime role has no DELETE): it is closed, and a job
 * that was ever open keeps its slug. Grants and FORCE RLS are in
 * `drizzle/0053_hiring_runtime.sql`.
 */
export const jobPostings = appSchema
  .table(
    'job_postings',
    {
      id: uuid('id').defaultRandom().primaryKey(),
      workspaceId: uuid('workspace_id')
        .notNull()
        .references(() => workspaces.id, { onDelete: 'cascade' }),
      slug: text('slug').notNull(),
      status: text('status').default('draft').notNull(),
      title: text('title').notNull(),
      summary: text('summary').default('').notNull(),
      intro: text('intro').default('').notNull(),
      keyDetails: jsonb('key_details').notNull().default([]),
      sections: jsonb('sections').notNull().default([]),
      closing: text('closing').default('').notNull(),
      voiceNote: text('voice_note').default('off').notNull(),
      voiceGuidelinesUrl: text('voice_guidelines_url'),
      screeningQuestion: text('screening_question'),
      employmentType: text('employment_type').notNull(),
      workMode: text('work_mode').notNull(),
      locality: text('locality').notNull(),
      region: text('region').default('').notNull(),
      country: text('country').notNull(),
      /** `{ min, max, currency, unit }` in whole units, or null for no stated pay. */
      salary: jsonb('salary'),
      position: integer('position').default(0).notNull(),
      version: integer('version').default(1).notNull(),
      openedAt: timestamp('opened_at', { withTimezone: true, mode: 'date' }),
      closedAt: timestamp('closed_at', { withTimezone: true, mode: 'date' }),
      createdBy: uuid('created_by'),
      updatedBy: uuid('updated_by'),
      createdAt: createdAt(),
      updatedAt: updatedAt(),
    },
    (table) => [
      unique('job_postings_workspace_id_id_unique').on(table.workspaceId, table.id),
      unique('job_postings_workspace_slug_unique').on(table.workspaceId, table.slug),
      check('job_postings_status_check', sql`${table.status} in ('draft', 'open', 'closed')`),
      check(
        'job_postings_slug_check',
        sql`${table.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(${table.slug}) between 2 and 80`,
      ),
      check('job_postings_title_check', sql`length(btrim(${table.title})) between 2 and 120`),
      check(
        'job_postings_voice_note_check',
        sql`${table.voiceNote} in ('required', 'optional', 'off')`,
      ),
      check(
        'job_postings_employment_type_check',
        sql`${table.employmentType} in ('full_time', 'part_time', 'contract', 'temporary', 'internship')`,
      ),
      check(
        'job_postings_work_mode_check',
        sql`${table.workMode} in ('on_site', 'remote', 'hybrid')`,
      ),
      check('job_postings_country_check', sql`${table.country} ~ '^[A-Z]{2}$'`),
      check(
        'job_postings_blocks_check',
        sql`jsonb_typeof(${table.keyDetails}) = 'array' and jsonb_typeof(${table.sections}) = 'array'`,
      ),
      check(
        'job_postings_salary_check',
        sql`${table.salary} is null or jsonb_typeof(${table.salary}) = 'object'`,
      ),
      // An open job has been opened; a draft never was.
      check(
        'job_postings_opened_check',
        sql`(${table.status} <> 'open' or ${table.openedAt} is not null)`,
      ),
      index('job_postings_workspace_status_position_idx').on(
        table.workspaceId,
        table.status,
        table.position,
      ),
      tenantPolicy('job_postings_tenant_policy', table.workspaceId),
      backupReadPolicy('job_postings'),
    ],
  )
  .enableRLS();

/**
 * One application from a site's careers page. Held as a `draft` while its
 * files upload (the website proves it with a two-hour grant, kept only as a
 * hash), then `submitted`. The job's title, screening question and voice
 * note rule are copied in when it starts, so a later edit to the job never
 * changes what the applicant answered. Not a lead: nothing that reads leads
 * reads this table; only the Hiring routes do, behind `hiring.manage`.
 */
export const jobApplications = appSchema
  .table(
    'job_applications',
    {
      id: uuid('id').defaultRandom().primaryKey(),
      workspaceId: uuid('workspace_id')
        .notNull()
        .references(() => workspaces.id, { onDelete: 'cascade' }),
      jobPostingId: uuid('job_posting_id'),
      jobTitle: text('job_title').notNull(),
      screeningQuestion: text('screening_question'),
      voiceNote: text('voice_note').notNull(),
      status: text('status').default('draft').notNull(),
      stage: text('stage').default('new').notNull(),
      fullName: text('full_name').notNull(),
      email: text('email').notNull(),
      /** `lower(btrim(email))`, for the same email's other applications. */
      emailNormalized: text('email_normalized').notNull(),
      phone: text('phone').notNull(),
      answers: jsonb('answers').notNull(),
      consentVersion: text('consent_version').notNull(),
      grantHash: text('grant_hash'),
      grantExpiresAt: timestamp('grant_expires_at', { withTimezone: true, mode: 'date' }),
      submittedAt: timestamp('submitted_at', { withTimezone: true, mode: 'date' }),
      createdBy: uuid('created_by').notNull(),
      version: integer('version').default(1).notNull(),
      createdAt: createdAt(),
      updatedAt: updatedAt(),
    },
    (table) => [
      unique('job_applications_workspace_id_id_unique').on(table.workspaceId, table.id),
      uniqueIndex('job_applications_grant_hash_unique')
        .on(table.grantHash)
        .where(sql`${table.grantHash} is not null`),
      foreignKey({
        name: 'job_applications_workspace_job_fk',
        columns: [table.workspaceId, table.jobPostingId],
        foreignColumns: [jobPostings.workspaceId, jobPostings.id],
      }),
      check('job_applications_status_check', sql`${table.status} in ('draft', 'submitted')`),
      check(
        'job_applications_stage_check',
        sql`${table.stage} in ('new', 'shortlisted', 'interview', 'no_show', 'hired', 'rejected')`,
      ),
      check(
        'job_applications_voice_note_check',
        sql`${table.voiceNote} in ('required', 'optional', 'off')`,
      ),
      check(
        'job_applications_submitted_check',
        sql`(${table.status} = 'submitted') = (${table.submittedAt} is not null)`,
      ),
      check('job_applications_answers_check', sql`jsonb_typeof(${table.answers}) = 'object'`),
      check(
        'job_applications_contact_check',
        sql`length(${table.fullName}) between 1 and 120 and length(${table.email}) between 3 and 254 and length(${table.phone}) between 7 and 32`,
      ),
      index('job_applications_workspace_status_submitted_idx').on(
        table.workspaceId,
        table.status,
        table.submittedAt,
      ),
      index('job_applications_workspace_email_idx').on(table.workspaceId, table.emailNormalized),
      index('job_applications_workspace_job_idx').on(table.workspaceId, table.jobPostingId),
      tenantPolicy('job_applications_tenant_policy', table.workspaceId),
      backupReadPolicy('job_applications'),
    ],
  )
  .enableRLS();

/** Staff notes on an application, written once (no UPDATE or DELETE grant). */
export const jobApplicationNotes = appSchema
  .table(
    'job_application_notes',
    {
      id: uuid('id').defaultRandom().primaryKey(),
      workspaceId: uuid('workspace_id')
        .notNull()
        .references(() => workspaces.id, { onDelete: 'cascade' }),
      applicationId: uuid('application_id').notNull(),
      body: text('body').notNull(),
      authorId: uuid('author_id').notNull(),
      createdAt: createdAt(),
    },
    (table) => [
      foreignKey({
        name: 'job_application_notes_workspace_application_fk',
        columns: [table.workspaceId, table.applicationId],
        foreignColumns: [jobApplications.workspaceId, jobApplications.id],
      }).onDelete('cascade'),
      check('job_application_notes_body_check', sql`length(${table.body}) between 1 and 4000`),
      index('job_application_notes_workspace_application_idx').on(
        table.workspaceId,
        table.applicationId,
      ),
      tenantPolicy('job_application_notes_tenant_policy', table.workspaceId),
      backupReadPolicy('job_application_notes'),
    ],
  )
  .enableRLS();

// ---------------------------------------------------------------------------
// Order tools and customer email
// ---------------------------------------------------------------------------

const quotedList = (values: readonly string[]) =>
  sql.raw(values.map((value) => `'${value}'`).join(', '));

/** Must match contracts' idempotency scopes. */
const idempotencyScopeList = quotedList(['lead_submission']);
/** Must match the backend's `SiteCounter` (`apps/backend/src/leads/site-counter.ts`). */
const siteCounterList = quotedList(['sim_order_ref', 'change_request_no']);
/** Must match contracts' email template keys. */
const emailTemplateKeyList = quotedList([
  'tracking_code',
  'order_received',
  'information_needed',
  'dispatched',
  'activated',
  'cancelled',
  'sim_number_ready',
  'change_approved',
  'change_rejected',
  'application_received',
  'application_rejected',
]);
/** Must match contracts' `BUILT_IN_AUTOMATION_KEYS`. */
const automationKeyList = quotedList([
  'order_received',
  'sim_order_information_needed',
  'sim_order_dispatched',
  'sim_order_activated',
  'sim_order_cancelled',
  'mobility_activated',
]);
/** Must match contracts' `CUSTOM_FLOW_KEY_PATTERN`. */
const customFlowKeyPattern = sql.raw(`'^flow_[a-z0-9]{16}$'`);
/** Must match contracts' `SITE_TEMPLATE_KEY_PATTERN`. */
const siteTemplateKeyPattern = sql.raw(`'^tpl_[a-z0-9]{16}$'`);
/** Must match contracts' `AUTOMATION_KEY_SHAPE`: a run names any flow's key. */
const automationKeyShape = sql.raw(`'^[a-z][a-z0-9_]{2,63}$'`);
/** Must match contracts' `AUTOMATION_REASON_SHAPE`; the reasons themselves are a contracts enum. */
const automationReasonShape = sql.raw(`'^[a-z][a-z0-9_]{0,63}$'`);
/** Must match contracts' `STEP_ID_PATTERN`. */
const automationStepIdPattern = sql.raw(`'^[a-z0-9_]{1,40}$'`);
/** Phase 4's run outcomes, kept only on runs written before the flows (spec §4). */
const automationRunOutcomeList = quotedList(['queued', 'skipped']);
/** Must match contracts' `AUTOMATION_RUN_STATUSES`. */
const automationRunStatusList = quotedList([
  'waiting',
  'completed',
  'skipped',
  'failed',
  'cancelled',
]);
/** Must match contracts' `AUTOMATION_STEP_OUTCOMES`. */
const automationStepOutcomeList = quotedList(['done', 'skipped', 'failed', 'waiting', 'cancelled']);
/** Must match contracts' `FLOW_STEP_KINDS`. */
const automationStepKindList = quotedList([
  'send_email',
  'create_task',
  'assign_lead',
  'update_lead',
  'notify_staff',
  'send_data',
  'if_else',
  'wait',
  'write_email',
  'wait_until',
  'wait_for',
  'move_campaign',
]);
/** Must match contracts' `FLOW_TRIGGER_KINDS`. */
const automationTriggerKindList = quotedList([
  'lead_submitted',
  'stage_entered',
  'time_in_stage',
  'task_overdue',
  'after_submitted',
  'campaign_picked',
  'property_changed',
  'date_near',
  'customer_replied',
  'tag_added',
]);
/** Must match contracts' `AUTOMATION_VERSION_STATUSES`. */
const automationVersionStatusList = quotedList(['draft', 'active', 'retired', 'discarded']);
/** Must match contracts' `AUTOMATION_WAIT_STATUSES`. */
const automationWaitStatusList = quotedList(['pending', 'resumed', 'cancelled']);
/** Must match contracts' `AUTOMATION_TIMER_STATUSES`. */
const automationTimerStatusList = quotedList(['pending', 'fired', 'void']);
/** Must match contracts' `AUTOMATION_TIMER_KINDS`. */
const automationTimerKindList = quotedList([
  'time_in_stage',
  'task_overdue',
  'after_submitted',
  'date_near',
]);
/** Must match contracts' `CAMPAIGN_LEAD_STATUSES`. */
const campaignLeadStatusList = quotedList(['scheduled', 'active', 'finished', 'stopped']);
/** Must match contracts' `CAMPAIGN_SOURCES`. */
const campaignSourceList = quotedList(['staff', 'bulk', 'auto', 'flow']);

/**
 * A website's double-submit protection: the keyed hash of the
 * `Idempotency-Key` it sent, the fingerprint of the request body and, once
 * the request has done its work, the lead it made. Claimed in the lead's own
 * transaction; pruned after 7 days by `app.prune_operational_rows`.
 */
export const idempotencyKeys = appSchema
  .table(
    'idempotency_keys',
    {
      id: uuid('id').defaultRandom().primaryKey(),
      workspaceId: uuid('workspace_id')
        .notNull()
        .references(() => workspaces.id, { onDelete: 'cascade' }),
      scope: text('scope').notNull(),
      keyHash: text('key_hash').notNull(),
      requestFingerprint: text('request_fingerprint').notNull(),
      leadId: uuid('lead_id'),
      status: text('status').default('pending').notNull(),
      completedAt: timestamp('completed_at', { withTimezone: true, mode: 'date' }),
      createdAt: createdAt(),
    },
    (table) => [
      unique('idempotency_keys_scope_key_unique').on(table.workspaceId, table.scope, table.keyHash),
      foreignKey({
        name: 'idempotency_keys_workspace_lead_fk',
        columns: [table.workspaceId, table.leadId],
        foreignColumns: [leads.workspaceId, leads.id],
      }).onDelete('cascade'),
      check('idempotency_keys_scope_check', sql`${table.scope} in (${idempotencyScopeList})`),
      check('idempotency_keys_key_hash_check', sql`${table.keyHash} ~ '^[0-9a-f]{64}$'`),
      check(
        'idempotency_keys_request_fingerprint_check',
        sql`${table.requestFingerprint} ~ '^sha256:[0-9a-f]{64}$'`,
      ),
      check('idempotency_keys_status_check', sql`${table.status} in ('pending', 'completed')`),
      check(
        'idempotency_keys_completed_check',
        sql`(${table.status} = 'completed') = (${table.completedAt} is not null and ${table.leadId} is not null)`,
      ),
      index('idempotency_keys_workspace_created_idx').on(table.workspaceId, table.createdAt),
      tenantPolicy('idempotency_keys_tenant_policy', table.workspaceId),
      backupReadPolicy('idempotency_keys'),
    ],
  )
  .enableRLS();

/**
 * A site's own running numbers: `sim_order_ref` is the last `MS-<n>` order
 * number issued to a SIM order. Advanced with a row lock in the transaction
 * that uses the number, so two orders never share one; it only ever goes up.
 * Rows go with their site.
 */
export const siteCounters = appSchema
  .table(
    'site_counters',
    {
      workspaceId: uuid('workspace_id')
        .notNull()
        .references(() => workspaces.id, { onDelete: 'cascade' }),
      counter: text('counter').notNull(),
      /** The last number issued. */
      lastValue: integer('last_value').notNull(),
      updatedAt: updatedAt(),
    },
    (table) => [
      primaryKey({ columns: [table.workspaceId, table.counter] }),
      check('site_counters_counter_check', sql`${table.counter} in (${siteCounterList})`),
      check('site_counters_last_value_check', sql`${table.lastValue} >= 0`),
      tenantPolicy('site_counters_tenant_policy', table.workspaceId),
      backupReadPolicy('site_counters'),
    ],
  )
  .enableRLS();

/**
 * A site's look inside the admin (Settings → Branding): its accent colour and
 * logo, so staff see which site they are in. One row per site, absent until an
 * owner saves it; a null colour is the admin's default blue. The logo is a
 * small raster data URL the browser made (the admin's CSP shows no image from
 * another host), never a link. Customer emails keep Settings → Email's own.
 * Every member reads all of their sites' branding through
 * `app.list_staff_workspace_branding()` (migration 0058).
 */
export const workspaceBranding = appSchema
  .table(
    'workspace_branding',
    {
      workspaceId: uuid('workspace_id')
        .primaryKey()
        .references(() => workspaces.id, { onDelete: 'cascade' }),
      accentColor: text('accent_color'),
      logoData: text('logo_data'),
      updatedBy: uuid('updated_by').notNull(),
      updatedAt: updatedAt(),
    },
    (table) => [
      check(
        'workspace_branding_accent_color_check',
        sql`${table.accentColor} is null or ${table.accentColor} ~ '^#[0-9a-f]{6}$'`,
      ),
      check(
        'workspace_branding_logo_data_check',
        sql`${table.logoData} is null or (char_length(${table.logoData}) <= 100000 and ${table.logoData} ~ '^data:image/(png|jpeg|webp)\\u003bbase64,[A-Za-z0-9+/]+={0,2}$')`,
      ),
      tenantPolicy('workspace_branding_tenant_policy', table.workspaceId),
      backupReadPolicy('workspace_branding'),
    ],
  )
  .enableRLS();

/**
 * A site's customer email identity and look (Settings → Email): the sender,
 * reply-to, logo, brand colour, footer, website link, layout style and accent
 * colour every customer email of the site uses. One row per site, absent until
 * an owner saves it.
 */
export const workspaceEmailSettings = appSchema
  .table(
    'workspace_email_settings',
    {
      workspaceId: uuid('workspace_id')
        .primaryKey()
        .references(() => workspaces.id, { onDelete: 'cascade' }),
      fromName: text('from_name').notNull(),
      fromAddress: text('from_address').notNull(),
      replyTo: text('reply_to'),
      logoUrl: text('logo_url'),
      brandColor: text('brand_color').default('#d72638').notNull(),
      footerText: text('footer_text').default('').notNull(),
      siteUrl: text('site_url'),
      /** `classic` or `hero` (`EMAIL_STYLES` in the contracts); every existing site is `classic`. */
      style: text('style').default('classic').notNull(),
      /** The hero style's status pill colour; null uses a tint of the brand colour. */
      accentColor: text('accent_color'),
      updatedBy: uuid('updated_by').notNull(),
      updatedAt: updatedAt(),
    },
    (table) => [
      check(
        'workspace_email_settings_from_name_check',
        sql`char_length(btrim(${table.fromName})) between 1 and 80`,
      ),
      check(
        'workspace_email_settings_from_address_check',
        sql`char_length(${table.fromAddress}) <= 254 and ${table.fromAddress} ~ ${emailAddressPattern}`,
      ),
      check(
        'workspace_email_settings_reply_to_check',
        sql`${table.replyTo} is null or (char_length(${table.replyTo}) <= 254 and ${table.replyTo} ~ ${emailAddressPattern})`,
      ),
      check(
        'workspace_email_settings_logo_url_check',
        sql`${table.logoUrl} is null or (char_length(${table.logoUrl}) <= 2048 and ${table.logoUrl} ~ '^https://')`,
      ),
      check(
        'workspace_email_settings_brand_color_check',
        sql`${table.brandColor} ~ '^#[0-9a-f]{6}$'`,
      ),
      check(
        'workspace_email_settings_footer_text_check',
        sql`char_length(${table.footerText}) <= 500`,
      ),
      check('workspace_email_settings_style_check', sql`${table.style} in ('classic', 'hero')`),
      check(
        'workspace_email_settings_accent_color_check',
        sql`${table.accentColor} is null or ${table.accentColor} ~ '^#[0-9a-f]{6}$'`,
      ),
      check(
        'workspace_email_settings_site_url_check',
        sql`${table.siteUrl} is null or (char_length(${table.siteUrl}) <= 2048 and ${table.siteUrl} ~ '^https://')`,
      ),
      tenantPolicy('workspace_email_settings_tenant_policy', table.workspaceId),
      backupReadPolicy('workspace_email_settings'),
    ],
  )
  .enableRLS();

/**
 * A site's current copy of one customer email (subject and body in the
 * template markup), at `version`. Content only: whether and when it is sent
 * is an automation's call (`app.automations`). Every save also appends its
 * version to `app.email_template_versions`.
 */
export const emailTemplates = appSchema
  .table(
    'email_templates',
    {
      id: uuid('id').defaultRandom().primaryKey(),
      workspaceId: uuid('workspace_id')
        .notNull()
        .references(() => workspaces.id, { onDelete: 'cascade' }),
      key: text('key').notNull(),
      /** A site-made (`tpl_`) template's name; null for the nine built-ins, which go by their label. */
      name: text('name'),
      subject: text('subject').notNull(),
      body: text('body').notNull(),
      version: integer('version').notNull(),
      updatedBy: uuid('updated_by').notNull(),
      updatedAt: updatedAt(),
      /** Site-made templates only: archived, it is no longer offered and a flow that sends it is skipped. */
      archivedAt: timestamp('archived_at', { withTimezone: true, mode: 'date' }),
    },
    (table) => [
      unique('email_templates_workspace_key_unique').on(table.workspaceId, table.key),
      check(
        'email_templates_key_check',
        sql`${table.key} in (${emailTemplateKeyList}) or ${table.key} ~ ${siteTemplateKeyPattern}`,
      ),
      check(
        'email_templates_name_check',
        sql`(${table.key} ~ '^tpl_') = (${table.name} is not null) and (${table.name} is null or (char_length(${table.name}) between 1 and 80 and ${table.name} = btrim(${table.name})))`,
      ),
      check(
        'email_templates_archived_check',
        sql`${table.archivedAt} is null or ${table.key} ~ '^tpl_'`,
      ),
      check('email_templates_subject_check', sql`char_length(${table.subject}) between 1 and 150`),
      check('email_templates_body_check', sql`char_length(${table.body}) between 1 and 5000`),
      check('email_templates_version_check', sql`${table.version} > 0`),
      tenantPolicy('email_templates_tenant_policy', table.workspaceId),
      backupReadPolicy('email_templates'),
    ],
  )
  .enableRLS();

/**
 * Every saved version of a site's template, append-only (`app_runtime` has
 * SELECT and INSERT only), so a sent email's `template_version` always names
 * the copy it was rendered from.
 */
export const emailTemplateVersions = appSchema
  .table(
    'email_template_versions',
    {
      id: uuid('id').defaultRandom().primaryKey(),
      workspaceId: uuid('workspace_id')
        .notNull()
        .references(() => workspaces.id, { onDelete: 'cascade' }),
      key: text('key').notNull(),
      version: integer('version').notNull(),
      subject: text('subject').notNull(),
      body: text('body').notNull(),
      createdBy: uuid('created_by').notNull(),
      createdAt: createdAt(),
    },
    (table) => [
      unique('email_template_versions_workspace_key_version_unique').on(
        table.workspaceId,
        table.key,
        table.version,
      ),
      check(
        'email_template_versions_key_check',
        sql`${table.key} in (${emailTemplateKeyList}) or ${table.key} ~ ${siteTemplateKeyPattern}`,
      ),
      check(
        'email_template_versions_subject_check',
        sql`char_length(${table.subject}) between 1 and 150`,
      ),
      check(
        'email_template_versions_body_check',
        sql`char_length(${table.body}) between 1 and 5000`,
      ),
      check('email_template_versions_version_check', sql`${table.version} > 0`),
      tenantPolicy('email_template_versions_tenant_policy', table.workspaceId),
      backupReadPolicy('email_template_versions'),
    ],
  )
  .enableRLS();

/**
 * One automation flow of a site (phase 8 spec §4): a built-in (one of the six
 * phase 4 rules, seeded per site) or a custom flow staff built. On or off
 * (off until someone switches it on), its live version (`active_version_id`),
 * a `revision` every draft save, discard, reset and activation bumps (the
 * editor's `expectedRevision`), and when it last ran and how many times. A
 * built-in's `name` may be null (it reads as its label; the conversion and the
 * seeding fill it). An archived flow is custom and off. A paused campaign is on
 * with `paused_at` set: its leads keep their place and nothing runs.
 */
export const automations = appSchema
  .table(
    'automations',
    {
      id: uuid('id').defaultRandom().primaryKey(),
      workspaceId: uuid('workspace_id')
        .notNull()
        .references(() => workspaces.id, { onDelete: 'cascade' }),
      key: text('key').notNull(),
      origin: text('origin').default('builtin').notNull(),
      name: text('name'),
      description: text('description'),
      enabled: boolean('enabled').default(false).notNull(),
      activeVersionId: uuid('active_version_id'),
      revision: integer('revision').default(0).notNull(),
      lastRunAt: timestamp('last_run_at', { withTimezone: true, mode: 'date' }),
      runCount: integer('run_count').default(0).notNull(),
      createdBy: uuid('created_by'),
      createdAt: createdAt(),
      updatedBy: uuid('updated_by').notNull(),
      updatedAt: updatedAt(),
      archivedAt: timestamp('archived_at', { withTimezone: true, mode: 'date' }),
      pausedAt: timestamp('paused_at', { withTimezone: true, mode: 'date' }),
    },
    (table) => [
      unique('automations_workspace_key_unique').on(table.workspaceId, table.key),
      unique('automations_workspace_id_id_unique').on(table.workspaceId, table.id),
      // automations_active_version_fk ((workspace_id, active_version_id) →
      // automation_versions) is added in 0020: the two tables reference each
      // other, which this file cannot type.
      check(
        'automations_key_check',
        sql`(${table.origin} = 'builtin' and ${table.key} in (${automationKeyList})) or (${table.origin} = 'custom' and ${table.key} ~ ${customFlowKeyPattern})`,
      ),
      check('automations_origin_check', sql`${table.origin} in ('builtin', 'custom')`),
      check(
        'automations_archived_check',
        sql`${table.archivedAt} is null or (${table.origin} = 'custom' and not ${table.enabled})`,
      ),
      check('automations_paused_check', sql`${table.pausedAt} is null or ${table.enabled}`),
      check(
        'automations_name_check',
        sql`(${table.name} is null and ${table.origin} = 'builtin') or (${table.name} is not null and char_length(btrim(${table.name})) between 1 and 80)`,
      ),
      check(
        'automations_description_check',
        sql`${table.description} is null or char_length(${table.description}) <= 500`,
      ),
      check('automations_revision_check', sql`${table.revision} >= 0`),
      check('automations_run_count_check', sql`${table.runCount} >= 0`),
      tenantPolicy('automations_tenant_policy', table.workspaceId),
      backupReadPolicy('automations'),
    ],
  )
  .enableRLS();

/**
 * Every version of a flow's definition: at most one `draft` and one `active`
 * per flow, `retired` once replaced, `discarded` when a draft is thrown away.
 * An activated version's definition never changes (a `BEFORE UPDATE` trigger
 * in 0020), so a run waiting on it always finds the steps it started with.
 * `activated_by` is null for a seeded built-in default.
 */
export const automationVersions = appSchema
  .table(
    'automation_versions',
    {
      id: uuid('id').defaultRandom().primaryKey(),
      workspaceId: uuid('workspace_id')
        .notNull()
        .references(() => workspaces.id, { onDelete: 'cascade' }),
      automationId: uuid('automation_id').notNull(),
      version: integer('version').notNull(),
      status: text('status').default('draft').notNull(),
      schemaVersion: integer('schema_version').default(1).notNull(),
      definition: jsonb('definition').notNull(),
      createdBy: uuid('created_by').notNull(),
      createdAt: createdAt(),
      activatedBy: uuid('activated_by'),
      activatedAt: timestamp('activated_at', { withTimezone: true, mode: 'date' }),
      retiredAt: timestamp('retired_at', { withTimezone: true, mode: 'date' }),
    },
    (table) => [
      unique('automation_versions_workspace_id_id_unique').on(table.workspaceId, table.id),
      unique('automation_versions_workspace_automation_version_unique').on(
        table.workspaceId,
        table.automationId,
        table.version,
      ),
      uniqueIndex('automation_versions_one_draft')
        .on(table.workspaceId, table.automationId)
        .where(sql`${table.status} = 'draft'`),
      uniqueIndex('automation_versions_one_active')
        .on(table.workspaceId, table.automationId)
        .where(sql`${table.status} = 'active'`),
      foreignKey({
        name: 'automation_versions_workspace_automation_fk',
        columns: [table.workspaceId, table.automationId],
        foreignColumns: [automations.workspaceId, automations.id],
      }).onDelete('cascade'),
      check(
        'automation_versions_status_check',
        sql`${table.status} in (${automationVersionStatusList})`,
      ),
      check('automation_versions_version_check', sql`${table.version} > 0`),
      check('automation_versions_schema_version_check', sql`${table.schemaVersion} = 1`),
      check(
        'automation_versions_definition_check',
        sql`jsonb_typeof(${table.definition}) = 'object' and octet_length(${table.definition}::text) <= 65536`,
      ),
      check(
        'automation_versions_activated_check',
        sql`(${table.status} in ('active', 'retired')) = (${table.activatedAt} is not null)`,
      ),
      check(
        'automation_versions_retired_check',
        sql`(${table.status} = 'retired') = (${table.retiredAt} is not null)`,
      ),
      tenantPolicy('automation_versions_tenant_policy', table.workspaceId),
      backupReadPolicy('automation_versions'),
    ],
  )
  .enableRLS();

/**
 * One firing of a flow for a lead: `waiting` at a wait step, then
 * `completed`, `skipped` (with why), `failed` or `cancelled`. Once per
 * `(workspace, automation_key, lead, occurrence)`. Rows written before the
 * flows keep phase 4's `outcome` (`queued` with its job, `skipped` with its
 * reason); new rows leave it null. `parent_run_id` names the run whose stage
 * move set this one off (no FK: pruning a parent never blocks). The store only
 * ever updates `status`, `reason`, `detail`, `updated_at` and `finished_at`.
 * Pruned 90 days after it finishes by `app.prune_operational_rows`.
 */
export const automationRuns = appSchema
  .table(
    'automation_runs',
    {
      id: uuid('id').defaultRandom().primaryKey(),
      workspaceId: uuid('workspace_id')
        .notNull()
        .references(() => workspaces.id, { onDelete: 'cascade' }),
      automationKey: text('automation_key').notNull(),
      automationId: uuid('automation_id'),
      versionId: uuid('version_id'),
      leadId: uuid('lead_id').notNull(),
      status: text('status').default('completed').notNull(),
      outcome: text('outcome'),
      reason: text('reason'),
      detail: text('detail'),
      jobId: uuid('job_id'),
      occurrence: text('occurrence'),
      triggerKind: text('trigger_kind'),
      depth: integer('depth').default(0).notNull(),
      parentRunId: uuid('parent_run_id'),
      /**
       * The flows this run's write came through, oldest first (ENG-L1): kept
       * on the run so a long wait's loop guard survives its parents' pruning.
       * Null on runs written before it, which walk `parent_run_id`.
       */
      chain: text('chain').array(),
      createdAt: createdAt(),
      updatedAt: updatedAt(),
      finishedAt: timestamp('finished_at', { withTimezone: true, mode: 'date' }),
    },
    (table) => [
      unique('automation_runs_workspace_id_id_unique').on(table.workspaceId, table.id),
      check(
        'automation_runs_chain_check',
        // AUTOMATION_MAX_CHAIN_DEPTH in @gt-sales/contracts.
        sql`${table.chain} is null or cardinality(${table.chain}) <= 3`,
      ),
      foreignKey({
        name: 'automation_runs_workspace_lead_fk',
        columns: [table.workspaceId, table.leadId],
        foreignColumns: [leads.workspaceId, leads.id],
      }).onDelete('cascade'),
      foreignKey({
        name: 'automation_runs_workspace_automation_fk',
        columns: [table.workspaceId, table.automationId],
        foreignColumns: [automations.workspaceId, automations.id],
      }).onDelete('cascade'),
      foreignKey({
        name: 'automation_runs_workspace_version_fk',
        columns: [table.workspaceId, table.versionId],
        foreignColumns: [automationVersions.workspaceId, automationVersions.id],
      }),
      check(
        'automation_runs_automation_key_check',
        sql`${table.automationKey} ~ ${automationKeyShape}`,
      ),
      check(
        'automation_runs_outcome_check',
        sql`${table.outcome} is null or ${table.outcome} in (${automationRunOutcomeList})`,
      ),
      check(
        'automation_runs_reason_check',
        sql`${table.reason} is null or ${table.reason} ~ ${automationReasonShape}`,
      ),
      check(
        'automation_runs_skipped_reason_check',
        sql`${table.outcome} is distinct from 'skipped' or ${table.reason} is not null`,
      ),
      check(
        'automation_runs_queued_job_check',
        sql`${table.outcome} is distinct from 'queued' or ${table.jobId} is not null`,
      ),
      check('automation_runs_status_check', sql`${table.status} in (${automationRunStatusList})`),
      check(
        'automation_runs_waiting_check',
        sql`${table.status} <> 'waiting' or ${table.finishedAt} is null`,
      ),
      check('automation_runs_depth_check', sql`${table.depth} between 0 and 3`),
      check(
        'automation_runs_trigger_kind_check',
        sql`${table.triggerKind} is null or ${table.triggerKind} in (${automationTriggerKindList})`,
      ),
      check(
        'automation_runs_occurrence_check',
        sql`${table.occurrence} is null or char_length(${table.occurrence}) <= 200`,
      ),
      check(
        'automation_runs_detail_check',
        sql`${table.detail} is null or char_length(${table.detail}) <= 200`,
      ),
      uniqueIndex('automation_runs_occurrence_unique')
        .on(table.workspaceId, table.automationKey, table.leadId, table.occurrence)
        .where(sql`${table.occurrence} is not null`),
      index('automation_runs_workspace_key_created_idx').on(
        table.workspaceId,
        table.automationKey,
        table.createdAt.desc(),
      ),
      index('automation_runs_workspace_automation_created_idx').on(
        table.workspaceId,
        table.automationId,
        table.createdAt.desc(),
      ),
      tenantPolicy('automation_runs_tenant_policy', table.workspaceId),
      backupReadPolicy('automation_runs'),
    ],
  )
  .enableRLS();

/**
 * One step's outcome in a run, append-only: `done`, `skipped` (with why),
 * `failed`, `waiting` (a wait that started; `done` when it resumes) or
 * `cancelled`; the branch an if/else took; the job a mail queued or the task
 * it made. `detail` holds keys, ids or fill-in names, never a value. Goes with
 * its run.
 */
export const automationStepRuns = appSchema
  .table(
    'automation_step_runs',
    {
      id: uuid('id').defaultRandom().primaryKey(),
      workspaceId: uuid('workspace_id')
        .notNull()
        .references(() => workspaces.id, { onDelete: 'cascade' }),
      runId: uuid('run_id').notNull(),
      stepId: text('step_id').notNull(),
      stepKind: text('step_kind').notNull(),
      outcome: text('outcome').notNull(),
      branch: text('branch'),
      reason: text('reason'),
      detail: text('detail'),
      jobId: uuid('job_id'),
      taskId: uuid('task_id'),
      // The clock, not the transaction's start: a run writes several step rows
      // in one transaction, and they are read back in this order.
      createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' })
        .default(sql`clock_timestamp()`)
        .notNull(),
    },
    (table) => [
      foreignKey({
        name: 'automation_step_runs_workspace_run_fk',
        columns: [table.workspaceId, table.runId],
        foreignColumns: [automationRuns.workspaceId, automationRuns.id],
      }).onDelete('cascade'),
      check(
        'automation_step_runs_step_id_check',
        sql`${table.stepId} ~ ${automationStepIdPattern}`,
      ),
      check(
        'automation_step_runs_step_kind_check',
        sql`${table.stepKind} in (${automationStepKindList})`,
      ),
      check(
        'automation_step_runs_outcome_check',
        sql`${table.outcome} in (${automationStepOutcomeList})`,
      ),
      check(
        'automation_step_runs_branch_check',
        sql`${table.branch} is null or ${table.branch} in ('yes', 'no')`,
      ),
      check(
        'automation_step_runs_reason_check',
        sql`${table.reason} is null or ${table.reason} ~ ${automationReasonShape}`,
      ),
      check(
        'automation_step_runs_detail_check',
        sql`${table.detail} is null or char_length(${table.detail}) <= 200`,
      ),
      index('automation_step_runs_workspace_run_created_idx').on(
        table.workspaceId,
        table.runId,
        table.createdAt,
      ),
      tenantPolicy('automation_step_runs_tenant_policy', table.workspaceId),
      backupReadPolicy('automation_step_runs'),
    ],
  )
  .enableRLS();

/**
 * A run paused at a wait step until `resume_at`: `pending`, then `resumed`
 * or `cancelled`. A resume that fails is retried, at most 5 attempts. Goes
 * with its run.
 */
export const automationWaits = appSchema
  .table(
    'automation_waits',
    {
      id: uuid('id').defaultRandom().primaryKey(),
      workspaceId: uuid('workspace_id')
        .notNull()
        .references(() => workspaces.id, { onDelete: 'cascade' }),
      runId: uuid('run_id').notNull(),
      automationId: uuid('automation_id').notNull(),
      leadId: uuid('lead_id').notNull(),
      stepId: text('step_id').notNull(),
      resumeAt: timestamp('resume_at', { withTimezone: true, mode: 'date' }).notNull(),
      status: text('status').default('pending').notNull(),
      attempts: integer('attempts').default(0).notNull(),
      createdAt: createdAt(),
      updatedAt: updatedAt(),
    },
    (table) => [
      unique('automation_waits_run_id_unique').on(table.runId),
      foreignKey({
        name: 'automation_waits_workspace_run_fk',
        columns: [table.workspaceId, table.runId],
        foreignColumns: [automationRuns.workspaceId, automationRuns.id],
      }).onDelete('cascade'),
      check('automation_waits_step_id_check', sql`${table.stepId} ~ ${automationStepIdPattern}`),
      check('automation_waits_status_check', sql`${table.status} in (${automationWaitStatusList})`),
      check('automation_waits_attempts_check', sql`${table.attempts} between 0 and 5`),
      index('automation_waits_workspace_status_resume_idx').on(
        table.workspaceId,
        table.status,
        table.resumeAt,
      ),
      tenantPolicy('automation_waits_tenant_policy', table.workspaceId),
      backupReadPolicy('automation_waits'),
    ],
  )
  .enableRLS();

/**
 * A time trigger waiting for its moment (`time_in_stage`, `task_overdue`,
 * `after_submitted`), written only while its flow is on (spec ruling R3):
 * `pending` until `due_at`, then `fired` or `void` (no longer true, or the
 * flow went off). Once per `(workspace, automation, lead, occurrence)`.
 * `subject_id` is the task of a `task_overdue` timer and `stage` the stage of
 * a `time_in_stage` one. Pruned 90 days after it fired or went void.
 */
export const automationTimers = appSchema
  .table(
    'automation_timers',
    {
      id: uuid('id').defaultRandom().primaryKey(),
      workspaceId: uuid('workspace_id')
        .notNull()
        .references(() => workspaces.id, { onDelete: 'cascade' }),
      automationId: uuid('automation_id').notNull(),
      leadId: uuid('lead_id').notNull(),
      triggerKind: text('trigger_kind').notNull(),
      occurrence: text('occurrence').notNull(),
      subjectId: uuid('subject_id'),
      stage: text('stage'),
      eventAt: timestamp('event_at', { withTimezone: true, mode: 'date' }).notNull(),
      dueAt: timestamp('due_at', { withTimezone: true, mode: 'date' }).notNull(),
      status: text('status').default('pending').notNull(),
      createdAt: createdAt(),
      updatedAt: updatedAt(),
    },
    (table) => [
      unique('automation_timers_occurrence_unique').on(
        table.workspaceId,
        table.automationId,
        table.leadId,
        table.occurrence,
      ),
      foreignKey({
        name: 'automation_timers_workspace_automation_fk',
        columns: [table.workspaceId, table.automationId],
        foreignColumns: [automations.workspaceId, automations.id],
      }).onDelete('cascade'),
      foreignKey({
        name: 'automation_timers_workspace_lead_fk',
        columns: [table.workspaceId, table.leadId],
        foreignColumns: [leads.workspaceId, leads.id],
      }).onDelete('cascade'),
      check(
        'automation_timers_trigger_kind_check',
        sql`${table.triggerKind} in (${automationTimerKindList})`,
      ),
      check(
        'automation_timers_status_check',
        sql`${table.status} in (${automationTimerStatusList})`,
      ),
      check(
        'automation_timers_occurrence_check',
        sql`char_length(${table.occurrence}) between 1 and 200`,
      ),
      check(
        'automation_timers_subject_check',
        sql`(${table.triggerKind} = 'task_overdue') = (${table.subjectId} is not null)`,
      ),
      check(
        'automation_timers_stage_check',
        sql`(${table.triggerKind} = 'time_in_stage') = (${table.stage} is not null)`,
      ),
      index('automation_timers_workspace_status_due_idx').on(
        table.workspaceId,
        table.status,
        table.dueAt,
      ),
      tenantPolicy('automation_timers_tenant_policy', table.workspaceId),
      backupReadPolicy('automation_timers'),
    ],
  )
  .enableRLS();

/**
 * A lead in a campaign (a flow whose definition has `campaign`): `scheduled`
 * until its group starts, `active` while its run goes on, then `finished` or
 * `stopped` with why. A lead is in one campaign at a time, which the partial
 * unique index holds even for two writes at once. `run_id` has no foreign
 * key: runs are pruned after 90 days and this history stays. Keys, ids and
 * counts only; goes with its lead.
 */
export const campaignLeads = appSchema
  .table(
    'campaign_leads',
    {
      id: uuid('id').defaultRandom().primaryKey(),
      workspaceId: uuid('workspace_id')
        .notNull()
        .references(() => workspaces.id, { onDelete: 'cascade' }),
      automationId: uuid('automation_id').notNull(),
      leadId: uuid('lead_id').notNull(),
      runId: uuid('run_id'),
      status: text('status').notNull(),
      source: text('source').notNull(),
      reason: text('reason'),
      emailsSent: integer('emails_sent').default(0).notNull(),
      startsAt: timestamp('starts_at', { withTimezone: true, mode: 'date' }).notNull(),
      addedBy: uuid('added_by').notNull(),
      createdAt: createdAt(),
      updatedAt: updatedAt(),
      endedAt: timestamp('ended_at', { withTimezone: true, mode: 'date' }),
    },
    (table) => [
      // Once per campaign. A tag may start one beside another; every other start
      // is refused while the lead is in one (`joinCampaign`).
      uniqueIndex('campaign_leads_once_per_campaign')
        .on(table.workspaceId, table.automationId, table.leadId)
        .where(sql`${table.status} in ('scheduled', 'active')`),
      foreignKey({
        name: 'campaign_leads_workspace_automation_fk',
        columns: [table.workspaceId, table.automationId],
        foreignColumns: [automations.workspaceId, automations.id],
      }).onDelete('cascade'),
      foreignKey({
        name: 'campaign_leads_workspace_lead_fk',
        columns: [table.workspaceId, table.leadId],
        foreignColumns: [leads.workspaceId, leads.id],
      }).onDelete('cascade'),
      check('campaign_leads_status_check', sql`${table.status} in (${campaignLeadStatusList})`),
      check('campaign_leads_source_check', sql`${table.source} in (${campaignSourceList})`),
      check(
        'campaign_leads_reason_check',
        sql`${table.reason} is null or ${table.reason} ~ ${automationReasonShape}`,
      ),
      check('campaign_leads_emails_check', sql`${table.emailsSent} >= 0`),
      check(
        'campaign_leads_ended_check',
        sql`(${table.status} in ('finished', 'stopped')) = (${table.endedAt} is not null)`,
      ),
      index('campaign_leads_workspace_automation_created_idx').on(
        table.workspaceId,
        table.automationId,
        table.createdAt.desc(),
      ),
      index('campaign_leads_workspace_lead_created_idx').on(
        table.workspaceId,
        table.leadId,
        table.createdAt.desc(),
      ),
      index('campaign_leads_run_idx')
        .on(table.workspaceId, table.runId)
        .where(sql`${table.runId} is not null`),
      index('campaign_leads_due_idx')
        .on(table.workspaceId, table.startsAt)
        .where(sql`${table.status} = 'scheduled'`),
      tenantPolicy('campaign_leads_tenant_policy', table.workspaceId),
      backupReadPolicy('campaign_leads'),
    ],
  )
  .enableRLS();

/**
 * A site's own rules for campaign mail: the hours it goes out in, in the
 * site's time zone, and the most one customer gets a day. No row: the
 * defaults (contracts' `DEFAULT_CAMPAIGN_SETTINGS`).
 */
export const campaignSettings = appSchema
  .table(
    'campaign_settings',
    {
      workspaceId: uuid('workspace_id')
        .primaryKey()
        .references(() => workspaces.id, { onDelete: 'cascade' }),
      timeZone: text('time_zone').notNull(),
      sendFromHour: integer('send_from_hour').notNull(),
      sendUntilHour: integer('send_until_hour').notNull(),
      maxEmailsPerDay: integer('max_emails_per_day').notNull(),
      updatedBy: uuid('updated_by').notNull(),
      updatedAt: updatedAt(),
    },
    (table) => [
      check('campaign_settings_time_zone_check', sql`char_length(${table.timeZone}) <= 60`),
      check(
        'campaign_settings_hours_check',
        sql`${table.sendFromHour} between 0 and 23 and ${table.sendUntilHour} between 1 and 24 and ${table.sendFromHour} < ${table.sendUntilHour}`,
      ),
      check('campaign_settings_max_check', sql`${table.maxEmailsPerDay} between 1 and 10`),
      tenantPolicy('campaign_settings_tenant_policy', table.workspaceId),
      backupReadPolicy('campaign_settings'),
    ],
  )
  .enableRLS();

// ---------------------------------------------------------------------------
// Customer tracking
// ---------------------------------------------------------------------------

/**
 * One six-digit code a customer asked for on the website's `/track`: the
 * site, the keyed hash of the normalized email and of the code (never either
 * in the clear), the wrong guesses so far and when it expires. A newer request
 * consumes the email's pending one. Pruned 24 hours after it expires by
 * `app.prune_operational_rows`.
 */
export const trackingChallenges = appSchema
  .table(
    'tracking_challenges',
    {
      id: uuid('id').defaultRandom().primaryKey(),
      workspaceId: uuid('workspace_id')
        .notNull()
        .references(() => workspaces.id, { onDelete: 'cascade' }),
      emailHash: text('email_hash').notNull(),
      codeHash: text('code_hash').notNull(),
      attempts: integer('attempts').default(0).notNull(),
      status: text('status').default('pending').notNull(),
      expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'date' }).notNull(),
      consumedAt: timestamp('consumed_at', { withTimezone: true, mode: 'date' }),
      createdAt: createdAt(),
    },
    (table) => [
      check('tracking_challenges_email_hash_check', sql`${table.emailHash} ~ '^[0-9a-f]{64}$'`),
      check('tracking_challenges_code_hash_check', sql`${table.codeHash} ~ '^[0-9a-f]{64}$'`),
      check('tracking_challenges_attempts_check', sql`${table.attempts} >= 0`),
      check('tracking_challenges_status_check', sql`${table.status} in ('pending', 'consumed')`),
      check(
        'tracking_challenges_consumed_check',
        sql`(${table.status} = 'consumed') = (${table.consumedAt} is not null)`,
      ),
      index('tracking_challenges_workspace_email_idx').on(
        table.workspaceId,
        table.emailHash,
        table.status,
        table.createdAt.desc(),
      ),
      tenantPolicy('tracking_challenges_tenant_policy', table.workspaceId),
      backupReadPolicy('tracking_challenges'),
    ],
  )
  .enableRLS();

/** A reusable link to one submitted order. Only its keyed hash is stored. */
export const trackingOrderLinks = appSchema
  .table(
    'tracking_order_links',
    {
      id: uuid('id').defaultRandom().primaryKey(),
      workspaceId: uuid('workspace_id')
        .notNull()
        .references(() => workspaces.id, { onDelete: 'cascade' }),
      leadId: uuid('lead_id').notNull(),
      tokenHash: text('token_hash').notNull().unique(),
      expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'date' }).notNull(),
      lastOpenedAt: timestamp('last_opened_at', { withTimezone: true, mode: 'date' }),
      revokedAt: timestamp('revoked_at', { withTimezone: true, mode: 'date' }),
      createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' })
        .default(sql`clock_timestamp()`)
        .notNull(),
    },
    (table) => [
      foreignKey({
        name: 'tracking_order_links_workspace_lead_fk',
        columns: [table.workspaceId, table.leadId],
        foreignColumns: [leads.workspaceId, leads.id],
      }).onDelete('cascade'),
      index('tracking_order_links_workspace_lead_idx').on(table.workspaceId, table.leadId),
      tenantPolicy('tracking_order_links_tenant_policy', table.workspaceId),
      backupReadPolicy('tracking_order_links'),
    ],
  )
  .enableRLS();

/**
 * A customer's request to change their order, made on the website's `/track`
 * and decided by staff. `requested` holds the values asked for: personal
 * data, never copied to the timeline, audit, logs or runs. `staged_file_ids`
 * are the documents sent with it (files held for the request). At most one
 * pending request per lead; a new one replaces it, keeping its number and its
 * documents, as a newer `version`. Kept, never pruned.
 */
export const changeRequests = appSchema
  .table(
    'change_requests',
    {
      id: uuid('id').defaultRandom().primaryKey(),
      workspaceId: uuid('workspace_id')
        .notNull()
        .references(() => workspaces.id, { onDelete: 'cascade' }),
      leadId: uuid('lead_id').notNull(),
      requestNo: integer('request_no').notNull(),
      status: text('status').default('pending').notNull(),
      requested: jsonb('requested').default({}).notNull(),
      stagedFileIds: uuid('staged_file_ids')
        .array()
        .default(sql`array[]::uuid[]`)
        .notNull(),
      version: integer('version').default(1).notNull(),
      createdBy: uuid('created_by').notNull(),
      resolvedBy: uuid('resolved_by'),
      resolvedAt: timestamp('resolved_at', { withTimezone: true, mode: 'date' }),
      createdAt: createdAt(),
      updatedAt: updatedAt(),
    },
    (table) => [
      unique('change_requests_workspace_id_id_unique').on(table.workspaceId, table.id),
      unique('change_requests_workspace_request_no_unique').on(table.workspaceId, table.requestNo),
      foreignKey({
        name: 'change_requests_workspace_lead_fk',
        columns: [table.workspaceId, table.leadId],
        foreignColumns: [leads.workspaceId, leads.id],
      }).onDelete('cascade'),
      check('change_requests_request_no_check', sql`${table.requestNo} > 0`),
      check(
        'change_requests_status_check',
        sql`${table.status} in ('pending', 'approved', 'rejected')`,
      ),
      check('change_requests_version_check', sql`${table.version} > 0`),
      check(
        'change_requests_resolved_check',
        sql`(${table.status} = 'pending') = (${table.resolvedAt} is null) and (${table.resolvedAt} is null) = (${table.resolvedBy} is null)`,
      ),
      uniqueIndex('change_requests_one_pending')
        .on(table.workspaceId, table.leadId)
        .where(sql`${table.status} = 'pending'`),
      index('change_requests_workspace_lead_created_idx').on(
        table.workspaceId,
        table.leadId,
        table.createdAt.desc(),
      ),
      tenantPolicy('change_requests_tenant_policy', table.workspaceId),
      backupReadPolicy('change_requests'),
    ],
  )
  .enableRLS();

/** Expiring AI drafts and atomic save receipts; visible only to their proposing actor. */
export const aiAutomationProposals = appSchema
  .table(
    'ai_automation_proposals',
    {
      id: uuid('id').defaultRandom().primaryKey(),
      workspaceId: uuid('workspace_id')
        .notNull()
        .references(() => workspaces.id, { onDelete: 'cascade' }),
      actorId: uuid('actor_id').notNull(),
      payload: jsonb('payload').notNull(),
      digest: text('digest').notNull(),
      expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
      result: jsonb('result'),
      createdAt: createdAt(),
    },
    (table) => [
      index('ai_automation_proposals_expiry_idx').on(table.expiresAt),
      check(
        'ai_automation_proposals_size_check',
        sql`octet_length(${table.payload}::text) <= 100000`,
      ),
      ownerPolicy('ai_automation_proposals_owner_policy', table.workspaceId, table.actorId),
      backupReadPolicy('ai_automation_proposals'),
    ],
  )
  .enableRLS();

/**
 * One row per Ask AI turn: who, when, which model, how it ended and what it
 * cost (CHAT-6). Counts only: never a prompt, history, tool input or answer.
 * Pruned after 90 days by `prune_operational_rows`.
 */
export const aiTurns = appSchema
  .table(
    'ai_turns',
    {
      id: uuid('id').defaultRandom().primaryKey(),
      workspaceId: uuid('workspace_id')
        .notNull()
        .references(() => workspaces.id, { onDelete: 'cascade' }),
      actorId: uuid('actor_id').notNull(),
      requestId: uuid('request_id').notNull(),
      engine: text('engine').notNull(),
      model: text('model'),
      promptVersion: integer('prompt_version').notNull(),
      outcome: text('outcome').notNull(),
      failureCode: text('failure_code'),
      durationMs: integer('duration_ms').notNull(),
      inputTokens: integer('input_tokens').default(0).notNull(),
      outputTokens: integer('output_tokens').default(0).notNull(),
      toolCalls: integer('tool_calls').default(0).notNull(),
      records: integer('records').default(0).notNull(),
      dataBytes: integer('data_bytes').default(0).notNull(),
      recoveredDraft: boolean('recovered_draft').default(false).notNull(),
      // The effort level the turn was asked at (`AI_EFFORTS`): `normal`, or
      // `high` for a harder question. Rows from before 0037 read `normal`.
      effort: text('effort').default('normal').notNull(),
      createdAt: createdAt(),
    },
    (table) => [
      index('ai_turns_workspace_created_idx').on(table.workspaceId, table.createdAt.desc()),
      check(
        'ai_turns_outcome_check',
        sql`${table.outcome} in ('completed', 'cancelled', 'failed', 'access_lost')`,
      ),
      check(
        'ai_turns_counts_check',
        sql`${table.durationMs} >= 0 and ${table.inputTokens} >= 0 and ${table.outputTokens} >= 0 and ${table.toolCalls} >= 0 and ${table.records} >= 0 and ${table.dataBytes} >= 0`,
      ),
      check(
        'ai_turns_text_check',
        sql`length(${table.engine}) <= 20 and length(coalesce(${table.model}, '')) <= 200 and length(coalesce(${table.failureCode}, '')) <= 60`,
      ),
      check('ai_turns_effort_check', sql`${table.effort} in ('normal', 'high')`),
      tenantPolicy('ai_turns_tenant_policy', table.workspaceId),
      backupReadPolicy('ai_turns'),
    ],
  )
  .enableRLS();

// Ask AI's saved chat. The numeric bounds below repeat `AI_CHAT_LIMITS` and
// `AI_ASSISTANT_LIMITS` in packages/contracts/src/ai-assistant.ts (this
// package cannot import contracts); the backend enforces the same numbers
// before a row is written, so a check here only fires on a bug.

const aiAttachmentImageTypes = sql.raw(`'image/png', 'image/jpeg', 'image/webp'`);
const aiAttachmentTextTypes = sql.raw(`'text/plain', 'text/csv', 'text/markdown'`);

/**
 * One staff member's saved Ask AI conversation on one site. Private: the owner
 * policy shows a row only to its own actor in its own site, so a colleague's
 * (or the site owner's) request for its id reads as missing. The id is chosen
 * by the browser before the first message is sent. Holds a title and the
 * times only; the messages are `ai_messages`. Kept until the member deletes
 * it, never pruned; deleting it removes its messages and attachment rows by
 * cascade (the stored objects are removed by the backend after commit).
 */
export const aiConversations = appSchema
  .table(
    'ai_conversations',
    {
      id: uuid('id').primaryKey(),
      workspaceId: uuid('workspace_id')
        .notNull()
        .references(() => workspaces.id, { onDelete: 'cascade' }),
      actorId: uuid('actor_id').notNull(),
      title: text('title').notNull(),
      createdAt: createdAt(),
      updatedAt: updatedAt(),
      lastMessageAt: timestamp('last_message_at', { withTimezone: true, mode: 'date' })
        .defaultNow()
        .notNull(),
    },
    (table) => [
      // The target of the children's foreign keys. It carries the actor, so a
      // message or a file can only ever belong to a conversation of its own
      // actor: the key check runs without row security, the actor column
      // makes the boundary structural all the same.
      unique('ai_conversations_workspace_actor_id_unique').on(
        table.workspaceId,
        table.actorId,
        table.id,
      ),
      check(
        'ai_conversations_title_check',
        sql`length(btrim(${table.title})) between 1 and 120 and length(${table.title}) <= 120 and ${table.title} !~ '[[:cntrl:]]'`,
      ),
      // The list, newest first, with the id as the keyset tie-breaker.
      index('ai_conversations_owner_recent_idx').on(
        table.workspaceId,
        table.actorId,
        table.lastMessageAt.desc(),
        table.id.desc(),
      ),
      ownerPolicy('ai_conversations_owner_policy', table.workspaceId, table.actorId),
      backupReadPolicy('ai_conversations'),
    ],
  )
  .enableRLS();

/**
 * One message of a saved conversation: the member's question, or the answer
 * as it was actually streamed with its sources, follow-up question and how the
 * turn ended (`outcome`, the same words as `ai_turns.outcome`). Never stores an
 * action card or automation draft (their signed tokens are short-lived by
 * design; `expired_drafts` only counts them), tool input, tool results or
 * model reasoning. Never edited: the runtime role may add and read, and
 * removing the conversation removes its messages.
 */
export const aiMessages = appSchema
  .table(
    'ai_messages',
    {
      id: uuid('id').defaultRandom().primaryKey(),
      workspaceId: uuid('workspace_id').notNull(),
      conversationId: uuid('conversation_id').notNull(),
      actorId: uuid('actor_id').notNull(),
      role: text('role').notNull(),
      text: text('text').notNull(),
      outcome: text('outcome').notNull(),
      errorCode: text('error_code'),
      sources: jsonb('sources').default([]).notNull(),
      followUp: jsonb('follow_up'),
      expiredDrafts: integer('expired_drafts').default(0).notNull(),
      requestId: uuid('request_id'),
      // The effort level of the turn, on both of its rows; null for rows
      // written before 0037.
      effort: text('effort'),
      // When the turn's text was removed because a customer it named had their
      // data restricted or erased (0039, `app.erase_restricted_lead_ai_turns`);
      // the row stays, empty, so the chat shows where it was.
      erasedAt: timestamp('erased_at', { withTimezone: true, mode: 'date' }),
      // The clock, not the transaction's start: a turn's question and answer
      // are ordered by this time.
      createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' })
        .default(sql`clock_timestamp()`)
        .notNull(),
    },
    (table) => [
      foreignKey({
        name: 'ai_messages_conversation_fk',
        columns: [table.workspaceId, table.actorId, table.conversationId],
        foreignColumns: [aiConversations.workspaceId, aiConversations.actorId, aiConversations.id],
      }).onDelete('cascade'),
      // The target of an attachment's message link, within its conversation.
      unique('ai_messages_workspace_conversation_id_unique').on(
        table.workspaceId,
        table.conversationId,
        table.id,
      ),
      check('ai_messages_role_check', sql`${table.role} in ('user', 'assistant')`),
      check('ai_messages_text_check', sql`length(${table.text}) <= 20000`),
      check(
        'ai_messages_outcome_check',
        sql`(${table.role} = 'user' and ${table.outcome} = 'completed') or (${table.role} = 'assistant' and ${table.outcome} in ('completed', 'failed', 'cancelled', 'access_lost'))`,
      ),
      check(
        'ai_messages_error_code_check',
        sql`${table.errorCode} is null or (${table.role} = 'assistant' and ${table.errorCode} ~ '^[a-z][a-z0-9_]{0,59}$')`,
      ),
      check(
        'ai_messages_sources_check',
        sql`jsonb_typeof(${table.sources}) = 'array' and octet_length(${table.sources}::text) <= 131072`,
      ),
      check(
        'ai_messages_follow_up_check',
        sql`${table.followUp} is null or (jsonb_typeof(${table.followUp}) = 'object' and octet_length(${table.followUp}::text) <= 16384)`,
      ),
      check('ai_messages_expired_drafts_check', sql`${table.expiredDrafts} between 0 and 100`),
      check(
        'ai_messages_effort_check',
        sql`${table.effort} is null or ${table.effort} in ('normal', 'high')`,
      ),
      // A retried turn (same request id) stores its question and its answer once each.
      uniqueIndex('ai_messages_request_unique')
        .on(table.workspaceId, table.conversationId, table.requestId, table.role)
        .where(sql`${table.requestId} is not null`),
      index('ai_messages_conversation_created_idx').on(
        table.workspaceId,
        table.conversationId,
        table.createdAt,
        table.id,
      ),
      ownerPolicy('ai_messages_owner_policy', table.workspaceId, table.actorId),
      backupReadPolicy('ai_messages'),
    ],
  )
  .enableRLS();

/**
 * A file a member attached to an Ask AI message: an image, a PDF or a text
 * file, stored in the object store under a server-generated random key (never
 * derived from the name) and verified by its bytes before it is `ready`.
 * Unsent until the message that carries it is written: `conversation_id` and
 * `message_id` are then set together, and the file goes with the conversation.
 * Never attached to a lead and never a row of `app.files`. For a text file,
 * `extracted_text` is its decoded text (bounded); nothing else of a file's
 * content is stored here. Unsent rows older than a day are swept by the
 * backend with their objects.
 */
export const aiAttachments = appSchema
  .table(
    'ai_attachments',
    {
      id: uuid('id').defaultRandom().primaryKey(),
      workspaceId: uuid('workspace_id')
        .notNull()
        .references(() => workspaces.id, { onDelete: 'cascade' }),
      actorId: uuid('actor_id').notNull(),
      conversationId: uuid('conversation_id'),
      messageId: uuid('message_id'),
      kind: text('kind').notNull(),
      mediaType: text('media_type').notNull(),
      fileName: text('file_name').notNull(),
      byteSize: integer('byte_size').notNull(),
      sha256: text('sha256'),
      bucket: text('bucket').notNull(),
      objectKey: text('object_key').notNull(),
      status: text('status').default('pending').notNull(),
      extractedText: text('extracted_text'),
      createdAt: createdAt(),
    },
    (table) => [
      foreignKey({
        name: 'ai_attachments_conversation_fk',
        columns: [table.workspaceId, table.actorId, table.conversationId],
        foreignColumns: [aiConversations.workspaceId, aiConversations.actorId, aiConversations.id],
      }).onDelete('cascade'),
      foreignKey({
        name: 'ai_attachments_message_fk',
        columns: [table.workspaceId, table.conversationId, table.messageId],
        foreignColumns: [aiMessages.workspaceId, aiMessages.conversationId, aiMessages.id],
      }).onDelete('cascade'),
      check(
        'ai_attachments_kind_check',
        sql`(${table.kind} = 'image' and ${table.mediaType} in (${aiAttachmentImageTypes})) or (${table.kind} = 'pdf' and ${table.mediaType} = 'application/pdf') or (${table.kind} = 'text' and ${table.mediaType} in (${aiAttachmentTextTypes}))`,
      ),
      check(
        'ai_attachments_file_name_check',
        sql`length(btrim(${table.fileName})) between 1 and 200 and length(${table.fileName}) <= 200 and ${table.fileName} !~ '[[:cntrl:]/\\\\]'`,
      ),
      check(
        'ai_attachments_byte_size_check',
        sql`${table.byteSize} > 0 and ${table.byteSize} <= case ${table.kind} when 'image' then 5242880 when 'pdf' then 10485760 else 524288 end`,
      ),
      check(
        'ai_attachments_sha256_check',
        sql`${table.sha256} is null or ${table.sha256} ~ '^[0-9a-f]{64}$'`,
      ),
      check(
        'ai_attachments_storage_check',
        sql`length(${table.bucket}) between 1 and 100 and length(${table.objectKey}) between 1 and 300`,
      ),
      check('ai_attachments_status_check', sql`${table.status} in ('pending', 'ready')`),
      check(
        'ai_attachments_ready_check',
        sql`${table.status} = 'pending' or ${table.sha256} is not null`,
      ),
      check(
        'ai_attachments_extracted_text_check',
        sql`${table.extractedText} is null or (${table.kind} = 'text' and ${table.status} = 'ready' and length(${table.extractedText}) <= 20000)`,
      ),
      // Sent means both links set together, and only a verified file is sent.
      check(
        'ai_attachments_link_check',
        sql`(${table.conversationId} is null) = (${table.messageId} is null) and (${table.messageId} is null or ${table.status} = 'ready')`,
      ),
      index('ai_attachments_owner_created_idx').on(
        table.workspaceId,
        table.actorId,
        table.createdAt,
      ),
      index('ai_attachments_message_idx').on(table.workspaceId, table.messageId),
      ownerPolicy('ai_attachments_owner_policy', table.workspaceId, table.actorId),
      backupReadPolicy('ai_attachments'),
    ],
  )
  .enableRLS();

/**
 * The apps a site's automations may send a lead's details to (the `send_data`
 * step): an https address, how it is signed in to and the shape of the data.
 * `sealed_secret` is the app's key sealed by the backend (AES-256-GCM, bound
 * to this row; `crypto/cipher.ts`), never the key itself, and is emptied when
 * the row is archived. `last_*` say how the latest send went, by code only:
 * no lead, no answer of the app's.
 */
export const automationConnections = appSchema
  .table(
    'automation_connections',
    {
      id: uuid('id').defaultRandom().primaryKey(),
      workspaceId: uuid('workspace_id')
        .notNull()
        .references(() => workspaces.id, { onDelete: 'cascade' }),
      name: text('name').notNull(),
      format: text('format').notNull(),
      url: text('url').notNull(),
      auth: text('auth').notNull(),
      headerName: text('header_name'),
      sealedSecret: text('sealed_secret'),
      lastSentAt: timestamp('last_sent_at', { withTimezone: true, mode: 'date' }),
      lastErrorCode: text('last_error_code'),
      lastErrorAt: timestamp('last_error_at', { withTimezone: true, mode: 'date' }),
      createdBy: uuid('created_by').notNull(),
      updatedBy: uuid('updated_by').notNull(),
      createdAt: createdAt(),
      updatedAt: updatedAt(),
      archivedAt: timestamp('archived_at', { withTimezone: true, mode: 'date' }),
    },
    (table) => [
      index('automation_connections_workspace_idx').on(table.workspaceId),
      check('automation_connections_name_check', sql`char_length(${table.name}) between 1 and 80`),
      check(
        'automation_connections_format_check',
        sql`${table.format} in ('json', 'claude_routine')`,
      ),
      check(
        'automation_connections_url_check',
        sql`char_length(${table.url}) <= 2000 and ${table.url} ~ '^https://'`,
      ),
      check(
        'automation_connections_auth_check',
        sql`${table.auth} in ('none', 'bearer', 'header')`,
      ),
      check(
        'automation_connections_header_name_check',
        sql`(${table.auth} = 'header') = (${table.headerName} is not null) and (${table.headerName} is null or ${table.headerName} ~ '^[A-Za-z0-9-]{1,64}$')`,
      ),
      check(
        'automation_connections_sealed_secret_check',
        sql`(${table.sealedSecret} is not null) = (${table.auth} <> 'none' and ${table.archivedAt} is null) and (${table.sealedSecret} is null or char_length(${table.sealedSecret}) <= 4000)`,
      ),
      check(
        'automation_connections_last_error_check',
        sql`(${table.lastErrorCode} is null) = (${table.lastErrorAt} is null) and (${table.lastErrorCode} is null or ${table.lastErrorCode} ~ '^[a-z0-9_]{1,64}$')`,
      ),
      tenantPolicy('automation_connections_tenant_policy', table.workspaceId),
      backupReadPolicy('automation_connections'),
    ],
  )
  .enableRLS();

/**
 * What a connected app is told about the site's leads (migrations 0074 and
 * 0075): the events of `APP_EVENTS` (packages/contracts/src/connected-apps.ts)
 * one connection subscribed to. No row, or an empty list, is told nothing.
 */
export const appSubscriptions = appSchema
  .table(
    'app_subscriptions',
    {
      connectionId: uuid('connection_id')
        .primaryKey()
        .references(() => automationConnections.id, { onDelete: 'cascade' }),
      workspaceId: uuid('workspace_id')
        .notNull()
        .references(() => workspaces.id, { onDelete: 'cascade' }),
      events: text('events').array().notNull(),
      updatedBy: uuid('updated_by').notNull(),
      updatedAt: updatedAt(),
    },
    (table) => [
      index('app_subscriptions_workspace_idx').on(table.workspaceId),
      check(
        'app_subscriptions_events_check',
        sql`${table.events} <@ array['lead.created', 'lead.status_changed', 'lead.updated', 'lead.replied', 'lead.unsubscribed']::text[]`,
      ),
      tenantPolicy('app_subscriptions_tenant_policy', table.workspaceId),
      backupReadPolicy('app_subscriptions'),
    ],
  )
  .enableRLS();

/**
 * The keys other apps work a site's leads with (`/api/v1/apps`). Only the
 * SHA-256 of a key is kept. A key's row id is the actor of everything done
 * with it, so a row is revoked, never deleted.
 */
export const appKeys = appSchema
  .table(
    'app_keys',
    {
      id: uuid('id').defaultRandom().primaryKey(),
      workspaceId: uuid('workspace_id')
        .notNull()
        .references(() => workspaces.id, { onDelete: 'cascade' }),
      name: text('name').notNull(),
      secretHash: text('secret_hash').notNull(),
      permissions: text('permissions').array().notNull(),
      lastUsedAt: timestamp('last_used_at', { withTimezone: true, mode: 'date' }),
      createdBy: uuid('created_by').notNull(),
      createdAt: createdAt(),
      revokedAt: timestamp('revoked_at', { withTimezone: true, mode: 'date' }),
    },
    (table) => [
      // A key resolves to one site before any tenant context exists.
      unique('app_keys_secret_hash_unique').on(table.secretHash),
      index('app_keys_workspace_idx').on(table.workspaceId),
      check('app_keys_name_check', sql`char_length(${table.name}) between 1 and 80`),
      check('app_keys_secret_hash_check', sql`${table.secretHash} ~ '^[0-9a-f]{64}$'`),
      check(
        'app_keys_permissions_check',
        sql`cardinality(${table.permissions}) > 0 and ${table.permissions} <@ array['leads:read', 'leads:write', 'notes:write', 'tasks:write', 'emails:send']::text[]`,
      ),
      tenantPolicy('app_keys_tenant_policy', table.workspaceId),
      backupReadPolicy('app_keys'),
    ],
  )
  .enableRLS();

/**
 * The Ask AI models a site's owner allows (Settings → AI models, migration
 * 0040): up to 8 Gateway model ids, each with the catalogue's name as its
 * label when it was saved, and the one that serves a turn nobody chose a
 * model for. One row per site, absent until the owner saves; absent, the
 * deployment's `AI_GATEWAY_MODEL` serves every turn as before. The bounds
 * repeat `AI_MODEL_LIMITS` in packages/contracts/src/ai-models.ts; the
 * backend checks every id against the Gateway catalogue before it is written.
 */
export const aiModelSettings = appSchema
  .table(
    'ai_model_settings',
    {
      workspaceId: uuid('workspace_id')
        .primaryKey()
        .references(() => workspaces.id, { onDelete: 'cascade' }),
      /** `[{ "id": "<vendor>/<model>", "label": "<catalogue name>" }]`, in the owner's order. */
      allowedModels: jsonb('allowed_models').$type<{ id: string; label: string }[]>().notNull(),
      defaultModel: text('default_model').notNull(),
      updatedBy: uuid('updated_by').notNull(),
      updatedAt: updatedAt(),
    },
    (table) => [
      check(
        'ai_model_settings_allowed_models_check',
        sql`jsonb_typeof(${table.allowedModels}) = 'array' and jsonb_array_length(${table.allowedModels}) between 1 and 8 and octet_length(${table.allowedModels}::text) <= 4096`,
      ),
      check(
        'ai_model_settings_default_model_check',
        sql`length(${table.defaultModel}) between 1 and 120 and ${table.allowedModels} @> jsonb_build_array(jsonb_build_object('id', ${table.defaultModel}))`,
      ),
      tenantPolicy('ai_model_settings_tenant_policy', table.workspaceId),
      backupReadPolicy('ai_model_settings'),
    ],
  )
  .enableRLS();

export const schema = {
  aiAutomationProposals,
  aiTurns,
  aiConversations,
  aiMessages,
  aiAttachments,
  aiModelSettings,
  automationConnections,
  workspaces,
  memberships,
  roles,
  membershipRoles,
  permissions,
  membershipPermissions,
  contacts,
  leads,
  leadActivities,
  leadTagCatalog,
  leadImportBatches,
  leadImportRows,
  leadTasks,
  draftGrants,
  outboxJobs,
  outboxJobAlerts,
  serviceCredentials,
  rateLimitBuckets,
  auditEvents,
  centralReportSettings,
  staffSignIns,
  agentPerformanceSettings,
  agentCommissionSettings,
  agentConversions,
  agentGoals,
  staffWorkSessions,
  staffWorkReportDrafts,
  staffPhotos,
  centralAdminGrants,
  centralAdminAuditEvents,
  files,
  leadIdentities,
  fileRevisions,
  fileReviewEvents,
  emailMessages,
  deletedEmailMessages,
  emailSuppressions,
  marketingConsents,
  followUpSchedules,
  emailProviderEvents,
  properties,
  propertyLayouts,
  savedViews,
  plans,
  idempotencyKeys,
  siteCounters,
  workspaceEmailSettings,
  emailTemplates,
  emailTemplateVersions,
  automations,
  automationRuns,
  trackingChallenges,
  trackingOrderLinks,
  changeRequests,
};

import {
  CENTRAL_ACTIVITY_PAGE,
  centralActivityEntrySchema,
  type CentralActivityEntry,
  type CentralActivityKind,
} from '@gt-sales/contracts';
import { contextWorkspaceId, uuidSql, withTenantTx, type StaffAccessRow } from '@gt-sales/db';
import { sql } from 'drizzle-orm';
import { z } from 'zod';

import { decideAccess } from '../staff/authorization.js';
import { parseStaffAccess } from '../staff/store.js';

const rowsSchema = z.array(
  centralActivityEntrySchema
    .omit({ at: true, workspaceId: true })
    /** Epoch microseconds: Postgres' own precision, and still a safe integer. */
    .extend({ micros: z.number().int().positive() }),
);

const SETTINGS_ENTITIES = sql.raw(
  `('plan', 'automation', 'email_settings', 'email_template', 'property', 'property_layout',
    'service_credential', 'workspace', 'workspace_branding', 'ai_model_settings', 'job_posting',
    'outbox_job')`,
);

const kinds: Record<CentralActivityKind, ReturnType<typeof sql>> = {
  settings: sql`e.entity in ${SETTINGS_ENTITIES}`,
  people: sql`e.entity = 'membership'`,
  // Website intake and scheduled clean-up are left out: thousands of rows that
  // no person did, and that the lead itself already shows.
  records: sql`e.entity <> 'membership' and e.entity not in ${SETTINGS_ENTITIES}
    and exists (select 1 from app.memberships m
      where m.workspace_id = e.workspace_id and m.user_id = e.actor_id
        and m.membership_type = 'staff')`,
};

export interface ActivityRow {
  readonly micros: number;
  readonly entry: CentralActivityEntry;
}

/** Newest first; the id settles a tie, as in the query. */
export function compareActivity(a: ActivityRow, b: ActivityRow): number {
  if (a.micros !== b.micros) return b.micros - a.micros;
  return a.entry.id < b.entry.id ? 1 : a.entry.id > b.entry.id ? -1 : 0;
}

export const activityCursor = ({ micros, entry }: ActivityRow) => `${String(micros)}_${entry.id}`;

/**
 * One site's newest audit entries after `cursor`, one more than a page so the
 * caller knows whether more follow, or undefined when the grant is gone or
 * this person is not an owner there (the AI usage page's action). The access
 * check and the entries are one statement without bind parameters, as
 * `readSiteOverview`. Apart from whether an automation was switched on, the
 * recorded before and after values never leave Postgres, because they can hold
 * customer details.
 */
export function readSiteActivity(
  actorId: string,
  workspaceId: string,
  kind: CentralActivityKind,
  cursor: string | undefined,
): Promise<ActivityRow[] | undefined> {
  let after = sql`true`;
  if (cursor) {
    const [micros = '', id = ''] = cursor.split('_');
    if (!/^\d{1,16}$/.test(micros)) throw new Error('activity cursors start with digits');
    after = sql`(e.created_at, e.id) < (timestamptz 'epoch'
      + ${sql.raw(micros)} * interval '1 microsecond', ${uuidSql(id)})`;
  }
  return withTenantTx({ actorId, workspaceId }, async (tx) => {
    const [row] = await tx.execute<StaffAccessRow & Record<string, unknown>>(sql`
      select access.membership_id as "membershipId", access.status,
        access.role_names as "roleNames", access.permission_rows as "permissionRows",
        (select coalesce(json_agg(json_build_object(
            'id', e.id, 'micros', (extract(epoch from e.created_at) * 1000000)::bigint,
            'action', e.action, 'actorLabel', e.actor_label,
            'actorName', (select m.display_name from app.memberships m
              where m.workspace_id = e.workspace_id and m.user_id = e.actor_id
                and m.membership_type = 'staff' limit 1),
            'subject', case e.entity
              when 'plan' then (select p.name from app.plans p
                where p.workspace_id = e.workspace_id and p.id = e.entity_id)
              when 'automation' then (select coalesce(a.name, a.key) from app.automations a
                where a.workspace_id = e.workspace_id and a.id = e.entity_id)
              when 'email_template' then (select coalesce(t.name, t.key) from app.email_templates t
                where t.workspace_id = e.workspace_id and t.id = e.entity_id)
              when 'property' then (select p.label from app.properties p
                where p.workspace_id = e.workspace_id and p.id = e.entity_id)
              when 'job_posting' then (select j.title from app.job_postings j
                where j.workspace_id = e.workspace_id and j.id = e.entity_id)
              when 'membership' then (select m.display_name from app.memberships m
                where m.workspace_id = e.workspace_id and m.id = e.entity_id) end,
            'switchedOn', case when e.action = 'automation.toggled'
              then coalesce(e.after->'enabled' = 'true'::jsonb, false) end,
            'leadId', case e.entity
              when 'lead' then e.entity_id
              when 'lead_task' then (select t.lead_id from app.lead_tasks t
                where t.workspace_id = e.workspace_id and t.id = e.entity_id)
              when 'file' then (select f.record_id from app.files f
                where f.workspace_id = e.workspace_id and f.id = e.entity_id
                  and f.record_type = 'lead') end
          ) order by e.created_at desc, e.id desc), '[]'::json)
          from (select e.* from app.audit_events e
            where e.workspace_id = ${contextWorkspaceId} and ${kinds[kind]} and ${after}
            order by e.created_at desc, e.id desc
            limit ${sql.raw(String(CENTRAL_ACTIVITY_PAGE + 1))}) e) as "entries"
      from app.staff_access_snapshot(${contextWorkspaceId}, ${uuidSql(actorId)}) access
      where app.central_admin_grant_status() = 'active'
    `);
    if (!row || !decideAccess(parseStaffAccess(row), 'staff.remove').allowed) return undefined;
    return rowsSchema.parse(row['entries']).map(({ micros, ...entry }) => ({
      micros,
      entry: { ...entry, workspaceId, at: new Date(micros / 1000).toISOString() },
    }));
  });
}

import {
  CENTRAL_ACTIVITY_PAGE,
  centralActivityEntrySchema,
  type CentralActivityEntry,
  type CentralActivityKind,
  JOB_APPLICATION_STAGE_LABELS,
  jobApplicationStageSchema,
  leadStageLabel,
  STAFF_SIGNED_IN,
} from '@gt-sales/contracts';
import {
  contextWorkspaceId,
  uuidSql,
  withActorTx,
  withTenantTx,
  type StaffAccessRow,
} from '@gt-sales/db';
import { sql } from 'drizzle-orm';
import { z } from 'zod';

import { decideAccess } from '../staff/authorization.js';
import { signInsReady } from '../staff/sign-ins.js';
import { parseStaffAccess } from '../staff/store.js';

const rowsSchema = z.array(
  centralActivityEntrySchema
    .omit({ at: true, workspaceId: true })
    /** Epoch microseconds: Postgres' own precision, and still a safe integer. */
    .extend({ micros: z.number().int().positive(), leadType: z.string().nullable() }),
);

const SETTINGS_ENTITIES = sql.raw(
  `('plan', 'automation', 'email_settings', 'email_template', 'property', 'property_layout',
    'service_credential', 'workspace', 'workspace_branding', 'ai_model_settings', 'job_posting',
    'outbox_job')`,
);

const byStaff = sql`exists (select 1 from app.memberships m
      where m.workspace_id = e.workspace_id and m.user_id = e.actor_id
        and m.membership_type = 'staff')`;

/** Kinds read from a site's audit log; sign-ins belong to no site. */
export type SiteActivityKind = Exclude<CentralActivityKind, 'sign_ins'>;

const kinds: Record<SiteActivityKind, ReturnType<typeof sql>> = {
  settings: sql`e.entity in ${SETTINGS_ENTITIES}`,
  people: sql`e.entity = 'membership'`,
  // Website intake and scheduled clean-up are left out: thousands of rows that
  // no person did, and that the lead itself already shows.
  records: sql`e.entity <> 'membership' and e.entity not in ${SETTINGS_ENTITIES}
    and ${byStaff}`,
  // Looking at something is not listed, and an upload is listed once attached.
  staff: sql`e.action not in ('file.download_issued', 'file.intent_created',
      'lead.identity_revealed', 'lead.exported') and ${byStaff}`,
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

/** A validated cursor's two halves, as literals. */
function cursorSql(cursor: string | undefined) {
  if (!cursor) return undefined;
  const [micros = '', id = ''] = cursor.split('_');
  if (!/^\d{1,16}$/.test(micros)) throw new Error('activity cursors start with digits');
  return { micros: sql.raw(micros), id: uuidSql(id) };
}

function stageLabel(stage: string, action: string, leadType: string | null): string {
  if (action === 'lead.updated') return leadStageLabel(leadType ?? '', stage);
  const known = jobApplicationStageSchema.safeParse(stage);
  return known.success ? JOB_APPLICATION_STAGE_LABELS[known.data] : stage;
}

/**
 * One site's newest audit entries after `cursor`, one more than a page so the
 * caller knows whether more follow, or undefined when the grant is gone or
 * this person is not an owner there (the AI usage page's action). The access
 * check and the entries are one statement without bind parameters, as
 * `readSiteOverview`. Apart from whether an automation was switched on
 * and the stage something was moved to, the recorded before and after values
 * never leave Postgres, because they can hold customer details.
 */
export function readSiteActivity(
  actorId: string,
  workspaceId: string,
  kind: SiteActivityKind,
  cursor: string | undefined,
  person?: string,
): Promise<ActivityRow[] | undefined> {
  const from = cursorSql(cursor);
  const after = from
    ? sql`(e.created_at, e.id) < (timestamptz 'epoch'
      + ${from.micros} * interval '1 microsecond', ${from.id})`
    : sql`true`;
  const who = person ? sql`e.actor_id = ${uuidSql(person)}` : sql`true`;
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
            'stage', case when e.action in ('lead.updated', 'job_application.stage_changed')
              then e.after->>'stage' end,
            'leadType', case when e.action = 'lead.updated' then (select l.lead_type
              from app.leads l where l.workspace_id = e.workspace_id and l.id = e.entity_id) end,
            'leadId', case e.entity
              when 'lead' then e.entity_id
              when 'lead_task' then (select t.lead_id from app.lead_tasks t
                where t.workspace_id = e.workspace_id and t.id = e.entity_id)
              when 'file' then (select f.record_id from app.files f
                where f.workspace_id = e.workspace_id and f.id = e.entity_id
                  and f.record_type = 'lead') end
          ) order by e.created_at desc, e.id desc), '[]'::json)
          from (select e.* from app.audit_events e
            where e.workspace_id = ${contextWorkspaceId} and ${kinds[kind]} and ${who}
              and ${after}
            order by e.created_at desc, e.id desc
            limit ${sql.raw(String(CENTRAL_ACTIVITY_PAGE + 1))}) e) as "entries"
      from app.staff_access_snapshot(${contextWorkspaceId}, ${uuidSql(actorId)}) access
      where app.central_admin_grant_status() = 'active'
    `);
    if (!row || !decideAccess(parseStaffAccess(row), 'staff.roles.manage').allowed)
      return undefined;
    return rowsSchema.parse(row['entries']).map(({ micros, leadType, ...entry }) => ({
      micros,
      entry: {
        ...entry,
        stage: entry.stage && stageLabel(entry.stage, entry.action, leadType),
        workspaceId,
        at: new Date(micros / 1000).toISOString(),
      },
    }));
  });
}

const signInsSchema = z.array(
  z.object({
    id: z.uuid(),
    // Postgres' bigint arrives as text.
    micros: z.coerce.number().int().positive(),
    actorName: z.string().nullable(),
  }),
);

/**
 * The newest sign-ins, after `cursor`, of the people on the sites this person
 * owns, one more than a page; none before migration 0067 is applied.
 */
export function readStaffSignIns(
  actorId: string,
  cursor: string | undefined,
  person: string | undefined,
): Promise<ActivityRow[]> {
  const from = cursorSql(cursor);
  return withActorTx(actorId, async (tx) => {
    if (!(await signInsReady(tx))) return [];
    const rows = await tx.execute(sql`
      select id, micros, actor_name as "actorName"
      from app.central_staff_sign_ins(${person ? uuidSql(person) : sql`null`},
        ${from ? from.micros : sql`null`}, ${from ? from.id : sql`null`},
        ${sql.raw(String(CENTRAL_ACTIVITY_PAGE + 1))})
    `);
    return signInsSchema.parse([...rows]).map(({ id, micros, actorName }) => ({
      micros,
      entry: {
        id,
        workspaceId: null,
        at: new Date(micros / 1000).toISOString(),
        action: STAFF_SIGNED_IN,
        actorName,
        actorLabel: 'staff',
        subject: null,
        switchedOn: null,
        stage: null,
        leadId: null,
      },
    }));
  });
}

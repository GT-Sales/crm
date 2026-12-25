import { sql, type SQL } from 'drizzle-orm';
import type { TenantTransaction } from '@gt-sales/db';
import {
  leadStageLabel,
  leadTypeLabel,
  type AppLead,
  type PropertyCatalog,
  type SiteProperty,
} from '@gt-sales/contracts';

import { automationLeadOf } from '../automations/run.js';
import { NOT_ANSWERS } from '../automations/send-data.js';
import { leadPropertyText } from '../email/fill-in-values.js';

/** A lead as another app reads it, in an event and from `/api/v1/apps` alike. */

/** What an app may read of a lead: staff's own details too, a sensitive or hidden one never. */
export function appReadable(property: SiteProperty): boolean {
  return !property.hidden && !property.sensitive && !NOT_ANSWERS.has(property.key);
}

export interface AppLeadRow {
  [key: string]: unknown;
  id: string;
  leadType: string;
  status: string;
  stage: string;
  fullName: string | null;
  email: string | null;
  phone: string | null;
  externalRef: string | null;
  payload: unknown;
  customValues: unknown;
  orderDetails: unknown;
  receivedAt: string;
  /** The exact `created_at`, for the list's cursor. */
  cursorAt: string;
  lastReplyAt: string | null;
}

const isoOf = (column: string) =>
  sql.raw(`to_char(${column} at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`);

/** Leads an app may see, oldest first: none archived, none restricted. */
export async function selectAppLeads(
  tx: TenantTransaction,
  workspaceId: string,
  where: SQL,
  limit: number,
): Promise<AppLeadRow[]> {
  return tx.execute<AppLeadRow>(sql`
    select l.id, l.lead_type as "leadType", l.status, l.stage, l.full_name as "fullName",
      l.email, l.phone, l.external_ref as "externalRef", l.payload,
      l.custom_values as "customValues", l.order_details as "orderDetails",
      ${isoOf('l.created_at')} as "receivedAt",
      l.created_at::text as "cursorAt",
      (select ${isoOf('max(a.created_at)')} from app.lead_activities a
        where a.workspace_id = l.workspace_id and a.lead_id = l.id
          and a.kind = 'system' and a.data ->> 'event' = 'customer_replied') as "lastReplyAt"
    from app.leads l
    where l.workspace_id = ${workspaceId}::uuid
      and l.deleted_at is null
      and l.customer_data_restricted_at is null
      and ${where}
    order by l.created_at, l.id
    limit ${limit}
  `);
}

export function toAppLead(row: AppLeadRow, catalog: PropertyCatalog, link: string): AppLead {
  const lead = automationLeadOf(row);
  const details = catalog.forType(row.leadType).flatMap((property): [string, string][] => {
    if (!appReadable(property)) return [];
    const value = leadPropertyText(lead, catalog, property.key, 'staff');
    return value === undefined ? [] : [[property.key, value]];
  });
  return {
    id: row.id,
    type: leadTypeLabel(row.leadType),
    typeKey: row.leadType,
    status: leadStageLabel(row.leadType, row.stage),
    statusKey: row.stage,
    reference: row.externalRef,
    link,
    name: row.fullName,
    email: row.email,
    phone: row.phone,
    receivedAt: row.receivedAt,
    submitted: row.status !== 'incomplete',
    lastReplyAt: row.lastReplyAt,
    details: Object.fromEntries(details),
  };
}

/** The lead's page in the CRM. */
export const leadLink = (adminOrigin: string, siteSlug: string, leadId: string): string =>
  `${adminOrigin}/w/${siteSlug}/leads/${leadId}`;

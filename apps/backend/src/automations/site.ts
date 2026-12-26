import { and, eq, sql } from 'drizzle-orm';
import {
  automations,
  emailTemplates,
  memberships,
  uuidSql,
  type TenantTransaction,
} from '@gt-sales/db';
import {
  automationKeySchema,
  type AutomationKey,
  buildPropertyCatalog,
  CUSTOMER_EMAIL_TEMPLATES,
  isSiteTemplateKey,
  type FlowSite,
  type FlowSiteTemplate,
  type PropertyCatalog,
} from '@gt-sales/contracts';

import { templatePropertyKeys } from '../email/markup.js';
import { loadPropertyRows } from '../properties/catalog.js';
import { loadPlanOptions } from '../plans/options.js';
import { connectionChoices } from './connection-store.js';

/** The site's campaigns (flows whose live version or draft has campaign rules), by name. */
export async function campaignChoices(
  tx: TenantTransaction,
  workspaceId: string,
): Promise<{ key: AutomationKey; name: string }[]> {
  const rows = await tx.execute<{ key: string; name: string }>(sql`
    select a.key, a.name from ${automations} a
    where a.workspace_id = ${uuidSql(workspaceId)} and a.archived_at is null and exists (
      select 1 from app.automation_versions v
      where v.workspace_id = a.workspace_id and v.automation_id = a.id
        and v.status in ('active', 'draft') and v.definition ? 'campaign'
    )
    order by a.name, a.key
  `);
  return rows.map((row) => ({ key: automationKeySchema.parse(row.key), name: row.name }));
}

/**
 * What a site has now, for `checkFlowAgainstSite` (spec §3): every template
 * it can send (the nine built-ins, never archived and with no `{prop:…}`, and
 * its own `tpl_` ones with whether they are archived and the properties they
 * show), the actor ids of its active staff, the apps it may send leads to, every plan (inactive ones
 * included) with its type, and its property catalogue. Read in the caller's
 * tenant transaction; writes nothing.
 */
export async function loadFlowSite(
  tx: TenantTransaction,
  workspaceId: string,
  catalog?: PropertyCatalog,
): Promise<FlowSite> {
  const templates = new Map<string, FlowSiteTemplate>(
    CUSTOMER_EMAIL_TEMPLATES.map((key) => [key, { archived: false, propertyKeys: [] }]),
  );
  // No bind parameters, so the five go out together in about one round trip (`uuidSql`).
  const site = uuidSql(workspaceId);
  const [siteMade, members, plans, propertyRows, connections, campaigns] = await Promise.all([
    tx
      .select({
        key: emailTemplates.key,
        subject: emailTemplates.subject,
        body: emailTemplates.body,
        archivedAt: emailTemplates.archivedAt,
      })
      .from(emailTemplates)
      .where(and(eq(emailTemplates.workspaceId, site), sql`${emailTemplates.key} like 'tpl\\_%'`)),
    tx
      .select({ userId: memberships.userId })
      .from(memberships)
      .where(
        and(
          eq(memberships.workspaceId, site),
          sql`${memberships.membershipType} = 'staff'`,
          sql`${memberships.status} = 'active'`,
        ),
      ),
    loadPlanOptions(tx),
    catalog ? undefined : loadPropertyRows(tx, 'lead'),
    connectionChoices(tx, workspaceId),
    campaignChoices(tx, workspaceId),
  ]);
  for (const row of siteMade) {
    if (!isSiteTemplateKey(row.key)) continue;
    templates.set(row.key, {
      archived: row.archivedAt !== null,
      propertyKeys: templatePropertyKeys(row.subject, row.body),
    });
  }

  const memberIds = new Set(members.flatMap((row) => (row.userId === null ? [] : [row.userId])));

  return {
    templates,
    memberIds,
    connectionIds: new Set(connections.map((connection) => connection.id)),
    campaignKeys: new Set(campaigns.map((campaign) => campaign.key)),
    plans: new Map(plans.map((plan) => [plan.id, { leadType: plan.leadType }])),
    catalog: catalog ?? buildPropertyCatalog(propertyRows ?? [], 'lead', { plans }),
  };
}

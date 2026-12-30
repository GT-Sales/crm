import { sql } from 'drizzle-orm';
import { outboxJobs, type TenantTransaction } from '@gt-sales/db';
import {
  STAFF_NOTIFICATION_JOB_TYPE,
  automationKeySchema,
  staffNotificationJobPayloadSchema,
  type RunFailure,
} from '@gt-sales/contracts';

import { sanitizeLogIdentifier } from '../http/logger.js';
import { todayInToronto } from '../leads/stage-move.js';
import { siteIdentity } from './staff-notification.js';

/**
 * Tells a site's owners (who run its automations) that a flow failed for a lead: one
 * `staff_notification_email` job each, at most once a day for each flow, so a
 * fault that hits every lead is one mail and not hundreds. The job names the
 * flow, the lead's link and the reason, never a customer detail. Its handler
 * reads the member's sign-in address when it sends.
 *
 * Best effort, in a savepoint of its own: a mail that cannot be queued must
 * not undo the record of the failure it is about.
 */
export async function mailRunFailure(
  tx: TenantTransaction,
  workspaceId: string,
  runId: string,
  reason: RunFailure,
  now: Date,
): Promise<void> {
  try {
    await tx.transaction(async (savepoint) => {
      const [run] = await savepoint.execute<{ key: string; name: string; leadId: string }>(sql`
        select a.key, a.name, r.lead_id as "leadId"
        from app.automation_runs r
        join app.automations a on a.workspace_id = r.workspace_id and a.id = r.automation_id
        where r.workspace_id = ${workspaceId} and r.id = ${runId}
      `);
      if (!run) return;
      const recipients = await savepoint.execute<{ actorId: string }>(sql`
        select m.user_id as "actorId" from app.memberships m
        where m.workspace_id = ${workspaceId} and m.membership_type = 'staff'
          and m.status = 'active' and m.user_id is not null and m.notification_email is not null
          and exists (
            select 1 from app.membership_roles mr
            join app.roles o on o.workspace_id = mr.workspace_id and o.id = mr.role_id
            where mr.workspace_id = m.workspace_id and mr.membership_id = m.id
              and o.name::text = 'owner'
          )
        order by m.user_id
      `);
      if (recipients.length === 0) return;
      const site = await siteIdentity(savepoint);
      const flowKey = automationKeySchema.parse(run.key);
      const day = todayInToronto(now);
      await savepoint
        .insert(outboxJobs)
        .values(
          recipients.map(({ actorId }) => ({
            workspaceId,
            jobType: STAFF_NOTIFICATION_JOB_TYPE,
            dedupeKey: `run_failed:${flowKey}:${day}:${actorId}`,
            payload: staffNotificationJobPayloadSchema.parse({
              actorId,
              flowKey,
              flowName: run.name.slice(0, 80),
              siteName: site.name.slice(0, 100),
              leadId: run.leadId,
              leadPath: `/w/${site.slug}/leads/${run.leadId}`,
              note: '',
              failure: reason,
            }),
          })),
        )
        .onConflictDoNothing({
          target: [outboxJobs.workspaceId, outboxJobs.jobType, outboxJobs.dedupeKey],
        });
    });
  } catch (error) {
    console.warn(
      JSON.stringify({
        event: 'automation_failure_mail_not_queued',
        workspaceId: sanitizeLogIdentifier(workspaceId) ?? 'unknown',
        runId: sanitizeLogIdentifier(runId) ?? 'unknown',
        error: error instanceof Error ? error.name : 'unknown',
      }),
    );
  }
}

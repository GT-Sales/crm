import type { StaffWorkspace } from '@gt-sales/contracts';
import { z } from 'zod';

import {
  createAuthorize,
  type StaffAccessStore,
  type StaffAction,
} from '../staff/authorization.js';

type CentralAction = 'central.session' | 'central.sites' | 'settings.read' | 'settings.save';

type GrantDenial = 'grant_missing' | 'grant_revoked';
export type CentralGrantStatus = 'active' | GrantDenial;
export type CentralOutcome = 'allowed' | GrantDenial | 'site_denied' | 'unavailable';

interface CentralDecisionEvent {
  actorId: string;
  requestId: string;
  action: CentralAction | StaffAction;
  outcome: CentralOutcome;
  workspaceId: string | null;
}

export interface CentralAdminStore {
  confirmReport(
    actorId: string,
    requestId: string,
    ids: string[],
    exportCsv: boolean,
  ): Promise<boolean>;
  listSites(actorId: string): Promise<StaffWorkspace[]>;
  loadGrant(actorId: string): Promise<CentralGrantStatus>;
  recordDecision(event: CentralDecisionEvent): Promise<CentralOutcome>;
}

export type CentralTarget =
  { action: CentralAction } | { workspaceId: string; action: StaffAction };

const workspaceIdSchema = z.uuid();

/**
 * Invoke with the verified staff actor and a server-generated request ID.
 * Every central site operation supplies one validated site and an existing
 * staff action. Denials never disclose or audit the requested site ID.
 */
export function createCentralAuthorize(grants: CentralAdminStore, accessStore: StaffAccessStore) {
  const authorizeSite = createAuthorize({ accessStore });

  return async function authorize(actorId: string, requestId: string, target: CentralTarget) {
    let outcome: CentralOutcome;
    let allowedSite: string | null = null;
    try {
      const grant = await grants.loadGrant(actorId);
      if (grant !== 'active') {
        outcome = grant;
      } else if (
        target.action === 'central.session' ||
        target.action === 'central.sites' ||
        target.action === 'settings.read' ||
        target.action === 'settings.save'
      ) {
        outcome = 'workspaceId' in target ? 'site_denied' : 'allowed';
      } else if (
        'workspaceId' in target &&
        workspaceIdSchema.safeParse(target.workspaceId).success
      ) {
        const { workspaceId, action } = target;
        const site = await authorizeSite({ actorId, workspaceId, action });
        outcome = site.allowed ? 'allowed' : 'site_denied';
        if (site.allowed) allowedSite = workspaceId;
      } else {
        outcome = 'site_denied';
      }
    } catch (error) {
      // Keep the failure visible if only the lookup failed. A database
      // outage can also block the audit writer, so the route logs the error.
      await grants.recordDecision({
        actorId,
        requestId,
        action: target.action,
        outcome: 'unavailable',
        workspaceId: null,
      });
      throw error;
    }

    // Return the recorded outcome: the database may turn an allow into a
    // denial if a revocation committed during the site permission check.
    const recorded = await grants.recordDecision({
      actorId,
      requestId,
      action: target.action,
      outcome,
      workspaceId: allowedSite,
    });
    return outcome === 'allowed' && recorded === 'allowed';
  };
}

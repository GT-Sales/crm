import type { StaffWorkspace } from '@gt-sales/contracts';
import { z } from 'zod';

import {
  createAuthorize,
  type StaffAccessStore,
  type StaffAction,
} from '../staff/authorization.js';

const centralActions = [
  'central.session',
  'central.sites',
  'central.overview',
  'central.people',
  'central.activity',
  'settings.read',
  'settings.save',
] as const;
type CentralAction = (typeof centralActions)[number];

function isCentralAction(action: CentralAction | StaffAction): action is CentralAction {
  return centralActions.some((entry) => entry === action);
}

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

  /** Why a refused target was refused: a missing or revoked grant comes before the site. */
  async function denied(actorId: string): Promise<CentralOutcome> {
    const grant = await grants.loadGrant(actorId);
    return grant === 'active' ? 'site_denied' : grant;
  }

  return async function authorize(actorId: string, requestId: string, target: CentralTarget) {
    let outcome: CentralOutcome;
    let allowedSite: string | null = null;
    try {
      // `recordDecision` locks and checks the live grant before it records an
      // allow, so an allowed request needs no separate grant lookup first: the
      // database is a long way off, and that lookup cost five round trips.
      if (isCentralAction(target.action)) {
        outcome = 'workspaceId' in target ? await denied(actorId) : 'allowed';
      } else if (
        'workspaceId' in target &&
        workspaceIdSchema.safeParse(target.workspaceId).success
      ) {
        const { workspaceId, action } = target;
        const site = await authorizeSite({ actorId, workspaceId, action });
        outcome = site.allowed ? 'allowed' : await denied(actorId);
        if (site.allowed) allowedSite = workspaceId;
      } else {
        outcome = await denied(actorId);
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
    // denial if the grant is missing or was revoked meanwhile.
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

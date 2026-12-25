/**
 * The tenant a store call runs for: the site (`workspaceId`) and the verified
 * actor behind it. A write also carries the request id its audit event is
 * recorded under.
 */
export interface Scope {
  workspaceId: string;
  actorId: string;
}

export interface WriteScope extends Scope {
  requestId: string;
  /**
   * Set when a connected app's key makes the write (`apps/`): `actorId` is then
   * the key's row id, and the timeline and the audit trail name the app.
   */
  app?: { name: string };
}

/** Who a write's audit event says made it. */
export const auditActorLabel = (scope: Pick<WriteScope, 'app'>): string =>
  scope.app ? 'connected app' : 'staff actor';

/** What a timeline entry says of the app that wrote it; nothing for staff. */
export const entryApp = (scope: Pick<WriteScope, 'app'>): { appName?: string } =>
  scope.app ? { appName: scope.app.name } : {};

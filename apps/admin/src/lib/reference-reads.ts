import type {
  ListAssignableMembersResponse,
  ListPlansResponse,
  PropertyModelResponse,
} from '@gt-sales/contracts';

/**
 * Share only concurrent reads. The server rechecks access on every later
 * navigation. Neither results nor failures survive settlement.
 */
export class ReferenceReads<T> {
  private readonly pending = new Map<string, Promise<T>>();

  read(token: string, site: string, options: unknown, load: () => Promise<T>): Promise<T> {
    const key = JSON.stringify([token, site, options]);
    const existing = this.pending.get(key);
    if (existing) return existing;
    // Limit bookkeeping even if a transport stalls. Overflow reads still work.
    if (this.pending.size >= 32) return load();
    const request = load().finally(() => {
      if (this.pending.get(key) === request) this.pending.delete(key);
    });
    this.pending.set(key, request);
    return request;
  }

  clear() {
    this.pending.clear();
  }
}

export const membersInFlight = new ReferenceReads<ListAssignableMembersResponse>();
export const plansInFlight = new ReferenceReads<ListPlansResponse>();
export const propertiesInFlight = new ReferenceReads<PropertyModelResponse>();

export function clearReferenceReads() {
  membersInFlight.clear();
  plansInFlight.clear();
  propertiesInFlight.clear();
}

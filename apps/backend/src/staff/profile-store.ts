import type { StaffProfile } from '@gt-sales/contracts';
import { withActorTx, type DatabaseClient, type TenantTransaction } from '@gt-sales/db';
import { sql } from 'drizzle-orm';

export interface StaffProfileStore {
  /**
   * The caller's name and whether they have a photo; undefined while the
   * database keeps no photos. A site joined later takes the name they chose.
   */
  profile(actorId: string): Promise<StaffProfile | undefined>;
  /** Everyone's photo on the caller's sites, their own included. */
  photos(actorId: string): Promise<{ actorId: string; photo: string }[]>;
  /** False when nothing was kept: no active membership, or no photo storage yet. */
  setPhoto(input: { actorId: string; photo: string; requestId: string }): Promise<boolean>;
}

/**
 * Whether the database keeps staff photos (migrations 0068 and 0069), asked as
 * `staff/sign-ins.ts` does: the backend may deploy before they are applied.
 */
const RECHECK_MS = 5 * 60_000;
let state: { ready: boolean; at: number } | undefined;

async function photosReady(tx: Pick<TenantTransaction, 'execute'>): Promise<boolean> {
  const now = Date.now();
  if (state && (state.ready || now - state.at < RECHECK_MS)) return state.ready;
  const [row] = await tx.execute<{ ready: boolean }>(sql`
    select to_regprocedure('app.staff_profile()') is not null
      and to_regprocedure('app.list_staff_photos()') is not null
      and to_regprocedure('app.set_staff_photo(text,uuid)') is not null as ready
  `);
  state = { ready: row?.ready === true, at: now };
  return state.ready;
}

export class DatabaseStaffProfileStore implements StaffProfileStore {
  constructor(private readonly withActor: DatabaseClient['withActorTx'] = withActorTx) {}

  profile(actorId: string): Promise<StaffProfile | undefined> {
    return this.withActor(actorId, async (tx) => {
      if (!(await photosReady(tx))) return undefined;
      const [row] = await tx.execute<{ displayName: string | null; hasPhoto: boolean }>(sql`
        select display_name as "displayName", has_photo as "hasPhoto" from app.staff_profile()
      `);
      return row && { displayName: row.displayName, hasPhoto: row.hasPhoto };
    });
  }

  photos(actorId: string): Promise<{ actorId: string; photo: string }[]> {
    return this.withActor(actorId, async (tx) => {
      if (!(await photosReady(tx))) return [];
      const rows = await tx.execute<{ actorId: string; photo: string }>(sql`
        select actor_id as "actorId", photo_data as "photo" from app.list_staff_photos()
      `);
      return rows.map((row) => ({ actorId: row.actorId, photo: row.photo }));
    });
  }

  setPhoto(input: { actorId: string; photo: string; requestId: string }): Promise<boolean> {
    return this.withActor(input.actorId, async (tx) => {
      if (!(await photosReady(tx))) return false;
      const [row] = await tx.execute<{ saved: boolean }>(sql`
        select app.set_staff_photo(${input.photo}, ${input.requestId}::uuid) as saved
      `);
      return row?.saved === true;
    });
  }
}

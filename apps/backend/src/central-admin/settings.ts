import { sql } from 'drizzle-orm';
import { withActorTx } from '@gt-sales/db';
import { centralSettingsResponseSchema, type CentralSettingsRequest } from '@gt-sales/contracts';

export function reportDefaults(actorId: string, requestId: string, input: CentralSettingsRequest) {
  return withActorTx(actorId, async (tx) => {
    const [schema] = await tx.execute(
      sql`select to_regprocedure('app.central_report_defaults(uuid,integer,integer,text)') is not null as ready`,
    );
    if (!schema?.['ready']) throw new Error('Shared report settings unavailable');
    const change = input.operation === 'save' ? input : null;
    const [row] = await tx.execute(sql`select * from app.central_report_defaults(
    ${requestId}::uuid,${change?.revision ?? null}::integer,${change?.days ?? null}::integer,${change?.status ?? null}::text)`);
    if (!row) return 'denied' as const;
    if (row['revision'] === -1) return 'conflict' as const;
    return centralSettingsResponseSchema.parse({ ...row, requestId });
  });
}

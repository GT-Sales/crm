import { sql, type SQL } from 'drizzle-orm';
import { LEAD_IMPORT_SOURCE, type Attribution } from '@gt-sales/contracts';

/**
 * A short, human-readable source label for the admin list's source column
 * (e.g. `utm:google/cpc`, `referrer:facebook.com`, `partner:MAPLE10`, `direct`).
 * Shared by the leads list and the orders list so both derive the same label
 * from the same sanitized attribution snapshot.
 */
export function deriveSource(attribution: Attribution): string {
  if (attribution.importBatchId) return LEAD_IMPORT_SOURCE;
  if (attribution.partnerCode) {
    return attribution.partnerCodeMatched
      ? `partner:${attribution.partnerCode}`
      : `partner:${attribution.partnerCode} (unmatched)`;
  }
  if (attribution.utmSource) {
    return attribution.utmMedium
      ? `utm:${attribution.utmSource}/${attribution.utmMedium}`
      : `utm:${attribution.utmSource}`;
  }
  if (attribution.referrerHost) return `referrer:${attribution.referrerHost}`;
  return 'direct';
}

/** The `deriveSource` label of a jsonb attribution expression, in SQL. */
export function sourceLabelSql(attribution: SQL): SQL {
  return sql`(case
    when ${attribution} ? 'importBatchId' then 'Excel import'
    when nullif(${attribution} ->> 'partnerCode', '') is not null then
      'partner:' || (${attribution} ->> 'partnerCode')
        || case when ${attribution} -> 'partnerCodeMatched' = 'true'::jsonb then '' else ' (unmatched)' end
    when nullif(${attribution} ->> 'utmSource', '') is not null then
      'utm:' || (${attribution} ->> 'utmSource')
        || coalesce('/' || nullif(${attribution} ->> 'utmMedium', ''), '')
    when nullif(${attribution} ->> 'referrerHost', '') is not null then
      'referrer:' || (${attribution} ->> 'referrerHost')
    else 'direct'
  end)`;
}

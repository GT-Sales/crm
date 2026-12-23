import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { contextWorkspaceId, properties, type TenantTransaction } from '@gt-sales/db';
import {
  buildPropertyCatalog,
  propertyRowSchema,
  type BuildCatalogOptions,
  type PropertyCatalog,
  type PropertyObject,
  type PropertyRow,
} from '@gt-sales/contracts';

import { loadPlanOptions } from '../plans/options.js';

/** A row of app.properties as Drizzle reads it. */
export type PropertyRecord = typeof properties.$inferSelect;

/** The API form of a stored row; parsing narrows its text columns to their enums. */
export function toPropertyRow(record: PropertyRecord): PropertyRow {
  return propertyRowSchema.parse({
    object: record.object,
    key: record.key,
    origin: record.origin,
    label: record.label,
    kind: record.kind,
    options: record.options,
    staffOnly: record.staffOnly,
    sensitive: record.sensitive,
    hidden: record.hidden,
    websiteVisible: record.websiteVisible,
    leadTypes: record.leadTypes,
    position: record.position,
    version: record.version,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  });
}

/**
 * The site's live property rows of one object (tombstones left out), built-in
 * overrides first, then custom rows by position and key. The site is the
 * transaction's tenant context.
 */
export async function loadPropertyRows(
  tx: TenantTransaction,
  object: PropertyObject,
): Promise<PropertyRow[]> {
  const records = await tx
    .select()
    .from(properties)
    .where(
      and(
        eq(properties.workspaceId, contextWorkspaceId),
        // A literal, not a bind parameter: one round trip instead of two.
        object === 'lead' ? sql`${properties.object} = 'lead'` : eq(properties.object, object),
        isNull(properties.deletedAt),
      ),
    )
    .orderBy(asc(properties.origin), asc(properties.position), asc(properties.key));
  return records.map(toPropertyRow);
}

/**
 * The catalogue options of one object: for leads, the site's plans (the
 * order's `plan` property offers them); plans need none.
 */
export async function loadCatalogOptions(
  tx: TenantTransaction,
  object: PropertyObject,
): Promise<BuildCatalogOptions> {
  return object === 'lead' ? { plans: await loadPlanOptions(tx) } : {};
}

/**
 * The site's catalogue of one object: the code catalogue merged with its rows
 * and, for leads, the site's plans (unless `options` are given).
 */
export async function loadPropertyCatalog(
  tx: TenantTransaction,
  object: PropertyObject = 'lead',
  options?: BuildCatalogOptions,
): Promise<PropertyCatalog> {
  const rows = await loadPropertyRows(tx, object);
  return buildPropertyCatalog(rows, object, options ?? (await loadCatalogOptions(tx, object)));
}

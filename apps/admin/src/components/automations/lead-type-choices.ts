import {
  leadTypeCatalog,
  type FlowCatalogResponse,
  type FlowDraftTrigger,
  type FlowTrigger,
} from '@gt-sales/contracts';

type CatalogLeadType = FlowCatalogResponse['leadTypes'][number];

/** The lead types the pickers offer: the site's, else (its catalogue not loaded) every known one. */
export function catalogLeadTypes(
  catalog: FlowCatalogResponse | undefined,
): readonly CatalogLeadType[] {
  return (
    catalog?.leadTypes ??
    Object.entries(leadTypeCatalog).map(([key, entry]) => ({
      key,
      label: entry.label,
      stages: entry.stages.map((stage) => ({ key: stage.key, label: stage.label })),
    }))
  );
}

/**
 * The types this website really gets. Undefined when that is not known (an
 * older backend) or it never got a lead yet: then no type is less relevant.
 */
export function usedLeadTypes(
  catalog: Pick<FlowCatalogResponse, 'leadTypes'> | undefined,
): readonly string[] | undefined {
  const used = (catalog?.leadTypes ?? []).filter((type) => type.used).map((type) => type.key);
  return used.length > 0 ? used : undefined;
}

/** The statuses of these lead types (every type's for []), each once. */
export function stagesOf(catalog: FlowCatalogResponse | undefined, leadTypes: readonly string[]) {
  const types = catalogLeadTypes(catalog).filter(
    (type) => leadTypes.length === 0 || leadTypes.includes(type.key),
  );
  return [
    ...new Map(types.flatMap((type) => type.stages.map((stage) => [stage.key, stage]))).values(),
  ];
}

/** The lead types a trigger names; [] for any. */
export function triggerLeadTypes(trigger: FlowTrigger | FlowDraftTrigger | null): string[] {
  if (!trigger) return [];
  if (trigger.kind === 'stage_entered' || trigger.kind === 'time_in_stage') {
    return trigger.leadType === null ? [] : [trigger.leadType];
  }
  return [...trigger.leadTypes];
}

import {
  codePropertyCatalog,
  formatPropertyValue,
  leadFields,
  type FilterableLeadProperty,
  type LeadFieldDefinition,
  type LeadFieldKind,
  type LeadPropertyFilter,
  type LeadPropertyOperator,
  type LeadTypeCount,
  type PropertyCatalog,
  type SiteProperty,
} from '@gt-sales/contracts';

import { readableSource } from '../../lib/source-label';

/**
 * How a lead's form reads on the lead page: the type's fields from the
 * contracts' definitions (`leadFields`), in the order staff check them, with
 * labels and formatting. A key the definitions do not know (a type not yet
 * described, or a field a website added later) still shows, after the known
 * ones, under a label made from its name. Staff-only fields (a SIM number)
 * read separately, in their own card.
 */

export interface FormField {
  label: string;
  value: string;
  /** For the type's countdown field (a SIM order's arrival): the day it counts down to. */
  countdownDay?: string;
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

function dateLabel(value: unknown): string | undefined {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return text(value);
  return new Date(`${value}T12:00:00Z`).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

function dateTimeLabel(value: unknown): string | undefined {
  if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) return text(value);
  return new Date(value).toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

/** One field's value as staff read it, or undefined when it is empty. */
export function fieldValue(
  definition: LeadFieldDefinition,
  payload: Readonly<Record<string, unknown>>,
): string | undefined {
  const value = payload[definition.key];
  switch (definition.kind) {
    case 'text':
    case 'longText':
      return text(value);
    case 'date':
      return dateLabel(value);
    case 'dateTime':
      return dateTimeLabel(value);
    case 'count':
      return typeof value === 'number' ? String(value) : undefined;
    case 'yesNo':
      return typeof value === 'boolean' ? (value ? 'Yes' : 'No') : undefined;
    case 'choice': {
      const option = definition.options?.find((entry) => entry.value === value);
      if (option) return option.label;
      // A value no longer offered (a retired plan) reads as it was stored.
      return (definition.labelKey ? text(payload[definition.labelKey]) : undefined) ?? text(value);
    }
  }
}

function labelFromKey(key: string): string {
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim()
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function anyValue(value: unknown): string | undefined {
  if (value === null || value === undefined || value === '') return undefined;
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  return JSON.stringify(value);
}

/** The customer's form: known fields first in order, then unknown keys; empty ones left out. */
export function formFields(leadType: string, payload: Record<string, unknown>): FormField[] {
  const definitions = leadFields(leadType);
  const known = new Set<string>();
  for (const definition of definitions) {
    known.add(definition.key);
    if (definition.labelKey) known.add(definition.labelKey);
  }
  const fields: FormField[] = [];
  for (const definition of definitions) {
    if (definition.staffOnly) continue;
    const value = fieldValue(definition, payload);
    if (value === undefined) continue;
    const raw = payload[definition.key];
    fields.push(
      definition.countdown && typeof raw === 'string'
        ? { label: definition.label, value, countdownDay: raw }
        : { label: definition.label, value },
    );
  }
  for (const [key, raw] of Object.entries(payload)) {
    if (known.has(key)) continue;
    const value = anyValue(raw);
    if (value !== undefined) fields.push({ label: labelFromKey(key), value });
  }
  return fields;
}

/**
 * How an edit names a field on the timeline ("plan, arrival in canada"): the
 * type's own label, else the site catalogue's (a custom property, or one the
 * type does not use), else the key as it is.
 */
export function fieldLabel(
  leadType: string,
  key: string,
  catalog: PropertyCatalog = codePropertyCatalog,
): string {
  const definition =
    catalog.forType(leadType).find((entry) => entry.key === key) ?? catalog.get(key);
  return definition ? inSentence(definition.label) : key;
}

/**
 * A label inside a sentence: its first letter lower case, the rest as written
 * ("arrival in Canada"); a label that opens with an acronym keeps it ("SIM number").
 */
export function inSentence(label: string): string {
  const [first = ''] = label.split(' ');
  if (first.length > 1 && first === first.toUpperCase() && /[A-Z]/.test(first)) return label;
  return label.charAt(0).toLowerCase() + label.slice(1);
}

/**
 * Form answers the site's catalogue does not describe (a field a website
 * added later), each under a label made from its key. Keys the catalogue
 * knows are left to the record's sections, which leave out what the site hid
 * and mask what is sensitive.
 */
export function extraFormFields(
  leadType: string,
  payload: Readonly<Record<string, unknown>>,
  catalog: PropertyCatalog,
): Array<FormField & { key: string }> {
  const known = new Set<string>();
  for (const property of catalog.forType(leadType)) {
    known.add(property.key);
    if (property.labelKey) known.add(property.labelKey);
  }
  const fields: Array<FormField & { key: string }> = [];
  for (const [key, raw] of Object.entries(payload)) {
    if (known.has(key) || catalog.get(key)) continue;
    const value = anyValue(raw);
    if (value !== undefined) fields.push({ key, label: labelFromKey(key), value });
  }
  return fields;
}

/** A property as a list column or a filter names it: the type's use first, then the site-wide one. */
function propertyFieldDefinition(
  leadType: string | undefined,
  key: string,
  catalog: PropertyCatalog,
): LeadFieldDefinition | undefined {
  if (leadType) {
    const byType = catalog.forType(leadType).find((entry) => entry.key === key);
    if (byType) return byType;
  }
  return catalog.filterable(leadType).find((entry) => entry.key === key) ?? catalog.get(key);
}

/** Fields as a menu lists them: A to Z by the label staff read. */
export function sortedByLabel<T extends { readonly label: string }>(fields: readonly T[]): T[] {
  return [...fields].sort((a, b) =>
    a.label.localeCompare(b.label, 'en', { sensitivity: 'base', numeric: true }),
  );
}

/**
 * The properties a filter, sort or column menu offers, A to Z: only those the
 * site's leads hold data for, since sites share the lead types and a type also
 * names fields another site's form asks. `types` is the leads summary's
 * answer; every property is offered until it is here, or when the backend
 * does not say which are in use.
 */
export function offeredProperties(
  catalog: PropertyCatalog,
  leadType: string | undefined,
  types: readonly LeadTypeCount[] | undefined,
): FilterableLeadProperty[] {
  const all = sortedByLabel(catalog.filterable(leadType));
  if (!types?.every((entry) => entry.usedProperties !== undefined)) return all;
  const used = new Set<string>();
  for (const entry of types) {
    if (leadType && entry.leadType !== leadType) continue;
    // A stored key the type does not list (a SIM order's plan label) is not a field of its own.
    const listed = new Set(catalog.filterable(entry.leadType).map((property) => property.key));
    for (const key of entry.usedProperties ?? []) if (listed.has(key)) used.add(key);
  }
  return all.filter((property) => used.has(property.key));
}

/**
 * The sources a filter offers, as staff read them, each with every stored
 * label that reads so: `facebook.com` and `m.facebook.com` are one Facebook.
 */
export function offeredSources(
  leadType: string | undefined,
  types: readonly LeadTypeCount[] | undefined,
): ReadonlyMap<string, readonly string[]> {
  const labels = new Set(
    (types ?? [])
      .filter((entry) => !leadType || entry.leadType === leadType)
      .flatMap((entry) => entry.sources ?? []),
  );
  const byName = new Map<string, string[]>();
  for (const label of labels) {
    const name = readableSource(label);
    byName.set(name, [...(byName.get(name) ?? []), label]);
  }
  return byName;
}

/** The start of a calendar day in this browser's zone, with its offset (`leadReceivedDaySchema`). */
export function localDayStart(day: string): string | undefined {
  const start = new Date(`${day}T00:00:00`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(start.getTime())) return undefined;
  const ahead = -start.getTimezoneOffset();
  const minutes = Math.abs(ahead);
  const part = (value: number) => String(value).padStart(2, '0');
  return `${day}T00:00:00${ahead < 0 ? '-' : '+'}${part(Math.floor(minutes / 60))}:${part(minutes % 60)}`;
}

/** Column header label for an optional property column on the leads table. */
export function propertyColumnLabel(
  leadType: string | undefined,
  key: string,
  catalog: PropertyCatalog = codePropertyCatalog,
): string {
  return propertyFieldDefinition(leadType, key, catalog)?.label ?? labelFromKey(key);
}

/** The property a lead's column cell renders with (`PropertyValueText`), by the lead's own type. */
export function propertyColumnProperty(
  leadType: string,
  key: string,
  catalog: PropertyCatalog = codePropertyCatalog,
): Pick<SiteProperty, 'kind' | 'options'> | undefined {
  return catalog.forType(leadType).find((entry) => entry.key === key) ?? catalog.get(key);
}

const NUMERIC_KINDS: ReadonlySet<LeadFieldKind> = new Set(['count', 'number', 'money']);

/** Plain-English label for a filter operator given the property's kind. */
export function propertyOperatorLabel(kind: LeadFieldKind, op: LeadPropertyOperator): string {
  switch (op) {
    case 'eq':
      return 'is';
    case 'contains':
      return 'contains';
    case 'in':
      return 'is any of';
    case 'lte':
      return NUMERIC_KINDS.has(kind) ? 'at most' : 'on or before';
    case 'gte':
      return NUMERIC_KINDS.has(kind) ? 'at least' : 'on or after';
    case 'empty':
      return 'is empty';
    case 'notEmpty':
      return 'is not empty';
  }
}

function filterValueText(definition: LeadFieldDefinition | undefined, key: string, value: unknown) {
  if (!definition) return String(value ?? '');
  return (
    fieldValue(definition, { [key]: value }) ??
    formatPropertyValue({ kind: definition.kind }, value)
  );
}

/** An active filter as a chip shows it: the property, then the condition (`is Study permit`). */
export function propertyFilterParts(
  leadType: string | undefined,
  filter: LeadPropertyFilter,
  catalog: PropertyCatalog = codePropertyCatalog,
): { label: string; condition: string } {
  if (filter.key === 'source' && Array.isArray(filter.value)) {
    // Several stored labels read the same (`facebook.com`, `m.facebook.com`): each once.
    const sources = [...new Set(filter.value.map(readableSource))];
    return {
      label: 'Source',
      condition: `${sources.length > 1 ? 'is any of' : 'is'} ${sources.join(', ')}`,
    };
  }
  if (filter.key === 'tag' && Array.isArray(filter.value)) {
    return {
      label: 'Tag',
      condition: `${filter.value.length > 1 ? 'is any of' : 'is'} ${filter.value.join(', ')}`,
    };
  }
  if (filter.key === 'createdAt') {
    // The day as it was picked, whatever the viewer's own zone.
    const day = typeof filter.value === 'string' ? filter.value.slice(0, 10) : '';
    return {
      label: 'Received date',
      condition: `${propertyOperatorLabel('date', filter.op)} ${dateLabel(day) ?? day}`,
    };
  }
  const definition = propertyFieldDefinition(leadType, filter.key, catalog);
  const label = definition?.label ?? labelFromKey(filter.key);
  const opLabel = propertyOperatorLabel(definition?.kind ?? 'text', filter.op);
  if (filter.op === 'empty' || filter.op === 'notEmpty') {
    return { label, condition: opLabel };
  }
  if (filter.op === 'in' && Array.isArray(filter.value)) {
    const items = filter.value.map((item) => filterValueText(definition, filter.key, item));
    return { label, condition: `${opLabel} ${items.join(', ')}` };
  }
  return {
    label,
    condition: `${opLabel} ${filterValueText(definition, filter.key, filter.value)}`,
  };
}

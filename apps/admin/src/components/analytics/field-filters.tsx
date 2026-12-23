'use client';

import { useState, type FormEvent } from 'react';
import {
  isValidLeadPropertyFilter,
  leadPropertyOperators,
  type LeadPropertyFilter,
  type LeadPropertyOperator,
  type LeadTypeCount,
  type PropertyCatalog,
} from '@gt-sales/contracts';
import { Button, NativeSelect } from '@gt-sales/ui';
import { PlusIcon } from 'lucide-react';

import { offeredProperties, propertyOperatorLabel } from '../leads/lead-fields';

/** The most field filters one view holds, as on Leads. */
const MAX_FIELD_FILTERS = 10;

/**
 * Adds a filter on any lead field (City, Province, Current provider, a custom
 * property…), the same conditions the Leads page offers, for every card of
 * the dashboard. It sits inside the filter panel, which shows what is active.
 */
export function FieldFilterForm({
  catalog,
  leadType,
  types,
  filters,
  onChange,
}: {
  catalog: PropertyCatalog;
  leadType: string | undefined;
  /** The leads summary's types with their properties in use, once loaded. */
  types: readonly LeadTypeCount[] | undefined;
  filters: readonly LeadPropertyFilter[];
  onChange(next: LeadPropertyFilter[]): void;
}) {
  const properties = offeredProperties(catalog, leadType, types);
  const [key, setKey] = useState('');
  const [op, setOp] = useState<LeadPropertyOperator>('eq');
  const [value, setValue] = useState('');

  const property = properties.find((entry) => entry.key === key) ?? properties[0];
  const operators = property ? leadPropertyOperators(property.kind) : [];
  const activeOp = operators.includes(op) ? op : (operators[0] ?? 'eq');
  const needsValue = activeOp !== 'empty' && activeOp !== 'notEmpty';

  function choose(nextKey: string) {
    setKey(nextKey);
    setValue('');
    const next = properties.find((entry) => entry.key === nextKey);
    setOp(next ? (leadPropertyOperators(next.kind)[0] ?? 'eq') : 'eq');
  }

  function candidateOf(): LeadPropertyFilter | undefined {
    if (!property) return undefined;
    if (!needsValue) return { key: property.key, op: activeOp };
    const raw = value.trim();
    if (raw === '') return undefined;
    switch (property.kind) {
      case 'yesNo':
        return { key: property.key, op: activeOp, value: raw !== 'false' };
      case 'count': {
        const parsed = Number.parseInt(raw, 10);
        return Number.isInteger(parsed)
          ? { key: property.key, op: activeOp, value: parsed }
          : undefined;
      }
      case 'number': {
        const parsed = Number(raw);
        return Number.isFinite(parsed)
          ? { key: property.key, op: activeOp, value: parsed }
          : undefined;
      }
      case 'money': {
        const parsed = Number(raw);
        return Number.isFinite(parsed)
          ? { key: property.key, op: activeOp, value: Math.round(parsed * 100) }
          : undefined;
      }
      case 'dateTime': {
        const time = Date.parse(raw);
        return Number.isNaN(time)
          ? undefined
          : { key: property.key, op: activeOp, value: new Date(time).toISOString() };
      }
      default:
        return activeOp === 'in'
          ? { key: property.key, op: 'in', value: [raw] }
          : { key: property.key, op: activeOp, value: raw };
    }
  }

  const candidate = candidateOf();
  const canAdd =
    candidate !== undefined &&
    filters.length < MAX_FIELD_FILTERS &&
    isValidLeadPropertyFilter(candidate, leadType, catalog) &&
    JSON.stringify([...filters, candidate]).length <= 2000;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canAdd || !candidate) return;
    onChange([...filters, candidate]);
    setValue('');
  }

  if (properties.length === 0) return null;

  const inputType =
    property?.kind === 'date'
      ? 'date'
      : property?.kind === 'dateTime'
        ? 'datetime-local'
        : property && ['number', 'count', 'money'].includes(property.kind)
          ? 'number'
          : 'text';

  return (
    <form
      aria-label="Add a field filter"
      onSubmit={submit}
      className="grid items-end gap-3 sm:grid-cols-3"
    >
      <label className="flex flex-col gap-1 text-xs font-medium">
        Field
        <NativeSelect value={property?.key ?? ''} onChange={(event) => choose(event.target.value)}>
          {properties.map((entry) => (
            <option key={entry.key} value={entry.key}>
              {entry.label}
            </option>
          ))}
        </NativeSelect>
      </label>
      <label className="flex flex-col gap-1 text-xs font-medium">
        Condition
        <NativeSelect
          value={activeOp}
          onChange={(event) => {
            const next = operators.find((entry) => entry === event.target.value);
            if (next) setOp(next);
          }}
        >
          {operators.map((entry) => (
            <option key={entry} value={entry}>
              {property ? propertyOperatorLabel(property.kind, entry) : entry}
            </option>
          ))}
        </NativeSelect>
      </label>
      {needsValue ? (
        <label className="flex flex-col gap-1 text-xs font-medium">
          Value
          {property?.kind === 'yesNo' ? (
            <NativeSelect value={value} onChange={(event) => setValue(event.target.value)}>
              <option value="">Choose…</option>
              <option value="true">Yes</option>
              <option value="false">No</option>
            </NativeSelect>
          ) : property?.options && property.options.length > 0 ? (
            <NativeSelect value={value} onChange={(event) => setValue(event.target.value)}>
              <option value="">Choose…</option>
              {property.options.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </NativeSelect>
          ) : (
            <input
              type={inputType}
              value={value}
              onChange={(event) => setValue(event.target.value)}
              className="h-9 w-full min-w-0 rounded-md border bg-card px-2.5 text-sm font-normal"
            />
          )}
        </label>
      ) : null}
      <Button
        type="submit"
        variant="outline"
        size="sm"
        className="sm:col-span-3"
        disabled={!canAdd}
      >
        <PlusIcon aria-hidden="true" />
        Add filter
      </Button>
    </form>
  );
}

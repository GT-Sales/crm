'use client';

import { useId, type JSX } from 'react';
import {
  AUTOMATION_MAX_GROUP_ITEMS,
  leadPropertyOperators,
  type Condition,
  type ConditionGroup,
  type FlowCatalogResponse,
  type LeadPropertyFilter,
  type LeadPropertyOperator,
} from '@gt-sales/contracts';
import { Button, Input, NativeSelect } from '@gt-sales/ui';
import { PlusIcon, XIcon } from 'lucide-react';

import { TagListField } from '../leads/lead-tags';
import { ChoiceChips } from './choice-chips';
import { catalogLeadTypes, stagesOf } from './lead-type-choices';
import { NumberInput } from './number-input';

type InnerGroup = { match: 'all' | 'any'; items: Condition[] };
type CatalogProperty = FlowCatalogResponse['properties'][number];

const OPERATOR_LABELS: Readonly<Record<LeadPropertyOperator, string>> = {
  eq: 'is',
  contains: 'contains',
  in: 'is one of',
  lte: 'is at most',
  gte: 'is at least',
  empty: 'is empty',
  notEmpty: 'is filled in',
};

/** The most values one condition may name. */
const MAX_VALUES = 20;

const SMALL_SELECT = 'h-8 w-auto max-w-full';

interface Site {
  readonly workspaceSlug: string;
  readonly catalog: FlowCatalogResponse | undefined;
  /** The lead types the automation starts for; [] when it is any. */
  readonly leadTypes: readonly string[];
}

function plansOf({ catalog, leadTypes }: Site) {
  return (catalog?.plans ?? []).filter(
    (plan) => leadTypes.length === 0 || leadTypes.includes(plan.leadType),
  );
}

/** The details a condition may use for these leads. */
function propertiesOf({ catalog, leadTypes }: Site): CatalogProperty[] {
  return (catalog?.properties ?? []).filter(
    (property) =>
      property.condition &&
      (leadTypes.length === 0 ||
        property.leadTypes.length === 0 ||
        property.leadTypes.some((type) => leadTypes.includes(type))),
  );
}

function filterFor(
  key: string,
  op: LeadPropertyOperator,
  property: CatalogProperty | undefined,
): LeadPropertyFilter {
  if (op === 'empty' || op === 'notEmpty') return { key, op };
  const firstOption = property?.options?.[0]?.value;
  if (op === 'in') return { key, op, value: [firstOption ?? 'value'] };
  switch (property?.kind) {
    case 'yesNo':
      return { key, op, value: true };
    case 'number':
    case 'money':
      return { key, op, value: 0 };
    case 'choice':
      return { key, op, value: firstOption ?? '' };
    default:
      return { key, op, value: '' };
  }
}

/** What the first select offers: a lead's status, plan, owner or type, or one of its details. */
function conditionFor(subject: string, site: Site): Condition {
  if (subject.startsWith('property:')) {
    const key = subject.slice('property:'.length);
    const property = site.catalog?.properties.find((entry) => entry.key === key);
    const op = property ? (leadPropertyOperators(property.kind)[0] ?? 'notEmpty') : 'notEmpty';
    return { kind: 'property', filter: filterFor(key, op, property) };
  }
  if (subject === 'tag') return { kind: 'tag', op: 'has', tags: [] };
  if (subject === 'assignee') return { kind: 'assignee', op: 'any' };
  if (subject === 'lead_type') {
    const first = site.leadTypes[0] ?? catalogLeadTypes(site.catalog)[0]?.key ?? 'sim_order';
    return { kind: 'lead_type', in: [first] };
  }
  const firstPlan = plansOf(site)[0]?.id;
  if (subject === 'plan' && firstPlan !== undefined) {
    return { kind: 'plan', op: 'in', planIds: [firstPlan] };
  }
  const stage = stagesOf(site.catalog, site.leadTypes)[0]?.key ?? 'pending';
  return { kind: 'stage', op: 'in', stages: [stage] };
}

/** A new condition starts on something the site has: a plan, else the status. */
const newCondition = (site: Site) => conditionFor('plan', site);

const subjectOf = (condition: Condition) =>
  condition.kind === 'property' ? `property:${condition.filter.key}` : condition.kind;

function ConditionRow({
  condition,
  site,
  label,
  onChange,
  onRemove,
}: {
  condition: Condition;
  site: Site;
  label: string;
  onChange(next: Condition): void;
  onRemove?: (() => void) | undefined;
}): JSX.Element {
  const properties = propertiesOf(site);
  const subject = subjectOf(condition);
  const known =
    condition.kind !== 'property' || properties.some((entry) => entry.key === condition.filter.key);
  const members = site.catalog?.members ?? [];

  return (
    <div className="flex flex-col gap-2 rounded-lg border bg-muted/30 p-3">
      <div className="flex items-start gap-2">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <NativeSelect
            aria-label={`${label}: what to check`}
            className={SMALL_SELECT}
            value={subject}
            onChange={(event) => onChange(conditionFor(event.target.value, site))}
          >
            <option value="stage">Status</option>
            <option value="tag">Tags</option>
            <option value="plan" disabled={plansOf(site).length === 0}>
              Plan
            </option>
            <option value="assignee">Owner</option>
            <option value="lead_type">Lead type</option>
            {properties.length > 0 || !known ? (
              <optgroup label="Lead details">
                {properties.map((property) => (
                  <option key={property.key} value={`property:${property.key}`}>
                    {property.label}
                  </option>
                ))}
                {known ? null : (
                  <option value={subject}>{subject.slice('property:'.length)}</option>
                )}
              </optgroup>
            ) : null}
          </NativeSelect>

          {condition.kind === 'stage' || condition.kind === 'plan' ? (
            <NativeSelect
              aria-label={`${label}: is or is not`}
              className={SMALL_SELECT}
              value={condition.op}
              onChange={(event) =>
                onChange({ ...condition, op: event.target.value === 'not_in' ? 'not_in' : 'in' })
              }
            >
              <option value="in">is</option>
              <option value="not_in">is not</option>
            </NativeSelect>
          ) : null}
          {condition.kind === 'tag' ? (
            <NativeSelect
              aria-label={`${label}: has or has not`}
              className={SMALL_SELECT}
              value={condition.op}
              onChange={(event) =>
                onChange({ ...condition, op: event.target.value === 'has_not' ? 'has_not' : 'has' })
              }
            >
              <option value="has">include any of</option>
              <option value="has_not">include none of</option>
            </NativeSelect>
          ) : null}
          {condition.kind === 'lead_type' ? <span className="text-sm">is</span> : null}

          {condition.kind === 'assignee' ? (
            <NativeSelect
              aria-label={`${label}: owner`}
              className={SMALL_SELECT}
              value={condition.op === 'is' ? (condition.actorId ?? '') : condition.op}
              onChange={(event) => {
                const picked = event.target.value;
                onChange(
                  picked === 'any' || picked === 'none'
                    ? { kind: 'assignee', op: picked }
                    : { kind: 'assignee', op: 'is', actorId: picked },
                );
              }}
            >
              <option value="any">is anyone</option>
              <option value="none">is no one</option>
              {members.map((member) => (
                <option key={member.actorId} value={member.actorId}>
                  is {member.displayName ?? 'Unnamed teammate'}
                </option>
              ))}
              {condition.op === 'is' &&
              !members.some((member) => member.actorId === condition.actorId) ? (
                <option value={condition.actorId ?? ''}>is a former teammate</option>
              ) : null}
            </NativeSelect>
          ) : null}

          {condition.kind === 'property' ? (
            <PropertyComparison
              filter={condition.filter}
              property={site.catalog?.properties.find(
                (entry) => entry.key === condition.filter.key,
              )}
              label={label}
              onChange={(filter) => onChange({ kind: 'property', filter })}
            />
          ) : null}
        </div>
        {onRemove ? (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-8 shrink-0"
            aria-label={`Remove ${label.toLowerCase()}`}
            onClick={onRemove}
          >
            <XIcon aria-hidden="true" />
          </Button>
        ) : null}
      </div>

      {condition.kind === 'tag' ? (
        <TagListField
          workspaceSlug={site.workspaceSlug}
          label={`${label}: tags`}
          value={condition.tags}
          onChange={(tags) => onChange({ ...condition, tags })}
        />
      ) : null}
      {condition.kind === 'stage' ? (
        <ChoiceChips
          hideLabel
          label={`${label}: statuses`}
          min={1}
          max={MAX_VALUES}
          choices={stagesOf(site.catalog, site.leadTypes).map((stage) => ({
            value: stage.key,
            label: stage.label,
          }))}
          value={condition.stages}
          onChange={(stages) => onChange({ ...condition, stages })}
        />
      ) : null}
      {condition.kind === 'plan' ? (
        <ChoiceChips
          hideLabel
          label={`${label}: plans`}
          min={1}
          max={MAX_VALUES}
          choices={plansOf(site).map((plan) => ({ value: plan.id, label: plan.name }))}
          value={condition.planIds}
          onChange={(planIds) => onChange({ ...condition, planIds })}
        />
      ) : null}
      {condition.kind === 'lead_type' ? (
        <ChoiceChips
          hideLabel
          label={`${label}: lead types`}
          min={1}
          max={MAX_VALUES}
          choices={catalogLeadTypes(site.catalog).map((type) => ({
            value: type.key,
            label: type.label,
          }))}
          value={condition.in}
          onChange={(types) => onChange({ kind: 'lead_type', in: types })}
        />
      ) : null}
      {condition.kind === 'property' && condition.filter.op === 'in' ? (
        <PropertyChoices
          filter={condition.filter}
          property={site.catalog?.properties.find((entry) => entry.key === condition.filter.key)}
          label={label}
          onChange={(filter) => onChange({ kind: 'property', filter })}
        />
      ) : null}
    </div>
  );
}

function PropertyChoices({
  filter,
  property,
  label,
  onChange,
}: {
  filter: LeadPropertyFilter;
  property: CatalogProperty | undefined;
  label: string;
  onChange(next: LeadPropertyFilter): void;
}): JSX.Element {
  return (
    <ChoiceChips
      hideLabel
      label={`${label}: choices`}
      min={1}
      max={MAX_VALUES}
      choices={property?.options ?? []}
      value={Array.isArray(filter.value) ? filter.value.map(String) : []}
      onChange={(value) => onChange({ key: filter.key, op: 'in', value })}
    />
  );
}

function PropertyComparison({
  filter,
  property,
  label,
  onChange,
}: {
  filter: LeadPropertyFilter;
  property: CatalogProperty | undefined;
  label: string;
  onChange(next: LeadPropertyFilter): void;
}): JSX.Element {
  const operators = property ? leadPropertyOperators(property.kind) : [filter.op];
  const valueLabel = `${label}: value`;
  const hasValue = filter.op !== 'empty' && filter.op !== 'notEmpty' && filter.op !== 'in';

  return (
    <>
      <NativeSelect
        aria-label={`${label}: comparison`}
        className={SMALL_SELECT}
        value={filter.op}
        onChange={(event) => {
          const op = operators.find((candidate) => candidate === event.target.value);
          if (op) onChange(filterFor(filter.key, op, property));
        }}
      >
        {operators.map((op) => (
          <option key={op} value={op}>
            {OPERATOR_LABELS[op]}
          </option>
        ))}
      </NativeSelect>
      {!hasValue ? null : property?.kind === 'yesNo' ? (
        <NativeSelect
          aria-label={valueLabel}
          className={SMALL_SELECT}
          value={String(filter.value === true)}
          onChange={(event) => onChange({ ...filter, value: event.target.value === 'true' })}
        >
          <option value="true">Yes</option>
          <option value="false">No</option>
        </NativeSelect>
      ) : property?.kind === 'choice' && property.options ? (
        <NativeSelect
          aria-label={valueLabel}
          className={SMALL_SELECT}
          value={typeof filter.value === 'string' ? filter.value : ''}
          onChange={(event) => onChange({ ...filter, value: event.target.value })}
        >
          {property.options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </NativeSelect>
      ) : property?.kind === 'number' || property?.kind === 'money' ? (
        <span className="flex items-center gap-1 text-sm">
          {property.kind === 'money' ? '$' : null}
          <NumberInput
            aria-label={valueLabel}
            className="h-8 w-28"
            cents={property.kind === 'money'}
            value={typeof filter.value === 'number' ? filter.value : 0}
            onChange={(value) => onChange({ ...filter, value: value ?? 0 })}
          />
        </span>
      ) : (
        <Input
          type={property?.kind === 'date' ? 'date' : 'text'}
          aria-label={valueLabel}
          className="h-8 w-44 max-w-full"
          value={typeof filter.value === 'string' ? filter.value : ''}
          onChange={(event) => onChange({ ...filter, value: event.target.value })}
        />
      )}
    </>
  );
}

/** "All of these are true" or "At least one is true"; only worth asking about two or more. */
function MatchSelect({
  id,
  label,
  value,
  onChange,
}: {
  id: string;
  label: string;
  value: 'all' | 'any';
  onChange(next: 'all' | 'any'): void;
}): JSX.Element {
  return (
    <NativeSelect
      id={id}
      aria-label={label}
      className={SMALL_SELECT}
      value={value}
      onChange={(event) => onChange(event.target.value === 'any' ? 'any' : 'all')}
    >
      <option value="all">All of these are true</option>
      <option value="any">At least one of these is true</option>
    </NativeSelect>
  );
}

/**
 * What must be true about the lead, one line per condition. A group inside the
 * list (the editor no longer makes one, Ask AI and older automations may) stays
 * editable in its own box.
 */
export function ConditionBuilder({
  workspaceSlug,
  label,
  value,
  allowNull = false,
  catalog,
  leadTypes = [],
  addLabel = 'Add a condition',
  onChange,
}: {
  /** The website whose tags a tag filter offers. */
  workspaceSlug: string;
  label: string;
  value: ConditionGroup | null;
  /** Whether the last condition can be removed. */
  allowNull?: boolean;
  catalog: FlowCatalogResponse | undefined;
  leadTypes?: readonly string[];
  addLabel?: string;
  onChange(next: ConditionGroup | null): void;
}): JSX.Element {
  const id = useId();
  const site: Site = { workspaceSlug, catalog, leadTypes };
  const items = value?.items ?? [];
  const match = value?.match ?? 'all';

  function setItem(index: number, next: Condition | InnerGroup) {
    onChange({ match, items: items.map((item, at) => (at === index ? next : item)) });
  }
  function removeItem(index: number) {
    const rest = items.filter((_, at) => at !== index);
    onChange(rest.length === 0 ? null : { match, items: rest });
  }
  const removable = allowNull || items.length > 1;

  return (
    <div role="group" aria-label={label} className="flex flex-col gap-2">
      {items.length > 1 ? (
        <MatchSelect
          id={`${id}-match`}
          label={`${label}: all or any`}
          value={match}
          onChange={(next) => onChange({ match: next, items })}
        />
      ) : null}
      {items.map((item, index) => {
        if (!('match' in item)) {
          return (
            <ConditionRow
              key={index}
              condition={item}
              site={site}
              label={`Condition ${index + 1}`}
              onChange={(next) => setItem(index, next)}
              onRemove={removable ? () => removeItem(index) : undefined}
            />
          );
        }
        return (
          <div
            key={index}
            role="group"
            aria-label={`Condition ${index + 1}`}
            className="flex flex-col gap-2 rounded-lg border border-dashed p-3"
          >
            <MatchSelect
              id={`${id}-match-${index}`}
              label={`Condition ${index + 1}: all or any`}
              value={item.match}
              onChange={(next) => setItem(index, { ...item, match: next })}
            />
            {item.items.map((inner, innerIndex) => (
              <ConditionRow
                key={innerIndex}
                condition={inner}
                site={site}
                label={`Condition ${index + 1}.${innerIndex + 1}`}
                onChange={(next) =>
                  setItem(index, {
                    ...item,
                    items: item.items.map((entry, at) => (at === innerIndex ? next : entry)),
                  })
                }
                onRemove={
                  item.items.length > 1
                    ? () =>
                        setItem(index, {
                          ...item,
                          items: item.items.filter((_, at) => at !== innerIndex),
                        })
                    : removable
                      ? () => removeItem(index)
                      : undefined
                }
              />
            ))}
          </div>
        );
      })}
      {items.length < AUTOMATION_MAX_GROUP_ITEMS ? (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="w-fit"
          onClick={() => onChange({ match, items: [...items, newCondition(site)] })}
        >
          <PlusIcon aria-hidden="true" />
          {items.length === 0 ? addLabel : 'Add another'}
        </Button>
      ) : null}
    </div>
  );
}

'use client';

import { useMemo, useState, type JSX } from 'react';
import {
  formatPlanMoney,
  renderPropertyLayout,
  type LeadOrder,
  type PlanSnapshot,
  type PropertyCatalog,
  type PropertyLayout,
  type PropertyValue,
  type SiteProperty,
} from '@gt-sales/contracts';
import { Button } from '@gt-sales/ui';
import {
  CalendarIcon,
  CircleCheckIcon,
  ClockIcon,
  DollarSignIcon,
  HashIcon,
  LinkIcon,
  ListIcon,
  MailIcon,
  MapPinIcon,
  PhoneIcon,
  TextIcon,
  type LucideIcon,
} from 'lucide-react';

import { dateTimeLabel } from '../../lib/dates';
import { CountdownLabel } from '../leads/lead-display';
import { extraFormFields, type FormField } from '../leads/lead-fields';
import { CollapsibleSection, RecordRow } from '../leads/record-section';
import { LeadFormEditor, storedValue, type PropertyEdits } from '../leads/lead-form-editor';
import { BILLING_PERIOD_LABELS } from '../plans/plan-editor';
import { PropertyValueText } from './property-value';

/** The order's `plan`: the one property whose frozen copy reads beneath it. */
const isOrderPlan = (property: Pick<SiteProperty, 'key' | 'storage'>) =>
  property.storage === 'order' && property.key === 'plan';

/**
 * The plan as it was frozen on the lead (at submission, or when staff last
 * changed it): `Frozen Oct 20, 2026: Unlimited 50, $50.00 / Monthly`. Later
 * changes to the plan never rewrite it.
 */
function FrozenPlan({ plan }: { plan: PlanSnapshot | null }) {
  if (!plan) return <p className="text-xs text-muted-foreground">No plan frozen yet</p>;
  const day = new Date(plan.frozenAt).toLocaleDateString('en-CA', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
  return (
    <p className="text-xs text-muted-foreground">
      Frozen{' '}
      <time dateTime={plan.frozenAt} title={dateTimeLabel(plan.frozenAt)}>
        {day}
      </time>
      : {plan.name}, {formatPlanMoney(plan.priceMinor, plan.currency)} /{' '}
      {BILLING_PERIOD_LABELS[plan.billingPeriod]}
    </p>
  );
}

const KIND_ICONS: Partial<Record<SiteProperty['kind'], LucideIcon>> = {
  date: CalendarIcon,
  dateTime: ClockIcon,
  count: HashIcon,
  number: HashIcon,
  money: DollarSignIcon,
  yesNo: CircleCheckIcon,
  choice: ListIcon,
  email: MailIcon,
  phone: PhoneIcon,
  url: LinkIcon,
};

const PLACE_KEYS: ReadonlySet<string> = new Set([
  'streetAddress',
  'aptUnit',
  'city',
  'postalCode',
  'state',
  'zipCode',
  'landingCity',
  'shippingAddress',
  'canadaAddress',
  'country',
]);

const propertyIcon = (property: Pick<SiteProperty, 'key' | 'kind'>): LucideIcon =>
  PLACE_KEYS.has(property.key) ? MapPinIcon : (KIND_ICONS[property.kind] ?? TextIcon);

/** How much a closed section holds: "3 fields", or that it is empty. */
const fieldCount = (count: number) =>
  count === 0 ? 'Empty' : `${String(count)} ${count === 1 ? 'field' : 'fields'}`;

const isEmpty = (value: unknown) =>
  value === undefined || value === null || (typeof value === 'string' && value.trim() === '');

/** How one property reads on the record: masked when sensitive and the viewer may not see it. */
function PropertyReading({
  property,
  value,
  form,
  frozenPlan,
  canRevealSensitive,
}: {
  property: SiteProperty;
  value: unknown;
  form: Readonly<Record<string, unknown>>;
  frozenPlan?: PlanSnapshot | null;
  canRevealSensitive: boolean;
}) {
  if (isEmpty(value)) return <span className="text-muted-foreground">—</span>;
  if (property.sensitive && !canRevealSensitive) {
    return (
      <span>
        <span aria-hidden="true">••••</span>
        <span className="sr-only">Hidden</span>
      </span>
    );
  }
  if (typeof value === 'object') return <span>{JSON.stringify(value)}</span>;
  // A choice no longer offered (a retired plan) reads by the label kept beside it.
  if (
    property.kind === 'choice' &&
    property.labelKey &&
    !property.options?.some((option) => option.value === value)
  ) {
    const kept = form[property.labelKey];
    if (typeof kept === 'string' && kept.trim() !== '') return <span>{kept}</span>;
  }
  // A plan the catalogue does not list (not loaded yet) reads by its frozen name.
  if (
    isOrderPlan(property) &&
    frozenPlan &&
    frozenPlan.planId === value &&
    !property.options?.some((option) => option.value === value)
  ) {
    return <span>{frozenPlan.name}</span>;
  }
  return (
    <>
      <PropertyValueText property={property} value={value} />
      {property.countdown && typeof value === 'string' ? (
        <CountdownLabel day={value} className="ml-2" />
      ) : null}
    </>
  );
}

function PropertySection({
  label,
  properties,
  extras,
  form,
  customValues,
  order,
  canEdit,
  canRevealSensitive,
  openSignal,
  pending,
  onSave,
}: {
  label: string;
  properties: readonly SiteProperty[];
  extras: readonly (FormField & { key: string })[];
  form: Readonly<Record<string, unknown>>;
  customValues: Readonly<Record<string, unknown>>;
  order: LeadOrder | undefined;
  canEdit: boolean;
  canRevealSensitive: boolean;
  openSignal?: number;
  pending: boolean;
  onSave(edits: PropertyEdits): Promise<string | undefined>;
}) {
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string>();

  // A value staff may not see is not theirs to overwrite either.
  const editable = canEdit
    ? properties.filter(
        (property) => property.editable && (!property.sensitive || canRevealSensitive),
      )
    : [];
  const orderValues: Readonly<Record<string, unknown>> = order ?? {};
  const valueOf = (property: SiteProperty) =>
    storedValue(property, form, customValues, orderValues);
  // Read mode shows populated fields; Edit keeps every permitted property,
  // including unanswered fields. Zero and false are populated values.
  const rows = properties.filter((property) => !isEmpty(valueOf(property)));
  // A section with nothing recorded lists what staff can record, each as a
  // dash in its own row, so the card keeps its shape; once it holds a value,
  // read mode shows the populated fields only (the rest are in Edit).
  const nothingRecorded = rows.length === 0;
  const missing = new Set(nothingRecorded ? editable.map((property) => property.key) : []);
  const shown = nothingRecorded ? editable : rows;
  const frozenPlan = order ? <FrozenPlan plan={order.plan} /> : null;
  if (pending ? properties.length === 0 : rows.length + extras.length + editable.length === 0)
    return null;

  async function save(edits: PropertyEdits) {
    setSaving(true);
    setMessage(undefined);
    const failure = await onSave(edits);
    setSaving(false);
    if (failure) setMessage(failure);
    else setEditing(false);
  }

  return (
    <CollapsibleSection
      title={label}
      summary={pending ? undefined : fieldCount(rows.length + extras.length)}
      openSignal={openSignal}
      action={
        editable.length > 0 && !editing ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              setMessage(undefined);
              setEditing(true);
            }}
          >
            Edit
          </Button>
        ) : null
      }
    >
      {editing ? (
        <LeadFormEditor
          properties={editable}
          form={form}
          customValues={customValues}
          order={orderValues}
          hints={frozenPlan && editable.some(isOrderPlan) ? { plan: frozenPlan } : undefined}
          saving={saving}
          onSave={(edits) => void save(edits)}
          onCancel={() => {
            setMessage(undefined);
            setEditing(false);
          }}
        />
      ) : (
        <dl>
          {shown.map((property) =>
            missing.has(property.key) ? (
              <RecordRow key={property.key} icon={propertyIcon(property)} label={property.label}>
                <span className="text-muted-foreground" title="Not recorded yet">
                  —
                </span>
              </RecordRow>
            ) : (
              <RecordRow key={property.key} icon={propertyIcon(property)} label={property.label}>
                <PropertyReading
                  property={property}
                  value={valueOf(property)}
                  form={form}
                  frozenPlan={order?.plan}
                  canRevealSensitive={canRevealSensitive}
                />
                {isOrderPlan(property) ? frozenPlan : null}
              </RecordRow>
            ),
          )}
          {extras.map((field) => (
            <RecordRow key={field.key} icon={TextIcon} label={field.label}>
              {field.value}
            </RecordRow>
          ))}
        </dl>
      )}
      {message ? (
        <p role="alert" className="text-sm text-destructive">
          {message}
        </p>
      ) : null}
    </CollapsibleSection>
  );
}

/**
 * A lead's properties in the sections of the site's layout for its type
 * (`renderPropertyLayout`: hidden properties left out, unplaced ones in a
 * closing "Other"), each a dropdown that starts closed and is edited in place. Sensitive values read as
 * `••••` unless the viewer may reveal them. Form answers the catalogue does
 * not describe close the "Other" section, read-only. Order properties
 * (`storage: 'order'`) read from `order` and are left out without it; the
 * order's plan shows its frozen copy beneath it. `onSave` answers with what
 * went wrong, or nothing once the change is saved; its `order` edits are
 * keyed by property key (`plan`, not `planId`).
 */
export function PropertySections(props: {
  leadType: string;
  layout: PropertyLayout;
  catalog: PropertyCatalog;
  form: Record<string, unknown>;
  customValues: Record<string, unknown>;
  /** The lead's order details, for an order lead type the viewer may see. */
  order?: LeadOrder;
  canEdit: boolean;
  canRevealSensitive: boolean;
  /** Changes when something on the page points here: every section opens. */
  openSignal?: number;
  /** The values are still being read: the sections show as closed rows that count nothing yet. */
  pending?: boolean;
  /** While pending: whether the order's section is expected, so it can hold its place. */
  orderExpected?: boolean;
  onSave(edits: {
    form?: Record<string, PropertyValue | null>;
    customValues?: Record<string, PropertyValue | null>;
    order?: Record<string, PropertyValue | null>;
  }): Promise<string | undefined>;
}): JSX.Element {
  const { leadType, layout, catalog, form } = props;
  const pending = props.pending === true;
  const hasOrder = pending ? props.orderExpected !== false : props.order !== undefined;
  const sections = useMemo(
    () =>
      renderPropertyLayout(layout, leadType, catalog).map((section) =>
        hasOrder
          ? section
          : {
              ...section,
              properties: section.properties.filter((property) => property.storage !== 'order'),
            },
      ),
    [layout, leadType, catalog, hasOrder],
  );
  const extras = useMemo(() => extraFormFields(leadType, form, catalog), [leadType, form, catalog]);
  // `renderPropertyLayout` closes with the unplaced properties' "Other" when there are any.
  const hasOther = sections.at(-1)?.id === 'other';
  const shown =
    extras.length > 0 && !hasOther
      ? [...sections, { id: 'other', label: 'Other', properties: [] }]
      : sections;

  return (
    <div className="flex flex-col divide-y">
      {shown.map((section, index) => (
        <PropertySection
          // A site may name its own section "other" beside the closing one.
          key={`${index}:${section.id}`}
          label={section.label}
          properties={section.properties}
          extras={index === shown.length - 1 ? extras : []}
          form={form}
          customValues={props.customValues}
          order={props.order}
          canEdit={props.canEdit}
          canRevealSensitive={props.canRevealSensitive}
          openSignal={props.openSignal}
          pending={pending}
          onSave={props.onSave}
        />
      ))}
    </div>
  );
}

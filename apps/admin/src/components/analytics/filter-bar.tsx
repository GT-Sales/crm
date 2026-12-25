'use client';

import { useState, type ReactNode } from 'react';
import {
  ANALYTICS_COMPARE_MODES,
  ANALYTICS_MAX_RANGE_DAYS,
  analyticsRangeDays,
  leadTypeLabel,
  type AnalyticsCompare,
  type LeadTypeCount,
  type PropertyCatalog,
} from '@gt-sales/contracts';
import { Button, NativeSelect, Popover, PopoverContent, PopoverTrigger, cn } from '@gt-sales/ui';
import {
  CalendarIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ListFilterIcon,
  XIcon,
} from 'lucide-react';

import {
  COMPARE_LABELS,
  PERIOD_KEYS,
  PERIOD_LABELS,
  addDays,
  defaultGroup,
  presetRange,
  utcToday,
  type DashboardState,
  type PeriodKey,
} from './analytics-query';
import { FieldFilterForm } from './field-filters';
import { sourceLabel } from './insight-layout';
import { propertyFilterParts } from '../leads/lead-fields';
import './insights.css';

export interface FilterOptions {
  types: readonly string[];
  sources: readonly string[];
  partners: readonly { code: string; name: string | null }[];
  members: readonly { actorId: string; name: string }[];
  plans: readonly { id: string; name: string }[];
  /** Whether any lead of the period is assigned to somebody. */
  assignees: boolean;
  /** Whether any order of the period has a payment recorded. */
  payments: boolean;
}

/** The periods one click away; the rest are behind the date button. */
const QUICK_PERIODS = [
  { key: 'today', label: 'Today' },
  { key: '7d', label: '7 days' },
  { key: '30d', label: '30 days' },
  { key: 'this_month', label: 'This month' },
] as const satisfies readonly { key: PeriodKey; label: string }[];

/**
 * The bar is one row when its own width has room for it. Otherwise the lead
 * types and Filters share the first row and the period takes the second.
 * Sites with more lead types need more room for the one row.
 */
const BAR_LAYOUT = {
  none: {
    row: 'flex flex-wrap items-center gap-2',
    period: 'contents',
    quick: 'basis-full @[40rem]:basis-auto',
    presetName: '',
  },
  few: {
    row: 'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 @[52rem]:grid-cols-[auto_minmax(0,1fr)_auto]',
    period:
      'order-last col-span-2 @[52rem]:order-none @[52rem]:col-span-1 @[52rem]:flex-nowrap @[52rem]:justify-self-end',
    quick: '',
    presetName: '@[52rem]:hidden @[60rem]:inline',
  },
  many: {
    row: 'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 @[76rem]:grid-cols-[auto_minmax(0,1fr)_auto]',
    period:
      'order-last col-span-2 @[76rem]:order-none @[76rem]:col-span-1 @[76rem]:flex-nowrap @[76rem]:justify-self-end',
    quick: '',
    presetName: '',
  },
} as const;

/** One choice of a few, side by side. */
function Segments<T extends string>({
  label,
  value,
  options,
  onChange,
  className,
}: {
  label: string;
  value: string | undefined;
  options: readonly { key: T; label: string }[];
  onChange(key: T): void;
  className?: string;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className={cn(
        'flex max-w-full items-center gap-0.5 overflow-x-auto rounded-lg bg-muted p-0.5',
        className,
      )}
    >
      {options.map((option) => (
        <button
          key={option.key}
          type="button"
          aria-pressed={option.key === value}
          onClick={() => onChange(option.key)}
          className={cn(
            'h-8 grow rounded-md px-3 text-[13px] whitespace-nowrap text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring',
            option.key === value && 'bg-card font-medium text-foreground shadow-sm',
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

const PAYMENT_LABELS: Record<string, string> = {
  not_needed: 'Not needed',
  pending: 'Pending',
  paid: 'Paid',
};

const shortDate = (day: string, withYear: boolean) =>
  new Date(`${day}T00:00:00.000Z`).toLocaleDateString('en-CA', {
    month: 'short',
    day: 'numeric',
    ...(withYear ? { year: 'numeric' } : {}),
    timeZone: 'UTC',
  });

/** "Nov 1 – Nov 7", with the years once either day is outside today's year. */
export function rangeLabel(from: string, to: string, today: string): string {
  const withYear = [from, to].some((day) => day.slice(0, 4) !== today.slice(0, 4));
  return from === to
    ? shortDate(from, withYear)
    : `${shortDate(from, withYear)} – ${shortDate(to, withYear)}`;
}

function monthStart(day: string): string {
  return `${day.slice(0, 7)}-01`;
}

function shiftMonth(month: string, by: number): string {
  const date = new Date(`${month}T00:00:00.000Z`);
  date.setUTCMonth(date.getUTCMonth() + by);
  return date.toISOString().slice(0, 10);
}

/** One month's grid: leading blanks to Monday, then each day. */
function monthDays(month: string): (string | null)[] {
  const first = new Date(`${month}T00:00:00.000Z`);
  const lead = (first.getUTCDay() + 6) % 7;
  const days: (string | null)[] = Array.from({ length: lead }, () => null);
  for (let day = month; day.slice(0, 7) === month.slice(0, 7); day = addDays(day, 1)) {
    days.push(day);
  }
  return days;
}

/**
 * Two months side by side (one on a phone): the first click starts the
 * range, the second ends it. The From and To fields beside it take typed dates.
 */
export function RangeCalendar({
  from,
  to,
  today,
  onApply,
}: {
  from: string;
  to: string;
  today: string;
  onApply(range: { from: string; to: string }): void;
}) {
  const [start, setStart] = useState<string>(from);
  const [end, setEnd] = useState<string | undefined>(to);
  const [month, setMonth] = useState(shiftMonth(monthStart(to), -1));
  const [typedFrom, setTypedFrom] = useState(from);
  const [typedTo, setTypedTo] = useState(to);

  const pick = (day: string) => {
    if (end !== undefined || day < start) {
      setStart(day);
      setEnd(undefined);
      setTypedFrom(day);
      setTypedTo('');
    } else {
      setEnd(day);
      setTypedTo(day);
    }
  };

  const valid = (a: string, b: string | undefined) =>
    b !== undefined &&
    /^\d{4}-\d{2}-\d{2}$/.test(a) &&
    /^\d{4}-\d{2}-\d{2}$/.test(b) &&
    analyticsRangeDays(a, b) >= 1 &&
    analyticsRangeDays(a, b) <= ANALYTICS_MAX_RANGE_DAYS;
  const ready = valid(typedFrom, typedTo);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Previous month"
          onClick={() => setMonth(shiftMonth(month, -1))}
        >
          <ChevronLeftIcon className="size-4" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Next month"
          onClick={() => setMonth(shiftMonth(month, 1))}
        >
          <ChevronRightIcon className="size-4" />
        </Button>
      </div>
      <div className="grid gap-6 sm:grid-cols-2">
        {[month, shiftMonth(month, 1)].map((shown, index) => (
          <div key={shown} className={cn(index === 1 && 'hidden sm:block')}>
            <p id={`calendar-month-${shown}`} className="mb-2 text-center text-sm font-medium">
              {new Date(`${shown}T00:00:00.000Z`).toLocaleDateString('en-CA', {
                month: 'long',
                year: 'numeric',
                timeZone: 'UTC',
              })}
            </p>
            <div
              className="grid grid-cols-7 gap-0.5 text-center text-xs"
              role="group"
              aria-labelledby={`calendar-month-${shown}`}
            >
              {['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].map((label) => (
                <span key={label} className="py-1 text-muted-foreground" aria-hidden="true">
                  {label}
                </span>
              ))}
              {monthDays(shown).map((day, cell) =>
                day === null ? (
                  <span key={`blank-${cell}`} />
                ) : (
                  <button
                    key={day}
                    type="button"
                    aria-label={shortDate(day, true)}
                    aria-pressed={day === start || day === end}
                    disabled={day > today}
                    onClick={() => pick(day)}
                    className={cn(
                      'h-8 rounded-md tabular-nums transition-colors hover:bg-muted disabled:opacity-30',
                      end !== undefined && day > start && day < end && 'bg-muted',
                      (day === start || day === end) &&
                        'bg-primary text-primary-foreground hover:bg-primary',
                    )}
                  >
                    {Number(day.slice(8))}
                  </button>
                ),
              )}
            </div>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          From
          <input
            type="date"
            value={typedFrom}
            max={today}
            onChange={(event) => setTypedFrom(event.target.value)}
            className="h-8 rounded-md border border-input bg-background px-2 text-sm text-foreground"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          To
          <input
            type="date"
            value={typedTo}
            max={today}
            onChange={(event) => setTypedTo(event.target.value)}
            className="h-8 rounded-md border border-input bg-background px-2 text-sm text-foreground"
          />
        </label>
        <Button
          type="button"
          size="sm"
          className="ml-auto"
          disabled={!ready}
          onClick={() => onApply({ from: typedFrom, to: typedTo })}
        >
          Apply range
        </Button>
      </div>
      {!ready && typedTo !== '' ? (
        <p className="text-xs text-muted-foreground">
          Choose a start on or before the end, at most two years apart.
        </p>
      ) : null}
    </div>
  );
}

function Select({
  label,
  value,
  onChange,
  children,
  className,
}: {
  label: string;
  value: string;
  onChange(value: string): void;
  children: ReactNode;
  className?: string;
}) {
  return (
    <label className={cn('flex min-w-0 flex-col gap-1', className)}>
      <span className="sr-only">{label}</span>
      <NativeSelect
        aria-label={label}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        {children}
      </NativeSelect>
    </label>
  );
}

/**
 * The controls that drive the page: period, comparison and the
 * filters. Every change goes through `onChange` with the whole next state,
 * which the page writes to the URL.
 */
export function FilterBar({
  state,
  leadType,
  options,
  catalog,
  summaryTypes,
  onChange,
  today = utcToday(),
}: {
  state: DashboardState;
  /** The type the page settled on (undefined = all types). */
  leadType: string | undefined;
  options: FilterOptions;
  /** The site's lead fields, for filters on any of them. */
  catalog: PropertyCatalog;
  /** The leads summary's types with their properties in use, once loaded. */
  summaryTypes: readonly LeadTypeCount[] | undefined;
  onChange(next: DashboardState): void;
  today?: string;
}) {
  const [dateOpen, setDateOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const setPeriod = (period: PeriodKey) => {
    if (period === 'custom') return;
    const range = presetRange(period, today);
    onChange({ ...state, period, ...range, group: defaultGroup(range.from, range.to) });
    setDateOpen(false);
  };
  const chips: { key: FilterKey; label: string }[] = [];
  if (state.source) chips.push({ key: 'source', label: `Source: ${sourceLabel(state.source)}` });
  if (state.partner) {
    const name = options.partners.find((p) => p.code === state.partner)?.name ?? state.partner;
    chips.push({ key: 'partner', label: `Partner: ${name}` });
  }
  if (state.assignee) {
    const name =
      state.assignee === 'none'
        ? 'Unassigned'
        : (options.members.find((m) => m.actorId === state.assignee)?.name ?? 'Teammate');
    chips.push({ key: 'assignee', label: `Assigned: ${name}` });
  }
  if (state.payment) {
    const label = PAYMENT_LABELS[state.payment] ?? state.payment;
    chips.push({ key: 'payment', label: `Payment: ${label}` });
  }
  if (state.plan) {
    const name = options.plans.find((plan) => plan.id === state.plan)?.name ?? 'Plan';
    chips.push({ key: 'plan', label: `Plan: ${name}` });
  }
  if (state.delivery) {
    chips.push({
      key: 'delivery',
      label: `Delivery: ${state.delivery === 'esim' ? 'eSIM' : 'Physical SIM'}`,
    });
  }
  const fields = state.where ?? [];
  const setFields = (where: DashboardState['where']) => {
    const { where: _where, ...rest } = state;
    onChange(where && where.length > 0 ? { ...rest, where } : rest);
  };
  const active = [
    ...chips.map((chip) => ({ ...chip, remove: () => onChange(withFilter(state, chip.key, '')) })),
    ...fields.map((filter, index) => {
      const { label, condition } = propertyFilterParts(leadType, filter, catalog);
      return {
        key: `field-${index}`,
        label: `${label} ${condition}`,
        remove: () => setFields(fields.filter((_, at) => at !== index)),
      };
    }),
  ];
  const clearAll = () => {
    const {
      source: _s,
      partner: _p,
      assignee: _a,
      payment: _pay,
      plan: _plan,
      delivery: _d,
      where: _w,
      ...rest
    } = state;
    onChange(rest);
  };
  const setType = (type: string) => {
    // A plan and a delivery belong to one type.
    const { delivery: _delivery, plan: _plan, ...rest } = state;
    onChange({ ...rest, type });
  };

  const layout =
    BAR_LAYOUT[options.types.length <= 1 ? 'none' : options.types.length === 2 ? 'few' : 'many'];

  return (
    <div
      role="search"
      aria-label="Dashboard filters"
      className="crm-insight-surface crm-insight-filter @container flex min-w-0 flex-col gap-2 p-2.5"
    >
      <div className={layout.row}>
        {options.types.length > 1 ? (
          <Segments
            label="Lead type"
            value={leadType ?? 'all'}
            options={[
              ...options.types.map((type) => ({ key: type, label: leadTypeLabel(type) })),
              { key: 'all', label: 'All' },
            ]}
            onChange={setType}
            className="justify-self-start"
          />
        ) : null}
        <div className={cn('flex max-w-full min-w-0 flex-wrap items-center gap-2', layout.period)}>
          <Segments
            label="Quick ranges"
            value={state.period}
            options={QUICK_PERIODS}
            onChange={setPeriod}
            className={cn('grow @[40rem]:grow-0', layout.quick)}
          />
          <Popover open={dateOpen} onOpenChange={setDateOpen}>
            <PopoverTrigger asChild>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-9 min-w-0 shrink grow gap-2 bg-card @[40rem]:grow-0"
              >
                <CalendarIcon className="size-4 text-muted-foreground" aria-hidden="true" />
                {QUICK_PERIODS.some((period) => period.key === state.period) ? null : (
                  <span className={cn('font-medium', layout.presetName)}>
                    {PERIOD_LABELS[state.period]}
                  </span>
                )}
                <span className="truncate text-muted-foreground tabular-nums">
                  {rangeLabel(state.from, state.to, today)}
                </span>
                <span className="sr-only">, change the period or choose a custom range</span>
                <ChevronDownIcon className="size-4 text-muted-foreground" aria-hidden="true" />
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-[min(94vw,46rem)] p-0">
              <div className="flex flex-col sm:flex-row">
                <div
                  role="group"
                  aria-label="Period"
                  className="flex flex-row flex-wrap gap-1 border-b p-2 sm:w-40 sm:flex-col sm:border-r sm:border-b-0"
                >
                  {PERIOD_KEYS.filter((key) => key !== 'custom').map((key) => (
                    <button
                      key={key}
                      type="button"
                      aria-pressed={state.period === key}
                      onClick={() => setPeriod(key)}
                      className={cn(
                        'rounded-md px-2.5 py-1.5 text-left text-sm transition-colors hover:bg-muted',
                        state.period === key && 'bg-accent font-medium text-accent-foreground',
                      )}
                    >
                      {PERIOD_LABELS[key]}
                    </button>
                  ))}
                </div>
                <div className="flex min-w-0 flex-1 flex-col gap-3 p-3">
                  <RangeCalendar
                    from={state.from}
                    to={state.to}
                    today={today}
                    onApply={(range) => {
                      setDateOpen(false);
                      onChange({
                        ...state,
                        period: 'custom',
                        ...range,
                        group: defaultGroup(range.from, range.to),
                      });
                    }}
                  />
                  <div className="flex items-center gap-2 border-t pt-3 text-sm">
                    <span className="text-muted-foreground">Compare with</span>
                    <Select
                      label="Compare with"
                      value={state.compare}
                      onChange={(value) => {
                        const compare = ANALYTICS_COMPARE_MODES.find((mode) => mode === value);
                        if (compare)
                          onChange({ ...state, compare: compare satisfies AnalyticsCompare });
                      }}
                      className="w-48"
                    >
                      {ANALYTICS_COMPARE_MODES.map((mode) => (
                        <option key={mode} value={mode}>
                          {COMPARE_LABELS[mode]}
                        </option>
                      ))}
                    </Select>
                  </div>
                </div>
              </div>
            </PopoverContent>
          </Popover>
        </div>
        <Popover open={filtersOpen} onOpenChange={setFiltersOpen}>
          <PopoverTrigger asChild>
            <Button type="button" variant="outline" size="sm" className="h-9 gap-2 bg-card">
              <ListFilterIcon className="size-4 text-muted-foreground" aria-hidden="true" />
              Filters
              {active.length > 0 ? (
                <span className="rounded-full bg-primary px-1.5 text-xs font-medium text-primary-foreground tabular-nums">
                  {active.length}
                </span>
              ) : null}
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-[min(92vw,30rem)]">
            <div className="flex flex-col gap-4">
              <div className="grid gap-3 sm:grid-cols-2">
                {options.sources.length > 0 || state.source ? (
                  <FilterField label="Source">
                    <Select
                      label="Source"
                      value={state.source ?? ''}
                      onChange={(value) => onChange(withFilter(state, 'source', value))}
                    >
                      <option value="">Any source</option>
                      {unique([...(state.source ? [state.source] : []), ...options.sources]).map(
                        (source) => (
                          <option key={source} value={source}>
                            {sourceLabel(source)}
                          </option>
                        ),
                      )}
                    </Select>
                  </FilterField>
                ) : null}
                {options.assignees || state.assignee ? (
                  <FilterField label="Assigned to">
                    <Select
                      label="Assigned to"
                      value={state.assignee ?? ''}
                      onChange={(value) => onChange(withFilter(state, 'assignee', value))}
                    >
                      <option value="">Anyone</option>
                      <option value="none">Unassigned</option>
                      {options.members.map((member) => (
                        <option key={member.actorId} value={member.actorId}>
                          {member.name}
                        </option>
                      ))}
                    </Select>
                  </FilterField>
                ) : null}
                {options.payments || state.payment ? (
                  <FilterField label="Payment status">
                    <Select
                      label="Payment status"
                      value={state.payment ?? ''}
                      onChange={(value) => onChange(withFilter(state, 'payment', value))}
                    >
                      <option value="">Any payment</option>
                      {Object.entries(PAYMENT_LABELS).map(([key, label]) => (
                        <option key={key} value={key}>
                          {label}
                        </option>
                      ))}
                    </Select>
                  </FilterField>
                ) : null}
                {options.plans.length > 0 ? (
                  <FilterField label="Plan">
                    <Select
                      label="Plan"
                      value={state.plan ?? ''}
                      onChange={(value) => onChange(withFilter(state, 'plan', value))}
                    >
                      <option value="">Any plan</option>
                      {options.plans.map((plan) => (
                        <option key={plan.id} value={plan.id}>
                          {plan.name}
                        </option>
                      ))}
                    </Select>
                  </FilterField>
                ) : null}
                {leadType === 'sim_order' ? (
                  <FilterField label="Delivery">
                    <Select
                      label="Delivery"
                      value={state.delivery ?? ''}
                      onChange={(value) => onChange(withFilter(state, 'delivery', value))}
                    >
                      <option value="">Any delivery</option>
                      <option value="esim">eSIM</option>
                      <option value="pickup">Physical SIM</option>
                    </Select>
                  </FilterField>
                ) : null}
              </div>
              <fieldset className="flex flex-col gap-2 border-t pt-3">
                <legend className="sr-only">Any other field</legend>
                <p aria-hidden="true" className="text-xs font-medium text-muted-foreground">
                  Or filter by any other field
                </p>
                <FieldFilterForm
                  catalog={catalog}
                  leadType={leadType}
                  types={summaryTypes}
                  filters={fields}
                  onChange={setFields}
                />
              </fieldset>
            </div>
          </PopoverContent>
        </Popover>
      </div>
      {active.length > 0 ? (
        <ul
          aria-label="Active filters"
          className="flex flex-wrap items-center gap-1.5 border-t pt-2.5"
        >
          {active.map((chip) => (
            <li
              key={chip.key}
              className="flex items-center gap-1 rounded-full border border-crm-chip-border bg-crm-chip py-0.5 pr-1 pl-2.5 text-xs text-crm-chip-foreground"
            >
              {chip.label}
              <button
                type="button"
                aria-label={`Remove ${chip.label}`}
                onClick={chip.remove}
                className="rounded-full p-0.5 hover:bg-card"
              >
                <XIcon className="size-3" aria-hidden="true" />
              </button>
            </li>
          ))}
          <li>
            <button
              type="button"
              onClick={clearAll}
              className="px-1 text-xs text-muted-foreground hover:text-foreground hover:underline"
            >
              Clear all
            </button>
          </li>
        </ul>
      ) : null}
    </div>
  );
}

function FilterField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <span aria-hidden="true" className="text-xs font-medium text-muted-foreground">
        {label}
      </span>
      {children}
    </div>
  );
}

function unique(values: readonly string[]): string[] {
  return [...new Set(values)];
}

type FilterKey = 'source' | 'partner' | 'assignee' | 'payment' | 'plan' | 'delivery';

function withFilter(state: DashboardState, key: FilterKey, value: string): DashboardState {
  const { [key]: _removed, ...rest } = state;
  return value === '' ? rest : { ...rest, [key]: value };
}

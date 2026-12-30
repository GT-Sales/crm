'use client';

import { useId, useState, type ReactNode } from 'react';
import {
  type AssignableMember,
  type FilterableLeadProperty,
  type LeadFieldOption,
} from '@gt-sales/contracts';
import { cn, Input } from '@gt-sales/ui';
import { CheckIcon, ChevronRightIcon, XIcon, type LucideIcon } from 'lucide-react';
import { memberName } from '../../lib/people';
import { Badge } from '../affect/badge-clean';

/**
 * The small controls the leads inbox's toolbar and menus are made of: the
 * type tabs and their counts, an applied filter's chip, a menu's checkbox
 * row, and how a new property filter's draft starts.
 */

/** Compact icon controls in the inbox header; their panels hold all view settings. */
// Icon-only at phone widths to keep search and filters together.
export const TOOLBAR_BUTTON =
  'relative h-8 w-8 shrink-0 gap-1.5 rounded-md p-0 sm:w-auto sm:px-2.5';
export const TOOLBAR_LABEL = 'hidden text-[13px] font-medium sm:inline';
export const TOOLBAR_ICON = 'size-3.5 text-muted-foreground';

export function TabButton({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick(): void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={cn(
        'inline-flex shrink-0 items-center gap-2 rounded-md border px-2.5 py-1.5 text-[13px] whitespace-nowrap outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset',
        active
          ? 'border-primary/30 bg-primary/10 font-medium text-foreground'
          : 'border-transparent text-muted-foreground hover:bg-accent hover:text-foreground',
      )}
    >
      {children}
    </button>
  );
}

export function Count({ value }: { value: number | undefined }) {
  if (value === undefined) return null;
  return <Badge count={value} max={Number.MAX_SAFE_INTEGER} />;
}

/** A choice option the site no longer offers for new values (it still finds old leads). */
function isRetired(option: LeadFieldOption): boolean {
  return 'hidden' in option && option.hidden === true;
}

/** The option a new filter starts on: the first one still offered. */
function firstOfferedOption(prop: FilterableLeadProperty): LeadFieldOption | undefined {
  return prop.options?.find((option) => !isRetired(option)) ?? prop.options?.[0];
}

export function defaultDraftValueFor(prop: FilterableLeadProperty | undefined): string {
  if (!prop) return '';
  if (prop.kind === 'choice') return firstOfferedOption(prop)?.value ?? '';
  if (prop.kind === 'yesNo') return 'true';
  return '';
}

export function defaultDraftMultiFor(prop: FilterableLeadProperty): string[] {
  const first = firstOfferedOption(prop);
  return first ? [first.value] : [];
}

/** A choice option as the filter offers it, a retired one marked. */
export function optionLabel(option: LeadFieldOption): string {
  return isRetired(option) ? `${option.label} (retired)` : option.label;
}

/**
 * One applied filter, "Field: value ×", in the CRM chip style. Its button
 * names the filter whole ("Remove filter Stage: New"), so two filters on one
 * property are told apart.
 */
export function ActiveFilterChip({
  label,
  value,
  onRemove,
}: {
  label: string;
  value: string;
  onRemove(): void;
}) {
  return (
    <span className="inline-flex h-6 max-w-full items-center gap-1 rounded-[4px] border border-crm-chip-border bg-crm-chip pr-0.5 pl-2 text-[12px] text-crm-chip-foreground">
      <span className="shrink-0 font-medium">{label}:</span>
      <span className="min-w-0 truncate">{value}</span>
      <button
        type="button"
        aria-label={`Remove filter ${label}: ${value}`}
        title={`Remove filter ${label}: ${value}`}
        className="grid size-5 shrink-0 place-items-center rounded-[3px] outline-none hover:bg-crm-chip-border/50 focus-visible:ring-2 focus-visible:ring-ring"
        onClick={onRemove}
      >
        <XIcon aria-hidden="true" className="size-3" />
      </button>
    </span>
  );
}

/** An assignee filter as the chip names it: `Me`, `Unassigned` or the member. */
export function assigneeFilterWords(value: string, members: readonly AssignableMember[]): string {
  if (value === 'me') return 'Me';
  if (value === 'none') return 'Unassigned';
  const member = members.find((entry) => entry.actorId === value);
  return member ? memberName(member) : 'A teammate';
}

/** One choice of a menu's list: a box, ticked or not, and its name. */
export function CheckRow({
  id,
  label,
  checked,
  disabled,
  onToggle,
}: {
  id: string;
  label: string;
  checked: boolean;
  disabled?: boolean;
  onToggle(): void;
}) {
  return (
    <button
      type="button"
      id={id}
      role="checkbox"
      aria-checked={checked}
      disabled={disabled}
      title={label}
      onClick={onToggle}
      className={cn(
        'flex min-h-8 w-full min-w-0 items-center gap-2 rounded-md px-2 text-left text-[13px] outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:pointer-events-none disabled:opacity-50 pointer-coarse:min-h-10',
        checked ? 'text-foreground' : 'text-muted-foreground',
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          'grid size-4 shrink-0 place-items-center rounded-[4px] border',
          checked ? 'border-primary bg-primary text-primary-foreground' : 'border-input',
        )}
      >
        {checked ? <CheckIcon className="size-3" /> : null}
      </span>
      <span className="truncate">{label}</span>
    </button>
  );
}

/**
 * A part of a menu behind its own row: the name, what is chosen inside, and
 * an arrow. Closed until pressed, so a long list never greets the viewer.
 */
export function MenuSection({
  icon: Icon,
  title,
  summary,
  children,
}: {
  icon: LucideIcon;
  title: string;
  summary: string;
  children: ReactNode;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? `${id}-body` : undefined}
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-summary`}
        onClick={() => setOpen((current) => !current)}
        className="flex min-h-9 w-full items-center gap-2.5 rounded-md px-2 text-left text-[13px] outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset pointer-coarse:min-h-10"
      >
        <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        <span id={`${id}-title`} className="shrink-0 font-medium">
          {title}
        </span>
        <span
          id={`${id}-summary`}
          className="ml-auto min-w-0 truncate text-xs text-muted-foreground"
        >
          {summary}
        </span>
        <ChevronRightIcon
          aria-hidden="true"
          className={cn(
            'size-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none',
            open && 'rotate-90',
          )}
        />
      </button>
      {open ? (
        <div id={`${id}-body`} role="group" aria-labelledby={`${id}-title`} className="pt-0.5 pb-2">
          {children}
        </div>
      ) : null}
    </div>
  );
}

/** How many choices a list may hold before it gets a field to find one. */
const FIND_FROM = 9;

/** The property columns to tick: the ticked first, and a field to find one in a long list. */
export function PropertyColumnList({
  properties,
  selected,
  max,
  onToggle,
}: {
  properties: readonly { key: string; label: string }[];
  selected: readonly string[];
  max: number;
  onToggle(key: string): void;
}) {
  const [find, setFind] = useState('');
  // The order the list opened with: a row never jumps away from the click that ticked it.
  const [first] = useState(selected);
  const wanted = find.trim().toLowerCase();
  const rows = [
    ...properties.filter((property) => first.includes(property.key)),
    ...properties.filter((property) => !first.includes(property.key)),
  ].filter((property) => property.label.toLowerCase().includes(wanted));
  const full = selected.length >= max;
  return (
    <>
      {properties.length >= FIND_FROM ? (
        <Input
          type="search"
          aria-label="Find a property"
          placeholder="Find a property…"
          value={find}
          onChange={(event) => setFind(event.target.value)}
          className="mb-1 h-8 text-base sm:text-[13px]"
        />
      ) : null}
      <div className="max-h-56 overflow-y-auto">
        {rows.map((property) => {
          const checked = selected.includes(property.key);
          return (
            <CheckRow
              key={property.key}
              id={`property-column-${property.key}`}
              label={property.label}
              checked={checked}
              disabled={!checked && full}
              onToggle={() => onToggle(property.key)}
            />
          );
        })}
        {rows.length === 0 ? (
          <p className="px-2 py-1.5 text-xs text-muted-foreground">No property has that name.</p>
        ) : null}
      </div>
      {full ? (
        <p className="px-2 pt-1 text-xs text-muted-foreground">
          {max} at most. Untick one to add another.
        </p>
      ) : null}
    </>
  );
}

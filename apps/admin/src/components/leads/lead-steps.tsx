'use client';

import { ChevronDownIcon, ChevronUpIcon } from 'lucide-react';

/** The list behind the open lead: the rows on screen, and where they sit in the whole list. */
export interface LeadListing {
  layout: 'table' | 'board';
  ids: readonly string[];
  /** Rows before the first one here; the board has no pages. */
  offset: number;
  total: number;
  page: number;
  pages: number;
}

export type LeadStep =
  | { kind: 'lead'; leadId: string }
  /** The neighbour is on another page of the table: its first or its last row. */
  | { kind: 'page'; page: number; edge: 'first' | 'last' };

export interface LeadSteps {
  /** The open lead's place in the list, from 1. */
  position: number;
  total: number;
  previous: LeadStep | undefined;
  next: LeadStep | undefined;
}

/** What comes before and after the open lead; `undefined` when the list on screen does not hold it. */
export function leadSteps(
  listing: LeadListing | undefined,
  leadId: string | undefined,
): LeadSteps | undefined {
  if (!listing || !leadId) return undefined;
  const index = listing.ids.indexOf(leadId);
  if (index < 0) return undefined;
  const before = listing.ids[index - 1];
  const after = listing.ids[index + 1];
  return {
    position: listing.offset + index + 1,
    total: Math.max(listing.total, listing.offset + listing.ids.length),
    previous: before
      ? { kind: 'lead', leadId: before }
      : listing.page > 1
        ? { kind: 'page', page: listing.page - 1, edge: 'last' }
        : undefined,
    next: after
      ? { kind: 'lead', leadId: after }
      : listing.page < listing.pages
        ? { kind: 'page', page: listing.page + 1, edge: 'first' }
        : undefined,
  };
}

const STEP_BUTTON =
  'grid size-8 place-items-center rounded-md text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-40 sm:size-7';

/**
 * Previous and Next in the lead panel's header, so staff work down the list
 * without closing the panel. Order is the list's own: the table's rows, page
 * after page, or the board's cards, column by column.
 */
export function LeadStepButtons({
  steps,
  onStep,
  onHover,
}: {
  steps: LeadSteps | undefined;
  onStep(step: LeadStep): void;
  /** The pointer rests on a button: its lead can be read ahead. */
  onHover(leadId: string): void;
}) {
  if (!steps) return null;
  const button = (step: LeadStep | undefined, label: string, Icon: typeof ChevronUpIcon) => (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={!step}
      className={STEP_BUTTON}
      onPointerEnter={() => {
        if (step?.kind === 'lead') onHover(step.leadId);
      }}
      onClick={() => {
        if (step) onStep(step);
      }}
    >
      <Icon aria-hidden="true" className="size-4" />
    </button>
  );
  return (
    <div role="group" aria-label="Move through the list" className="flex items-center">
      <span className="px-1.5 text-xs whitespace-nowrap text-muted-foreground tabular-nums">
        {steps.position} of {steps.total}
      </span>
      {button(steps.previous, 'Previous lead', ChevronUpIcon)}
      {button(steps.next, 'Next lead', ChevronDownIcon)}
    </div>
  );
}

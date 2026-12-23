'use client';

import Link from 'next/link';
import type { AnalyticsOpenAgeKey, AnalyticsResponse } from '@gt-sales/contracts';
import { cn } from '@gt-sales/ui';

import { numberFormat } from './charts';
import {
  ARRIVAL_BLOCK_HOURS,
  WEEKDAYS,
  flowLayout,
  hourLabel,
  treemap,
  type Arrivals,
  type FlowBar,
  type Outcome,
  type OutcomeKey,
  type OutcomeStage,
  type WinRates,
} from './insight-layout';

/**
 * The dashboard's lower charts. Each is a different shape because each answers
 * a different question. They are plain HTML with a little SVG, so their labels
 * are real text and their parts real links; none needs the charting library.
 */

export const wholePercent = new Intl.NumberFormat('en-CA', {
  style: 'percent',
  maximumFractionDigits: 0,
});

const OUTCOMES: Readonly<Record<OutcomeKey, { label: string; color: string }>> = {
  won: { label: 'Won', color: 'var(--crm-success)' },
  open: { label: 'Still open', color: 'var(--crm-warning)' },
  notSold: { label: 'Did not buy', color: 'var(--chart-5)' },
};

/** A step of the accent on the card's own colour: light for few, strong for many. */
function shade(strength: number): string {
  return `color-mix(in oklch, var(--chart-1) ${Math.round(strength * 100)}%, var(--card))`;
}

/** A ribbon between two bars, in a box 100 wide whose heights are pixels. */
function ribbon(from: FlowBar, to: FlowBar): string {
  const [a, b] = [from.y, from.y + from.height];
  const [c, d] = [to.y, to.y + to.height];
  return `M0,${a} C50,${a} 50,${c} 100,${c} L100,${d} C50,${d} 50,${b} 0,${b} Z`;
}

/**
 * Where the period's leads went: everything on the left, split into won, open
 * and not sold, then the stages behind each. A band's thickness is its leads.
 */
export function LeadFlow({
  outcomes,
  hrefOf,
}: {
  outcomes: readonly Outcome[];
  hrefOf: (stage: OutcomeStage) => string;
}) {
  const layout = flowLayout(outcomes);
  const all = outcomes.reduce((sum, outcome) => sum + outcome.total, 0);
  const place = (bar: FlowBar) => ({ top: bar.y, height: bar.height });
  const middle = (bar: FlowBar) => ({ top: bar.y + bar.height / 2 });
  return (
    <div
      className="relative [--flow-leaf:64%] [--flow-mid:26%] sm:[--flow-leaf:70%] sm:[--flow-mid:34%]"
      style={{ height: layout.height }}
    >
      <svg
        aria-hidden="true"
        viewBox={`0 0 100 ${layout.height}`}
        preserveAspectRatio="none"
        className="absolute top-0 left-2.5 h-full w-[calc(var(--flow-mid)-0.625rem)]"
      >
        {layout.groups.map((group) => (
          <path
            key={group.outcome.key}
            d={ribbon(group.from, group.bar)}
            fill={OUTCOMES[group.outcome.key].color}
            fillOpacity={0.2}
          />
        ))}
      </svg>
      <svg
        aria-hidden="true"
        viewBox={`0 0 100 ${layout.height}`}
        preserveAspectRatio="none"
        className="absolute top-0 left-[calc(var(--flow-mid)+0.625rem)] h-full w-[calc(var(--flow-leaf)-var(--flow-mid)-0.625rem)]"
      >
        {layout.groups.flatMap((group) =>
          group.leaves.map((leaf) => (
            <path
              key={leaf.stage.key}
              d={ribbon(leaf.from, leaf.bar)}
              fill={OUTCOMES[group.outcome.key].color}
              fillOpacity={0.2}
            />
          )),
        )}
      </svg>

      <span
        aria-hidden="true"
        className="absolute left-0 w-2.5 rounded-sm bg-foreground"
        style={place(layout.source)}
      />
      <p
        className="absolute left-5 -translate-y-1/2 text-sm leading-tight"
        style={middle(layout.source)}
      >
        <span className="block text-xl font-semibold tabular-nums">{numberFormat.format(all)}</span>
        <span className="text-xs text-muted-foreground">{all === 1 ? 'lead' : 'leads'}</span>
      </p>

      <ul aria-label="Where leads end up">
        {layout.groups.map((group) => {
          const { label, color } = OUTCOMES[group.outcome.key];
          return (
            <li key={group.outcome.key}>
              <span
                aria-hidden="true"
                className="absolute left-[var(--flow-mid)] w-2.5 rounded-sm"
                style={{ ...place(group.bar), background: color }}
              />
              <p
                className="absolute left-[calc(var(--flow-mid)+1.125rem)] -translate-y-1/2 leading-tight"
                style={middle(group.bar)}
              >
                <span className="block text-xs font-medium sm:text-sm">{label}</span>
                <span className="text-xs whitespace-nowrap text-foreground/75 tabular-nums">
                  {numberFormat.format(group.outcome.total)} ·{' '}
                  {wholePercent.format(group.outcome.total / all)}
                </span>
              </p>
              {group.leaves.length > 0 ? (
                <ul aria-label={`${label}, by stage`}>
                  {group.leaves.map(({ stage, bar, slot }) => (
                    <li key={stage.key}>
                      <span
                        aria-hidden="true"
                        className="absolute left-[var(--flow-leaf)] w-2 rounded-sm"
                        style={{ ...place(bar), background: color }}
                      />
                      <Link
                        href={hrefOf(stage)}
                        style={place(slot)}
                        className="absolute right-0 left-[calc(var(--flow-leaf)+0.75rem)] flex items-center gap-2 rounded-md px-1.5 text-xs leading-tight transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring sm:text-sm"
                      >
                        <span className="font-medium tabular-nums">
                          {numberFormat.format(stage.total)}
                        </span>
                        <span className="min-w-0 text-muted-foreground">{stage.label}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Weekday by time of day, darker where more leads arrive. */
export function ArrivalsHeatmap({ arrivals }: { arrivals: Arrivals }) {
  const blocks = arrivals.rows[0]?.length ?? 0;
  return (
    <div className="flex flex-col gap-3">
      <table className="w-full table-fixed border-separate border-spacing-[3px] text-xs">
        <caption className="sr-only">New leads by weekday and time of day, Toronto time</caption>
        <thead>
          <tr>
            <th scope="col" className="w-9 bg-card font-normal">
              <span className="sr-only">Weekday</span>
            </th>
            {Array.from({ length: blocks }, (_, block) => (
              <th
                key={block}
                scope="col"
                className="overflow-visible bg-card text-left font-normal whitespace-nowrap text-muted-foreground"
              >
                {/* Every third is written out, so the hours stay readable on a phone. */}
                <span className={cn(block % 3 !== 0 && 'sr-only')}>
                  {hourLabel(block * ARRIVAL_BLOCK_HOURS)}
                </span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {arrivals.rows.map((row, day) => (
            <tr key={WEEKDAYS[day]} className="hover:bg-transparent!">
              <th scope="row" className="text-left font-normal text-muted-foreground">
                <span aria-hidden="true">{WEEKDAYS[day]?.slice(0, 3)}</span>
                <span className="sr-only">{WEEKDAYS[day]}</span>
              </th>
              {row.map((total, block) => (
                <td
                  key={block}
                  title={`${WEEKDAYS[day]}, ${hourLabel(block * ARRIVAL_BLOCK_HOURS)} to ${hourLabel((block + 1) * ARRIVAL_BLOCK_HOURS)}: ${numberFormat.format(total)} ${total === 1 ? 'lead' : 'leads'}`}
                  className="h-7 rounded-[4px] p-0 ring-inset hover:ring-2 hover:ring-foreground/50"
                  style={{
                    background:
                      total === 0 ? 'var(--muted)' : shade(0.14 + 0.86 * (total / arrivals.max)),
                  }}
                >
                  <span className="sr-only">{total}</span>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <p
        aria-hidden="true"
        className="flex items-center justify-end gap-1.5 text-xs text-muted-foreground"
      >
        Fewer
        {[0.14, 0.4, 0.7, 1].map((strength) => (
          <span
            key={strength}
            className="size-3 rounded-[3px]"
            style={{ background: shade(strength) }}
          />
        ))}
        More ({numberFormat.format(arrivals.max)})
      </p>
    </div>
  );
}

const AGE_LABELS: Readonly<Record<AnalyticsOpenAgeKey, { label: string; color: string }>> = {
  under_1: { label: 'Under 1', color: 'var(--chart-1)' },
  '1_2': { label: '1–2', color: 'var(--chart-1)' },
  '3_6': { label: '3–6', color: 'var(--chart-1)' },
  '7_13': { label: '7–13', color: 'var(--crm-warning)' },
  '14_29': { label: '14–29', color: 'var(--crm-warning)' },
  over_30: { label: '30+', color: 'var(--crm-danger)' },
};

/** Standing columns: open leads by the days since they arrived, warmer as they age. */
export function OpenAgeColumns({ buckets }: { buckets: AnalyticsResponse['openAge'] }) {
  const max = Math.max(1, ...buckets.map((bucket) => bucket.total));
  return (
    <div>
      <ul
        aria-label="Open leads by days waiting"
        className="flex h-44 items-stretch gap-2 border-b sm:gap-4"
      >
        {buckets.map((bucket) => {
          const { label, color } = AGE_LABELS[bucket.key];
          return (
            <li
              key={bucket.key}
              title={`${label} days: ${numberFormat.format(bucket.total)}`}
              className="flex min-w-0 flex-1 flex-col items-center justify-end gap-1"
            >
              <span className="sr-only">{label} days: </span>
              <span className="text-sm font-medium tabular-nums">
                {numberFormat.format(bucket.total)}
              </span>
              <span
                aria-hidden="true"
                className="w-full max-w-14 shrink-0 rounded-t-[4px]"
                style={{
                  height: `${bucket.total === 0 ? 0 : Math.max(2, (bucket.total / max) * 82)}%`,
                  background: color,
                }}
              />
            </li>
          );
        })}
      </ul>
      <div
        aria-hidden="true"
        className="mt-1.5 flex gap-2 text-center text-xs text-muted-foreground sm:gap-4"
      >
        {buckets.map((bucket) => (
          <span key={bucket.key} className="min-w-0 flex-1">
            {AGE_LABELS[bucket.key].label}
          </span>
        ))}
      </div>
      <p aria-hidden="true" className="mt-1 text-center text-xs text-muted-foreground">
        Days since the lead arrived
      </p>
    </div>
  );
}

/** As many cities as leave each tile room for its name. */
const SHOWN_CITIES = 8;

/** Cities as tiles: the tile's size is its leads, its shade the share that is won. */
export function CityTiles({ cities }: { cities: AnalyticsResponse['cities'] }) {
  const shown = cities.slice(0, SHOWN_CITIES);
  const tiles = treemap(shown, 2);
  const rate = (city: { total: number; won: number }) => city.won / city.total;
  const best = Math.max(0, ...shown.map(rate));
  return (
    <div className="flex flex-col gap-3">
      <ul aria-label="Leads by city" className="relative h-72">
        {tiles.map(({ item, x, y, width, height }) => {
          // A tile too small for both lines keeps the name; the rest is in its title.
          const roomy = width >= 14 && height >= 20;
          return (
            <li
              key={item.key}
              title={`${item.key}: ${numberFormat.format(item.total)} leads, ${numberFormat.format(item.won)} won (${wholePercent.format(rate(item))})`}
              className="absolute p-px"
              style={{ left: `${x}%`, top: `${y}%`, width: `${width}%`, height: `${height}%` }}
            >
              <span
                className="flex size-full flex-col overflow-hidden rounded-[5px] p-1 text-xs leading-tight sm:p-2"
                // Kept to the lighter half of the scale, so the text on it stays readable.
                style={{
                  background: best === 0 ? shade(0.14) : shade(0.08 + 0.42 * (rate(item) / best)),
                }}
              >
                <span className="line-clamp-2 font-medium">{item.key}</span>
                <span className={cn('tabular-nums', !roomy && 'sr-only')}>
                  <span className="sr-only">, </span>
                  {numberFormat.format(item.total)}
                  <span className="sr-only"> leads</span>
                  {best > 0 ? (
                    <>
                      {' '}
                      · {wholePercent.format(rate(item))}
                      <span className="sr-only"> won</span>
                    </>
                  ) : null}
                </span>
              </span>
            </li>
          );
        })}
      </ul>
      {best > 0 ? (
        <p
          aria-hidden="true"
          className="flex flex-wrap items-center justify-end gap-x-4 gap-y-1 text-xs text-muted-foreground"
        >
          <span>Bigger tile: more leads</span>
          <span className="flex items-center gap-1.5">
            Stronger colour: higher win rate
            {[0.08, 0.29, 0.5].map((strength) => (
              <span
                key={strength}
                className="size-3 rounded-[3px]"
                style={{ background: shade(strength) }}
              />
            ))}
          </span>
        </p>
      ) : null}
    </div>
  );
}

/** Each source's win rate as a dot on one scale, against the average of them all. */
export function WinRateDots({ rates }: { rates: WinRates }) {
  const at = (rate: number) => `${(rate / rates.max) * 100}%`;
  return (
    <div className="flex flex-col gap-3">
      <ul aria-label="Win rate by source" className="flex flex-col gap-4">
        {rates.rows.map((row) => {
          const low = Math.min(row.rate, rates.average);
          const high = Math.max(row.rate, rates.average);
          const better = row.rate >= rates.average;
          return (
            <li key={row.key}>
              <p className="flex items-baseline justify-between gap-3 text-sm">
                <span className="min-w-0 truncate">{row.label}</span>
                <span className="shrink-0 tabular-nums">
                  <span className="font-medium">{wholePercent.format(row.rate)}</span>{' '}
                  <span className="text-xs text-muted-foreground">
                    {numberFormat.format(row.won)} of {numberFormat.format(row.total)}
                  </span>
                </span>
              </p>
              <span aria-hidden="true" className="relative mx-1.5 mt-1 block h-4">
                <span className="absolute inset-x-0 top-1/2 h-px bg-border" />
                <span
                  className="absolute top-1/2 h-0.5 -translate-y-1/2"
                  style={{
                    left: at(low),
                    width: at(high - low),
                    background: better ? 'var(--chart-1)' : 'var(--chart-5)',
                  }}
                />
                <span
                  className="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-foreground"
                  style={{ left: at(rates.average) }}
                />
                <span
                  className="absolute top-1/2 size-3 -translate-1/2 rounded-full ring-2 ring-card"
                  style={{
                    left: at(row.rate),
                    background: better ? 'var(--chart-1)' : 'var(--chart-5)',
                  }}
                />
              </span>
            </li>
          );
        })}
      </ul>
      <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
        <span aria-hidden="true" className="h-3 w-0.5 bg-foreground" />
        Average {wholePercent.format(rates.average)}
        {rates.skipped > 0
          ? ` · ${rates.skipped} ${rates.skipped === 1 ? 'source' : 'sources'} with under 5 leads left out`
          : null}
      </p>
    </div>
  );
}

/** One bar cut into its parts, each named under it (eSIM against physical SIM, response speed). */
export function SplitBar({
  label,
  parts,
}: {
  label: string;
  parts: readonly { key: string; label: string; total: number; color: string }[];
}) {
  const shown = parts.filter((part) => part.total > 0);
  const total = shown.reduce((sum, part) => sum + part.total, 0);
  return (
    <div className="flex flex-col gap-2.5">
      <span aria-hidden="true" className="flex h-5 gap-0.5 overflow-hidden rounded-[5px]">
        {shown.map((part) => (
          <span key={part.key} style={{ flexGrow: part.total, background: part.color }} />
        ))}
      </span>
      <ul aria-label={label} className="flex flex-wrap gap-x-5 gap-y-1.5 text-sm">
        {shown.map((part) => (
          <li key={part.key} className="flex items-center gap-2">
            <span
              aria-hidden="true"
              className="size-2.5 rounded-sm"
              style={{ background: part.color }}
            />
            <span className="text-muted-foreground">{part.label}</span>
            <span className="font-medium tabular-nums">{numberFormat.format(part.total)}</span>
            <span className="text-xs text-muted-foreground tabular-nums">
              {wholePercent.format(part.total / total)}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

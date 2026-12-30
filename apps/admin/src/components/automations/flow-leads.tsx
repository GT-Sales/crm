'use client';

import { useMemo, type JSX } from 'react';
import type { FlowLeadCounts, FlowLeadCountsResponse } from '@gt-sales/contracts';
import { cn } from '@gt-sales/ui';

import { getAutomationLeadCounts } from '../../lib/api';
import { useResource } from '../../lib/use-resource';
import { plural } from './campaign-words';
import { useAutomationSite } from './use-site';

/** How many leads each automation holds now, and how many came in each day. */
export function useLeadCounts(workspaceSlug: string) {
  const { accessToken, workspaceId } = useAutomationSite(workspaceSlug);
  const load = useMemo(
    () =>
      accessToken && workspaceId
        ? () => getAutomationLeadCounts(accessToken, workspaceId)
        : undefined,
    [accessToken, workspaceId],
  );
  return useResource(load);
}

export const leadCountsOf = (
  counts: FlowLeadCountsResponse | undefined,
  key: string,
): FlowLeadCounts | undefined => counts?.flows.find((flow) => flow.key === key);

const today = (flow: FlowLeadCounts): number => flow.cameIn.at(-1) ?? 0;

/** The most leads one automation took in on one day: the full height of every bar on the page. */
export const busiestDay = (counts: FlowLeadCountsResponse | undefined): number =>
  Math.max(0, ...(counts?.flows ?? []).flatMap((flow) => flow.cameIn));

/** `2026-12-28` as `Dec 28`; the day is the site's own, so no time zone moves it. */
const dayLabel = (day: string): string =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });

/** `America/St_Johns` as `St Johns`. */
export const zoneCity = (timeZone: string): string =>
  (timeZone.split('/').at(-1) ?? timeZone).replaceAll('_', ' ');

/** A bar's height in percent of the fullest; a day with leads never looks empty. */
const height = (count: number, most: number): string =>
  count === 0 || most === 0 ? '0%' : `${Math.max(8, Math.round((count / most) * 100))}%`;

/**
 * The last days as small bars, for a list. Every automation on a page is drawn
 * to the same scale (`most`), so a taller bar is always more leads.
 */
export function DayBars({
  days,
  cameIn,
  most,
}: {
  days: readonly string[];
  cameIn: readonly number[];
  most: number;
}): JSX.Element {
  return (
    <span
      role="img"
      aria-label={`Leads that came in each day, ${dayLabel(days[0] ?? '')} to today: ${cameIn.join(', ')}`}
      className="inline-flex h-6 items-end"
    >
      {cameIn.map((count, index) => (
        <span
          key={days[index]}
          title={`${dayLabel(days[index] ?? '')}: ${plural(count, 'lead')}`}
          className="flex h-full w-2 items-end border-b px-px"
        >
          <span
            className="w-full rounded-t-[2px] bg-(--chart-1)"
            style={{ height: height(count, most) }}
          />
        </span>
      ))}
    </span>
  );
}

/** The counts of one automation in one line of the list; nothing when there is nothing to say. */
export function LeadCountsLine({
  counts,
  flowKey,
  most,
}: {
  counts: FlowLeadCountsResponse | undefined;
  flowKey: string;
  most: number;
}): JSX.Element | null {
  const flow = leadCountsOf(counts, flowKey);
  if (!counts || !flow || (flow.inside === 0 && flow.total === 0)) return null;
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
      <span>
        <strong className="font-semibold text-foreground">{plural(flow.inside, 'lead')}</strong> in
        it now
      </span>
      <span>
        <strong className="font-semibold text-foreground">{today(flow).toLocaleString()}</strong>{' '}
        came in today
      </span>
      <span className="inline-flex items-center gap-2">
        <span>
          <strong className="font-semibold text-foreground">{flow.total.toLocaleString()}</strong>{' '}
          in {counts.days.length} days
        </span>
        <DayBars days={counts.days} cameIn={flow.cameIn} most={most} />
      </span>
    </div>
  );
}

/** What became of the leads that came in, in words; only what happened to someone. */
export function outcomeWords(outcomes: FlowLeadCounts['outcomes']): string[] {
  const words: readonly (readonly [number, string])[] = [
    [outcomes.inside, 'still in it'],
    [outcomes.finished, 'finished'],
    [outcomes.nothingDone, 'finished, but nothing was sent or done'],
    [outcomes.leftEarly, 'left early, for example after a reply'],
    [outcomes.switchedOff, 'taken out when it was turned off'],
    [outcomes.failed, 'stopped by an error'],
  ];
  return words.flatMap(([count, text]) => (count > 0 ? [`${count.toLocaleString()} ${text}`] : []));
}

function Figure({
  label,
  value,
  note,
}: {
  label: string;
  value: number;
  note?: string | undefined;
}): JSX.Element {
  return (
    <div>
      <dt className="text-[13px] text-muted-foreground">{label}</dt>
      <dd className="text-2xl font-semibold tracking-tight">{value.toLocaleString()}</dd>
      {note ? <dd className="text-xs text-muted-foreground">{note}</dd> : null}
    </div>
  );
}

/** One automation's leads: in it now, in today, and each of the last days with its number. */
export function FlowLeadsPanel({
  counts,
  flowKey,
}: {
  counts: FlowLeadCountsResponse | undefined;
  flowKey: string;
}): JSX.Element | null {
  const flow = leadCountsOf(counts, flowKey);
  if (!counts || !flow) return null;
  const { days } = counts;
  const most = Math.max(0, ...flow.cameIn);
  const outcomes = outcomeWords(flow.outcomes);
  const entries = flow.cameIn.reduce((sum, count) => sum + count, 0);
  return (
    <section
      aria-label="Leads"
      className="crm-automation-list grid gap-x-10 gap-y-5 rounded-xl border bg-card p-4 lg:grid-cols-[auto_minmax(0,1fr)]"
    >
      <dl className="grid grid-cols-3 content-start gap-x-6 gap-y-3 lg:grid-cols-1">
        <Figure
          label="In it now"
          value={flow.inside}
          note={
            flow.startingLater > 0
              ? `and ${flow.startingLater.toLocaleString()} starting later`
              : undefined
          }
        />
        <Figure label="Came in today" value={today(flow)} />
        <Figure label={`In ${days.length} days`} value={flow.total} />
      </dl>
      <div className="min-w-0">
        <h2 className="text-[13px] font-medium">Leads that came in each day</h2>
        {flow.total === 0 ? (
          <p className="mt-2 text-[13px] text-muted-foreground">
            None in the last {days.length} days.
          </p>
        ) : (
          <ol className="mt-2 grid grid-cols-14 text-center text-[11px] tabular-nums">
            {flow.cameIn.map((count, index) => {
              const day = days[index] ?? '';
              const last = index === days.length - 1;
              const month = index === 0 || day.endsWith('-01');
              return (
                <li key={day} className="group min-w-0">
                  <span className="sr-only">
                    {last ? 'Today' : dayLabel(day)}: {plural(count, 'lead')}
                  </span>
                  <span
                    aria-hidden="true"
                    className="flex h-24 flex-col items-center justify-end border-b group-hover:bg-muted/50"
                  >
                    <span
                      className={cn(
                        'leading-4',
                        count === 0 ? 'text-muted-foreground' : 'font-semibold',
                      )}
                    >
                      {count.toLocaleString()}
                    </span>
                    <span
                      className="w-3/5 max-w-6 shrink-0 rounded-t-[4px] bg-(--chart-1)"
                      style={{ height: `calc((100% - 1rem) * ${most ? count / most : 0})` }}
                    />
                  </span>
                  <span
                    aria-hidden="true"
                    className={cn(
                      'block pt-1 leading-4 whitespace-nowrap',
                      last ? 'font-semibold' : 'text-muted-foreground',
                    )}
                  >
                    {Number(day.slice(-2))}
                    <span className="block">
                      {last ? 'Today' : month ? dayLabel(day).replace(/[\d\s]+/g, '') : ''}
                    </span>
                  </span>
                </li>
              );
            })}
          </ol>
        )}
        {outcomes.length > 0 ? (
          <p className="mt-3 text-[13px]">
            <span className="text-muted-foreground">
              Of the {plural(flow.total, 'lead')} in {days.length} days:
            </span>{' '}
            {outcomes.join(' · ')}
          </p>
        ) : null}
        <p className="mt-1 text-xs text-muted-foreground">
          Days follow {zoneCity(counts.timeZone)} time.
          {entries > flow.total ? ' A lead that came in on two days counts on both.' : ''}
        </p>
      </div>
    </section>
  );
}

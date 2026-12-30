'use client';

import Link from 'next/link';
import { useEffect, useState, type ReactNode } from 'react';
import { Button, cn, Input } from '@gt-sales/ui';
import { ArrowUpRightIcon, ChevronLeftIcon, ChevronRightIcon } from 'lucide-react';
import {
  leadStageLabel,
  leadTypeLabel,
  type DailyReportActivity,
  type DailyReportSession,
  type DailyReportStatus,
  type DailyReportTotals,
} from '@gt-sales/contracts';

import { addDays, torontoDay } from '../../lib/dates';
import { describeError } from '../../lib/error-text';
import type { Resource } from '../../lib/use-resource';

const REPORT_ZONE = 'America/Toronto';
const timeLabel = new Intl.DateTimeFormat(undefined, {
  timeZone: REPORT_ZONE,
  hour: 'numeric',
  minute: '2-digit',
});
const dateLabel = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' });

export const reportTime = (at: string) => timeLabel.format(new Date(at));
export const reportDay = (date: string) => dateLabel.format(new Date(`${date}T12:00:00Z`));

export function reportDuration(seconds: number, withSeconds = false) {
  const hours = Math.floor(seconds / 3600);
  const minutes = String(Math.floor(seconds / 60) % 60).padStart(2, '0');
  if (withSeconds) return `${hours}:${minutes}:${String(seconds % 60).padStart(2, '0')}`;
  if (seconds < 60) return `${seconds}s`;
  return `${hours}h ${minutes}m`;
}

const statuses: Record<DailyReportStatus, { label: string; style: string }> = {
  working: { label: 'Working', style: 'bg-sky-500/10 text-sky-800 dark:text-sky-300' },
  submitted: {
    label: 'Submitted',
    style: 'bg-emerald-500/10 text-emerald-800 dark:text-emerald-300',
  },
  missing: { label: 'Not checked in', style: 'bg-muted text-muted-foreground' },
  overdue: {
    label: 'Checkout overdue',
    style: 'bg-amber-500/10 text-amber-900 dark:text-amber-300',
  },
};

export function reportStatusLabel(status: DailyReportStatus) {
  return statuses[status].label;
}

export function ReportStatus({ status }: { status: DailyReportStatus }) {
  const { label, style } = statuses[status];
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium',
        style,
      )}
    >
      <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-current" />
      {label}
    </span>
  );
}

export function DateControl({
  date,
  today,
  onChange,
}: {
  date: string;
  today: string;
  onChange(date: string): void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <Button
        type="button"
        variant="outline"
        size="icon"
        className="size-8"
        aria-label="Previous day"
        onClick={() => onChange(addDays(date, -1))}
      >
        <ChevronLeftIcon />
      </Button>
      <Input
        type="date"
        aria-label="Report date"
        value={date}
        max={today}
        onChange={(event) => {
          if (event.target.value && event.target.value <= today) onChange(event.target.value);
        }}
        className="h-8 w-36"
      />
      <Button
        type="button"
        variant="outline"
        size="icon"
        className="size-8"
        aria-label="Next day"
        disabled={date >= today}
        onClick={() => onChange(addDays(date, 1))}
      >
        <ChevronRightIcon />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={() => onChange(today)}
        disabled={date === today}
      >
        Today
      </Button>
    </div>
  );
}

export function ReportMetrics({
  items,
  className,
}: {
  items: readonly (readonly [string, ReactNode])[];
  className?: string;
}) {
  return (
    <dl
      className={cn(
        'grid min-h-min grid-cols-2 overflow-hidden rounded-xl border bg-card text-card-foreground sm:grid-cols-4',
        className,
      )}
    >
      {items.map(([label, value], index) => (
        <div
          key={label}
          className={cn(
            'min-w-0 px-4 py-3 [&:nth-child(2n)]:border-l sm:[&:not(:first-child)]:border-l',
            index > 1 && 'border-t sm:border-t-0',
          )}
        >
          <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
          <dd className="mt-1 text-xl font-semibold tabular-nums tracking-tight">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function LiveDuration({ seconds }: { seconds: number }) {
  const [elapsed, setElapsed] = useState(seconds);
  useEffect(() => {
    const receivedAt = Date.now();
    const tick = window.setInterval(
      () => setElapsed(seconds + Math.floor((Date.now() - receivedAt) / 1000)),
      1000,
    );
    return () => window.clearInterval(tick);
  }, [seconds]);
  return <span>{reportDuration(elapsed, true)}</span>;
}

export function reportAccessLost(reason: string | undefined): boolean {
  return (
    reason !== undefined &&
    [
      'missing_session',
      'invalid_session',
      'mfa_required',
      'permission_denied',
      'membership_missing',
      'membership_pending',
      'membership_revoked',
    ].includes(reason)
  );
}

export function ReportLoadError({
  resource,
  action,
}: {
  resource: Resource<unknown>;
  action: string;
}) {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-card p-3 text-sm"
    >
      <span>{describeError(resource.failure, action)}</span>
      <Button type="button" variant="outline" size="sm" onClick={() => void resource.reload()}>
        Retry
      </Button>
    </div>
  );
}

export function useReportRefresh(reload: () => Promise<void>, enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    const refresh = () => {
      if (document.visibilityState === 'visible') void reload();
    };
    const timer = window.setInterval(refresh, 30_000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [enabled, reload]);
}

const activityLabels: Record<DailyReportActivity['kind'], string> = {
  stage_move: 'Moved lead',
  lead_created: 'Created lead',
  lead_updated: 'Updated lead',
  note: 'Added a note',
  assignment: 'Changed assignment',
  task_created: 'Created a follow-up',
  task_completed: 'Completed a follow-up',
  task_updated: 'Updated a follow-up',
  email: 'Queued an email',
  call: 'Logged a call',
  document: 'Reviewed a document',
  lead_archived: 'Archived lead',
  lead_restored: 'Restored lead',
  change_request: 'Reviewed a change request',
};

function stageDescription(transition: NonNullable<DailyReportActivity['transition']>) {
  return `${leadStageLabel(transition.leadType, transition.from)} → ${leadStageLabel(transition.leadType, transition.to)}`;
}

export function StageBreakdown({ stages }: { stages: DailyReportTotals['stages'] }) {
  if (!stages.length)
    return <p className="text-sm text-muted-foreground">No stage moves recorded.</p>;
  return (
    <ul className="divide-y rounded-lg border">
      {stages.map((stage) => (
        <li
          key={JSON.stringify([stage.leadType, stage.from, stage.to])}
          className="flex items-center justify-between gap-3 px-3 py-2 text-sm"
        >
          <div className="min-w-0">
            <span className="block font-medium">{stageDescription(stage)}</span>
            <span className="text-xs text-muted-foreground">{leadTypeLabel(stage.leadType)}</span>
          </div>
          <span className="rounded bg-muted px-2 py-0.5 text-xs font-medium tabular-nums">
            {stage.count}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function ActivityTimeline({
  activity,
  workspaceSlug,
}: {
  activity: DailyReportActivity[];
  workspaceSlug: string;
}) {
  const [limit, setLimit] = useState(12);
  if (!activity.length)
    return (
      <p className="text-sm text-muted-foreground">No CRM activity recorded for this session.</p>
    );
  return (
    <div>
      <ol className="divide-y rounded-lg border">
        {activity.slice(0, limit).map((item) => (
          <li
            key={item.id}
            className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 px-3 py-2.5 text-sm"
          >
            <div className="min-w-0 flex-1">
              <p className="font-medium">{activityLabels[item.kind]}</p>
              {item.transition ? (
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {stageDescription(item.transition)}
                </p>
              ) : null}
              {item.leadId ? (
                <Link
                  className="inline-flex items-center gap-1 text-xs text-muted-foreground underline-offset-2 hover:underline"
                  href={`/w/${encodeURIComponent(workspaceSlug)}/leads/${item.leadId}`}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={`Open lead ${item.leadId.slice(0, 8)} in a new tab`}
                >
                  Lead {item.leadId.slice(0, 8)} <ArrowUpRightIcon className="size-3" aria-hidden />
                </Link>
              ) : null}
            </div>
            <time
              dateTime={item.at}
              title={`${reportDay(torontoDay(new Date(item.at)))} · Toronto`}
              className="shrink-0 text-xs tabular-nums text-muted-foreground"
            >
              {reportTime(item.at)}
            </time>
          </li>
        ))}
      </ol>
      {limit < activity.length ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="mt-1"
          onClick={() => setLimit(limit + 12)}
        >
          Show more activity ({activity.length - limit})
        </Button>
      ) : null}
    </div>
  );
}

export function SessionDetails({
  session,
  workspaceSlug,
}: {
  session: DailyReportSession;
  workspaceSlug: string;
}) {
  const { totals } = session;
  return (
    <div className="grid gap-4">
      <p className="flex flex-wrap gap-x-2 gap-y-1 text-sm text-muted-foreground">
        <span>
          {reportTime(session.checkedInAt)} →{' '}
          {session.checkedOutAt ? reportTime(session.checkedOutAt) : 'Now'}
        </span>
        <span>· {reportDuration(session.durationSeconds)}</span>
      </p>
      <ReportMetrics
        items={[
          ['Leads worked', totals.leadsWorked],
          ['Stage moves', totals.stageMoves],
          ['Follow-ups completed', totals.tasksCompleted],
          ['Total actions', totals.actions],
        ]}
      />
      <p className="text-sm text-muted-foreground">
        {[
          [totals.leadsCreated, 'lead created', 'leads created'],
          [totals.leadUpdates, 'lead update', 'lead updates'],
          [totals.notes, 'note', 'notes'],
          [totals.tasksCreated, 'follow-up created', 'follow-ups created'],
          [totals.emails, 'email queued', 'emails queued'],
          [totals.calls, 'call logged', 'calls logged'],
        ]
          .map(([count, singular, plural]) => `${count} ${count === 1 ? singular : plural}`)
          .join(' · ')}
      </p>
      {session.checkedOutAt && session.notes ? (
        <dl className="grid gap-3 rounded-lg border bg-muted/30 p-3 text-sm">
          <div>
            <dt className="font-medium">Challenges</dt>
            <dd className="mt-1 whitespace-pre-wrap break-words text-muted-foreground">
              {session.notes.challenges || 'No challenges added.'}
            </dd>
          </div>
          <div>
            <dt className="font-medium">Next steps</dt>
            <dd className="mt-1 whitespace-pre-wrap break-words text-muted-foreground">
              {session.notes.nextSteps || 'No next steps added.'}
            </dd>
          </div>
        </dl>
      ) : null}
      <section className="grid gap-2">
        <h3 className="text-sm font-semibold">Stage breakdown</h3>
        <StageBreakdown stages={totals.stages} />
      </section>
      <section className="grid gap-2">
        <h3 className="text-sm font-semibold">Activity</h3>
        <ActivityTimeline activity={session.activity} workspaceSlug={workspaceSlug} />
      </section>
    </div>
  );
}

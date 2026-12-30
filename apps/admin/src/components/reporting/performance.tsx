'use client';
import Link from 'next/link';
import { useCallback, useMemo, useState } from 'react';
import { TrophyIcon, ArrowUpRightIcon, TargetIcon } from 'lucide-react';
import type {
  AgentGoal,
  CommissionTerms,
  LeaderboardEntry,
  LeaderboardPeriod,
} from '@gt-sales/contracts';
import { Button, cn } from '@gt-sales/ui';
import { dailyReportsClient } from '../../lib/api';
import { errorReason, useResource } from '../../lib/use-resource';
import { StaffAvatar } from '../staff-photos';
import { ReportLoadError, reportDay, useReportRefresh } from './report-elements';

export type PerformanceProps = {
  workspaceId: string;
  workspaceSlug: string;
  api: ReturnType<typeof dailyReportsClient>;
};
const cad = new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD' });
export const money = (minor: number) => cad.format(minor / 100);
export const models: Record<CommissionTerms['model'], string> = {
  per_conversion: 'Each conversion',
  unlock_all: 'All conversions once target is met',
  above_target: 'Only conversions above target',
  fixed_bonus: 'Fixed bonus at target',
};
export const agentName = (a: { name: string | null; actorId: string }) =>
  a.name?.trim() || 'Agent ' + a.actorId.slice(-6);
export const card = 'min-w-0 rounded-xl border bg-card p-4 sm:p-5';
export function Progress({ goal }: { goal: AgentGoal }) {
  const percent = Math.floor((goal.conversions * 100) / goal.target);
  return (
    <div className="min-w-32 space-y-2">
      <div className="flex items-baseline justify-between gap-3 text-sm tabular-nums">
        <span>
          <strong>{goal.conversions}</strong> / {goal.target}
        </span>
        <span
          className={
            percent >= 100 ? 'text-emerald-600 dark:text-emerald-400' : 'text-muted-foreground'
          }
        >
          {percent}%
        </span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-muted">
        <div
          className={cn(
            'h-full rounded-full',
            goal.conversions >= goal.target ? 'bg-emerald-500' : 'bg-primary',
          )}
          style={{ width: Math.min(100, percent) + '%' }}
        />
      </div>
    </div>
  );
}

function Rankings({ entries }: { entries: LeaderboardEntry[] }) {
  return (
    <ol className="divide-y">
      {entries.map((a) => (
        <li key={a.actorId} className="flex items-center gap-3 py-3 text-sm">
          <span
            className={cn(
              'w-7 shrink-0 text-center font-semibold tabular-nums',
              a.rank === 1 ? 'text-amber-600 dark:text-amber-400' : 'text-muted-foreground',
            )}
          >
            #{a.rank}
          </span>
          <StaffAvatar actorId={a.actorId} name={agentName(a)} className="size-7 shrink-0" />
          <span className="min-w-0 flex-1 truncate font-medium">{agentName(a)}</span>
          <strong className="tabular-nums">{a.conversions}</strong>
        </li>
      ))}
      {!entries.length ? (
        <li className="py-6 text-sm text-muted-foreground">No active agents in this workspace.</li>
      ) : null}
    </ol>
  );
}

const periods = { weekly: 'Weekly', monthly: 'Monthly', all_time: 'All time' } as const;
export function Leaderboard({ api, workspaceId }: PerformanceProps) {
  const [period, setPeriod] = useState<LeaderboardPeriod>('monthly');
  const report = useResource(
    useCallback(() => api.agentLeaderboard(workspaceId, { period }), [api, workspaceId, period]),
  );
  useReportRefresh(report.reload, true);
  return (
    <section className="mx-auto max-w-5xl space-y-5 p-4 sm:p-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Leaderboard</h1>
          <p className="text-sm text-muted-foreground">Agent conversions · Toronto time</p>
        </div>
        <div className="flex gap-1 rounded-lg bg-muted p-1">
          {(['weekly', 'monthly', 'all_time'] as const).map((key) => (
            <Button
              size="sm"
              variant={period === key ? 'outline' : 'ghost'}
              key={key}
              aria-pressed={period === key}
              onClick={() => setPeriod(key)}
            >
              {periods[key]}
            </Button>
          ))}
        </div>
      </header>
      {report.data?.period === period ? (
        <div className={card}>
          <div className="flex justify-between border-b pb-3 text-xs text-muted-foreground">
            <span>Rank &nbsp; · &nbsp; Agent</span>
            <span>Conversions</span>
          </div>
          <Rankings entries={report.data.entries} />
        </div>
      ) : report.error ? (
        <ReportLoadError resource={report} action="load the leaderboard" />
      ) : (
        <p role="status">Loading rankings…</p>
      )}
    </section>
  );
}

export function AgentDashboard({
  workspaceId,
  workspaceSlug,
  token,
}: {
  workspaceId: string;
  workspaceSlug: string;
  token: string;
}) {
  const api = useMemo(() => dailyReportsClient(token), [token]);
  const report = useResource(
    useCallback(
      () =>
        api.myAgentPerformance(workspaceId).catch((error: unknown) => {
          // Before the database update for goals is applied, the Dashboard has no card.
          if (errorReason(error) === 'feature_not_ready') return null;
          throw error;
        }),
      [api, workspaceId],
    ),
  );
  useReportRefresh(report.reload, true);
  if (report.data === null) return null;
  if (!report.data)
    return report.error ? (
      <ReportLoadError resource={report} action="load personal performance" />
    ) : (
      <p className="text-sm text-muted-foreground" role="status">
        Loading performance…
      </p>
    );
  const { goal, estimatedMinor, pendingMinor, paidMinor, top, rank, chart } = report.data;
  const peak = Math.max(1, ...chart.points.map((p) => p.conversions));
  return (
    <section
      aria-label="My performance"
      className="grid min-w-0 gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(16rem,1fr)]"
    >
      <div className={cn(card, 'space-y-5')}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 font-semibold">
            <TargetIcon className="size-4 text-primary" />
            Conversion goal
          </h2>
          {goal ? (
            <span className="text-xs text-muted-foreground">
              {goal.renew ? 'Recurring · ' : ''}Through {reportDay(goal.throughDay)}
            </span>
          ) : null}
        </div>
        {goal ? (
          <div className="space-y-2">
            <Progress goal={goal} />
            <p className="text-xs text-muted-foreground">
              {goal.conversions >= goal.target
                ? 'Target reached'
                : goal.target - goal.conversions + ' remaining'}{' '}
              · {money(goal.terms.amountMinor)} · {models[goal.terms.model]}
            </p>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            No active goal. Conversions still count on the leaderboard.
          </p>
        )}
        <dl className="grid grid-cols-3 gap-2 border-y py-3">
          {(
            [
              ['Estimated', estimatedMinor],
              ['Pending', pendingMinor],
              ['Paid', paidMinor],
            ] as const
          ).map(([label, n]) => (
            <div key={label}>
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className="mt-1 break-words text-sm font-semibold tabular-nums sm:text-lg">
                {money(n)}
              </dd>
            </div>
          ))}
        </dl>
        <div>
          <div className="flex flex-wrap items-center justify-between gap-1 text-xs">
            <strong>
              {chart.current} {chart.current === 1 ? 'conversion' : 'conversions'}
            </strong>
            <span className="text-muted-foreground">
              {chart.previous} previous · {reportDay(chart.previousStartDay)} –{' '}
              {reportDay(chart.previousThroughDay)}
            </span>
          </div>
          <div
            className="mt-3 flex h-16 items-end gap-px border-b"
            aria-label="Conversions per day"
          >
            {chart.points.map((p) => (
              <div
                key={p.date}
                className="flex h-full min-w-0 flex-1 items-end justify-center hover:bg-muted"
                title={reportDay(p.date) + ': ' + p.conversions}
              >
                <span className="sr-only">
                  {p.date} — {p.conversions}
                </span>
                <span
                  className={cn(
                    'w-full max-w-10 rounded-t-sm',
                    p.conversions ? 'bg-primary' : 'bg-muted',
                  )}
                  style={{ height: Math.max(3, (100 * p.conversions) / peak) + '%' }}
                />
              </div>
            ))}
          </div>
          <div className="mt-1 flex justify-between text-xs text-muted-foreground">
            <span>{reportDay(chart.startDay)}</span>
            <span>
              {chart.points.length > 1
                ? reportDay(chart.points.at(-1)?.date ?? chart.throughDay)
                : ''}
            </span>
          </div>
        </div>
      </div>
      <div className={card}>
        <Link
          href={'/w/' + encodeURIComponent(workspaceSlug) + '/reporting?tab=leaderboard'}
          className="flex items-center gap-2 font-semibold hover:underline"
        >
          <TrophyIcon className="size-4 text-amber-500" /> Monthly top 5{' '}
          <ArrowUpRightIcon className="ml-auto size-4" />
        </Link>
        <p className="my-2 text-xs text-muted-foreground">
          Your rank {rank ? '#' + rank : '—'} · Conversions
        </p>
        <Rankings entries={top} />
      </div>
    </section>
  );
}

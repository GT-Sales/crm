'use client';

import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useMemo, useState, type ReactNode } from 'react';
import { leadTypeLabel, type AnalyticsCompared, type AnalyticsResponse } from '@gt-sales/contracts';
import {
  Button,
  Card,
  CardContent,
  cn,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@gt-sales/ui';
import {
  ArrowDownIcon,
  ArrowUpRightIcon,
  ArrowUpIcon,
  BellRingIcon,
  ChartLineIcon,
  CircleCheckIcon,
  InboxIcon,
  PercentIcon,
  WalletIcon,
  type LucideIcon,
} from 'lucide-react';

import {
  getAnalytics,
  getLeadsSummary,
  listPlans,
  listStaffTasks,
  listWorkspaceMembers,
} from '../lib/api';
import { dueTone, followUpLabel, todayDay } from '../lib/dates';
import {
  keptAnalytics,
  keptKey,
  keptLeadSummaries,
  keptMembers,
  keptPlans,
  keptTasks,
} from '../lib/kept-screens';
import { memberName } from '../lib/people';
import { busiest } from '../lib/stats-windows';
import { describeError } from '../lib/error-text';
import { useResource } from '../lib/use-resource';
import {
  analyticsQueryOf,
  dashboardSearch,
  hasFilters,
  filtersLeadsCannotHold,
  leadsFiltersOf,
  leadsHref,
  parseDashboardState,
  type DashboardState,
} from './analytics/analytics-query';
import {
  BarList,
  ChartCard,
  Donut,
  TrendChart,
  bucketLabel,
  color,
  numberFormat,
  percentFormat,
} from './analytics/charts';
import { EmptyState } from './affect/empty-state-clean';
import { FilterBar } from './analytics/filter-bar';
import {
  ArrivalsHeatmap,
  CityTiles,
  LeadFlow,
  OpenAgeColumns,
  SplitBar,
  WinRateDots,
} from './analytics/insight-charts';
import { arrivalsOf, outcomesOf, winRatesOf } from './analytics/insight-layout';
import { usePropertyModel } from './properties/use-property-model';
import { AgentDashboard } from './reporting/performance';
import { DashboardFiltersSkeleton, LoadingSkeleton } from './crm/loading-skeleton';
import { leadDisplayName } from './leads/lead-display';
import { SourceReport } from './reports/source-report';
import { useStaffSession } from './staff-session-provider';
import './analytics/insights.css';

/** As many follow-ups as the card lists before "Open the follow-ups in Leads". */
const SHOWN = 6;

/** Plans the donut names before it folds the rest into "Other plans". */
const DONUT_PLANS = 4;

/** Days after which an open lead counts as waiting too long in the card's headline. */
const LONG_WAIT_KEYS: readonly string[] = ['7_13', '14_29', 'over_30'];

function hoursText(hours: number | null): string {
  if (hours === null) return '—';
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))} min`;
  if (hours < 48) return `${hours} h`;
  return `${Math.round((hours / 24) * 10) / 10} days`;
}

/** Sources the dashboard card lists; the full table has the rest. */
const DASHBOARD_TOP_SOURCES = 4;

/**
 * The site's analytics dashboard. Period, comparison and filters drives every card; its state lives in the URL so a view
 * can be shared. Counts are for every role; the money cards and the
 * commission chart appear only when the backend sent them (the owner).
 */
export function Dashboard({ workspaceSlug }: { workspaceSlug: string }) {
  const { accessToken, workspaces } = useStaffSession();
  const workspaceId = workspaces.find((entry) => entry.slug === workspaceSlug)?.id;
  const properties = usePropertyModel(workspaceId);
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const urlKey = searchParams.toString();
  const state = useMemo(() => parseDashboardState(new URLSearchParams(urlKey)), [urlKey]);

  const loadSummary = useMemo(
    () =>
      accessToken && workspaceId
        ? () => getLeadsSummary(accessToken, workspaceId, { usedProperties: '1' })
        : undefined,
    [accessToken, workspaceId],
  );
  const summary = useResource(loadSummary, undefined, {
    store: keptLeadSummaries,
    key: keptKey(workspaceId, 'dashboard'),
  });
  const types = useMemo(
    () => (summary.data?.types ?? []).map((entry) => entry.leadType),
    [summary.data],
  );
  // No type in the URL: the site's busiest; `all` is every type.
  const leadType =
    state.type === 'all'
      ? undefined
      : state.type && types.includes(state.type)
        ? state.type
        : busiest(summary.data?.types ?? []);

  const loadMembers = useMemo(
    () =>
      accessToken && workspaceId ? () => listWorkspaceMembers(accessToken, workspaceId) : undefined,
    [accessToken, workspaceId],
  );
  const members =
    useResource(loadMembers, undefined, {
      store: keptMembers,
      key: keptKey(workspaceId),
    }).data?.members ?? [];
  const loadPlans = useMemo(
    () =>
      accessToken && workspaceId
        ? () => listPlans(accessToken, workspaceId, { includeInactive: 'true' })
        : undefined,
    [accessToken, workspaceId],
  );
  const plans =
    useResource(loadPlans, undefined, {
      store: keptPlans,
      key: keptKey(workspaceId, 'with-inactive'),
    }).data?.plans ?? [];
  const firstName = members
    .find((member) => member.isSelf)
    ?.displayName?.trim()
    .split(/\s+/)[0];

  const query = useMemo(() => analyticsQueryOf(state, leadType), [state, leadType]);
  // Only a specific or default type needs the catalogue to resolve its fallback.
  // Keep this boolean stable when the summary arrives on the all-types view.
  const typeReady = state.type === 'all' || summary.data !== undefined;
  // What the filters offer comes from the same period without them: picking one
  // source must not take the others off the list. Asked for only while one is on.
  const filtered = hasFilters(state);
  const { from, to } = state;
  const choicesQuery = useMemo<Parameters<typeof getAnalytics>[2]>(
    () => ({ from, to, compare: 'none', group: 'month', ...(leadType ? { leadType } : {}) }),
    [from, to, leadType],
  );
  const loadChoices = useMemo(
    () =>
      accessToken && workspaceId && typeReady && filtered
        ? () => getAnalytics(accessToken, workspaceId, choicesQuery)
        : undefined,
    [accessToken, workspaceId, typeReady, filtered, choicesQuery],
  );
  const choices = useResource(loadChoices, undefined, {
    store: keptAnalytics,
    key: keptKey(workspaceId, choicesQuery),
  }).data;
  const loadAnalytics = useMemo(
    () =>
      accessToken && workspaceId && typeReady
        ? () => getAnalytics(accessToken, workspaceId, query)
        : undefined,
    [accessToken, workspaceId, typeReady, query],
  );
  const analytics = useResource(loadAnalytics, undefined, {
    store: keptAnalytics,
    key: keptKey(workspaceId, query),
  });
  // Loaded here, not in the card: the card is drawn inside the skeleton and
  // then in the page, and must not ask again when it moves.
  const followUps = useFollowUpsDue(workspaceSlug);
  const data = analytics.data;
  const offered = filtered ? choices : data;

  const update = (next: DashboardState) =>
    router.replace(`${pathname}${dashboardSearch(next)}`, { scroll: false });

  // One loading screen until the first figures are in: the filter bar and the
  // numbers arrive together, not a second skeleton after the first.
  if (!summary.error && !analytics.error && (!summary.data || !data)) {
    // The same places as the loaded page below (filter bar, message, skeleton),
    // so the skeleton stays put when the filter bar arrives instead of a second
    // one being drawn under it.
    return (
      <div className="crm-dashboard flex flex-col gap-6">
        <DashboardFiltersSkeleton />
        <LoadingSkeleton label="Loading the dashboard…" variant="dashboard">
          <FollowUpsDue workspaceSlug={workspaceSlug} due={followUps} />
        </LoadingSkeleton>
      </div>
    );
  }

  return (
    <div className="crm-dashboard @container/dashboard flex flex-col gap-6">
      <header
        className={cn(
          'grid min-w-0 items-center gap-4',
          types.length > 2
            ? '@[100rem]/dashboard:grid-cols-[minmax(0,1fr)_78rem]'
            : '@[72rem]/dashboard:grid-cols-[minmax(0,1fr)_54rem]',
        )}
      >
        <div className="flex min-w-0 flex-col gap-1">
          <h2 className="text-2xl font-semibold tracking-tight">
            {firstName ? `Welcome back, ${firstName}!` : 'Welcome back!'}
          </h2>
          <p className="text-sm text-muted-foreground">
            {followUps.data ? (
              <>
                You have{' '}
                <strong className="font-medium text-foreground">
                  {numberFormat.format(followUps.data.page.total)}{' '}
                  {followUps.data.page.total === 1 ? 'follow-up' : 'follow-ups'} due
                </strong>{' '}
                across the team.
              </>
            ) : (
              'Track leads, orders, and follow-ups.'
            )}
          </p>
        </div>
        <FilterBar
          state={state}
          leadType={leadType}
          onChange={update}
          catalog={properties.catalog}
          summaryTypes={summary.data?.types}
          options={{
            types,
            sources: (offered?.sources ?? [])
              .map((entry) => entry.key)
              .filter((key) => key !== '(none)'),
            partners: (offered ?? data)?.partners ?? [],
            members: members.map((member) => ({
              actorId: member.actorId,
              name: member.isSelf ? 'You' : memberName(member),
            })),
            plans: plans
              .filter((plan) => leadType === undefined || plan.leadType === leadType)
              .map((plan) => ({ id: plan.id, name: plan.name })),
            // Nothing assigned, or no payment recorded: the filter could only empty the page.
            assignees: (offered?.team ?? []).some((entry) => entry.actorId !== null),
            payments: hasRecorded(offered?.statuses.payment ?? []),
          }}
        />
      </header>

      {summary.error || analytics.error ? (
        <div
          role="alert"
          className="crm-insight-surface flex flex-wrap items-center justify-between gap-3 p-4 text-sm"
        >
          {describeError(summary.error ? summary.failure : analytics.failure, 'load the dashboard')}
          <Button
            size="sm"
            variant="outline"
            onClick={() => void (summary.error ? summary.reload() : analytics.reload())}
          >
            Try again
          </Button>
        </div>
      ) : null}

      {accessToken &&
      workspaceId &&
      workspaces.some(
        (w) =>
          w.id === workspaceId &&
          w.roles.includes('leads') &&
          !w.roles.includes('manager') &&
          !w.roles.includes('owner'),
      ) ? (
        <AgentDashboard
          key={workspaceId}
          workspaceSlug={workspaceSlug}
          workspaceId={workspaceId}
          token={accessToken}
        />
      ) : null}
      {/* What to do today leads the page; the period's figures follow. */}
      <FollowUpsDue workspaceSlug={workspaceSlug} due={followUps} />

      {data ? (
        <div
          className={cn(
            'flex flex-col gap-6 transition-opacity',
            analytics.loading && 'opacity-60',
          )}
          aria-busy={analytics.loading}
        >
          <Kpis
            data={data}
            state={state}
            leadType={leadType}
            workspaceSlug={workspaceSlug}
            compare={compareWords(state.compare)}
          />
          <Charts
            data={data}
            state={state}
            leadType={leadType}
            workspaceSlug={workspaceSlug}
            members={members}
          />
          <OperationalKpis data={data} compare={compareWords(state.compare)} />
        </div>
      ) : null}
    </div>
  );
}

/** How the chips name the comparison: "vs previous" on screen, the full words for a screen reader. */
type CompareWords = { short: string; long: string };

const pointFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });

function compareWords(compare: DashboardState['compare']): CompareWords {
  return compare === 'last_year'
    ? { short: 'last year', long: 'the same period last year' }
    : { short: 'previous', long: 'the previous period' };
}

/**
 * A small chip beside a figure: "+3 vs previous", "−2 vs previous" or "No
 * change". Green for up, red for down, muted for no change. Every figure on
 * the dashboard is one where more is better, so none is inverted. Nothing when
 * there is no comparison, or when both periods are 0.
 */
function Delta({
  value,
  compare,
  format = (amount) => numberFormat.format(amount),
}: {
  value: AnalyticsCompared | { current: number; previous: number | null };
  compare: CompareWords;
  /** Writes a positive difference; counts by default. */
  format?: (amount: number) => string;
}) {
  if (value.previous === null || (value.current === 0 && value.previous === 0)) return null;
  const diff = value.current - value.previous;
  const up = diff > 0;
  const Icon = up ? ArrowUpIcon : ArrowDownIcon;
  const amount = format(Math.abs(diff));
  return (
    <p
      data-slot="kpi-delta"
      className={cn(
        'flex w-fit items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium tabular-nums',
        diff === 0 && 'bg-muted text-muted-foreground',
        up && 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400',
        diff < 0 && 'bg-rose-500/10 text-rose-700 dark:text-rose-400',
      )}
    >
      {diff === 0 ? null : <Icon className="size-3" aria-hidden="true" />}
      <span className="sr-only">
        {diff === 0
          ? `No change from ${compare.long}`
          : `${amount} ${up ? 'more' : 'fewer'} than ${compare.long}`}
      </span>
      <span aria-hidden="true">
        {diff === 0 ? 'No change' : `${up ? '+' : '\u2212'}${amount} vs ${compare.short}`}
      </span>
    </p>
  );
}

function Kpi({
  label,
  value,
  hint,
  icon: Icon = InboxIcon,
  href,
  compact = false,
  children,
}: {
  label: string;
  value: string;
  hint?: string;
  icon?: LucideIcon;
  href?: string;
  /** In the four-tile strip: smaller on phones, where the tiles sit two by two. */
  compact?: boolean;
  children?: ReactNode;
}) {
  const body = (
    <>
      <div className="flex items-center justify-between gap-2">
        <span className="crm-insight-metric-icon">
          <Icon aria-hidden="true" />
        </span>
        {href ? (
          <ArrowUpRightIcon className="size-3.5 text-muted-foreground" aria-hidden="true" />
        ) : null}
      </div>
      <h2 className="text-[13px] font-medium text-muted-foreground" title={hint}>
        {label}
      </h2>
      {hint ? <p className="sr-only">{hint}</p> : null}
      <p
        className={cn(
          'leading-none font-semibold tracking-tight tabular-nums sm:text-3xl',
          compact ? 'text-2xl' : 'text-3xl',
        )}
      >
        {value}
      </p>
      {children}
    </>
  );
  const className = 'crm-stat crm-insight-surface crm-insight-metric';
  return href ? (
    <Link
      href={href}
      className={cn(
        className,
        'transition-colors hover:border-primary/50 focus-visible:ring-2 focus-visible:ring-ring',
      )}
    >
      {body}
    </Link>
  ) : (
    <div className={className}>{body}</div>
  );
}

function Kpis({
  data,
  state,
  leadType,
  workspaceSlug,
  compare,
}: {
  data: AnalyticsResponse;
  state: DashboardState;
  leadType: string | undefined;
  workspaceSlug: string;
  compare: CompareWords;
}) {
  const { kpis } = data;
  const rate = (won: number, created: number) => (created > 0 ? won / created : 0);
  const rateValue = rate(kpis.won.current, kpis.newLeads.current);
  // Tenths of a percentage point, as integers: the tile shows one decimal
  // place, so the chip compares exactly what the two tiles would show.
  const conversion = {
    current: Math.round(rateValue * 1000),
    previous:
      kpis.won.previous === null || kpis.newLeads.previous === null
        ? null
        : Math.round(rate(kpis.won.previous, kpis.newLeads.previous) * 1000),
  };
  const typeHref = leadType
    ? leadsHref(workspaceSlug, { type: leadType, ...leadsFiltersOf(state, leadType) })
    : undefined;

  return (
    <section aria-label="Key figures" className="flex flex-col gap-4">
      <div data-slot="key-figures-grid" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi
          compact
          label={leadType === 'sim_order' ? 'New orders' : 'New leads'}
          value={numberFormat.format(kpis.newLeads.current)}
          hint="Created in the period, cancellations aside"
          {...(typeHref ? { href: typeHref } : {})}
        >
          <Delta value={kpis.newLeads} compare={compare} />
        </Kpi>
        <Kpi
          compact
          icon={CircleCheckIcon}
          label="Won"
          value={numberFormat.format(kpis.won.current)}
          hint={
            leadType === 'sim_order' ? 'Activated or completed in the period' : 'Won in the period'
          }
        >
          <Delta value={kpis.won} compare={compare} />
        </Kpi>
        <Kpi
          compact
          icon={PercentIcon}
          label="Conversion rate"
          value={percentFormat.format(rateValue)}
          hint="Won ÷ new in the period"
        >
          <Delta
            value={conversion}
            compare={compare}
            format={(tenths) => `${pointFormat.format(tenths / 10)} pts`}
          />
        </Kpi>
        <Kpi
          compact
          icon={BellRingIcon}
          label="Open follow-ups"
          value={numberFormat.format(kpis.followUps.due)}
          hint="Open tasks due today or earlier"
          href={`/w/${workspaceSlug}/leads?due=1`}
        >
          {kpis.followUps.overdue > 0 ? (
            <p className="text-xs font-medium text-rose-700 dark:text-rose-400">
              {numberFormat.format(kpis.followUps.overdue)} overdue
            </p>
          ) : null}
        </Kpi>
      </div>
    </section>
  );
}

function OperationalKpis({ data, compare }: { data: AnalyticsResponse; compare: CompareWords }) {
  const { kpis } = data;
  // Money figures appear once the site records them: a card of zeros says nothing.
  const showPaid = kpis.paid.current > 0 || hasRecorded(data.statuses.payment);

  if (!showPaid) return null;

  return (
    <section aria-label="Additional figures" className="flex flex-col gap-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <Kpi
          icon={WalletIcon}
          label="Paid"
          value={numberFormat.format(kpis.paid.current)}
          hint="Created in the period and marked paid"
        >
          <Delta value={kpis.paid} compare={compare} />
        </Kpi>
      </div>
    </section>
  );
}

function Charts({
  data,
  state,
  leadType,
  workspaceSlug,
  members,
}: {
  data: AnalyticsResponse;
  state: DashboardState;
  leadType: string | undefined;
  workspaceSlug: string;
  members: readonly Parameters<typeof memberName>[0][];
}) {
  const comparing = data.comparison !== null;
  const nameOf = (actorId: string | null) => {
    if (actorId === null) return 'Unassigned';
    const member = members.find((entry) => entry.actorId === actorId);
    if (!member) return 'Former teammate';
    return member.isSelf ? 'You' : memberName(member);
  };
  const deliveryLabel = (key: string) =>
    key === 'esim' ? 'eSIM' : key === 'pickup' ? 'Physical SIM' : 'Not given';
  const mix =
    leadType === 'sim_order'
      ? data.mix.delivery.map((entry) => ({ label: deliveryLabel(entry.key), total: entry.total }))
      : leadType === undefined
        ? data.mix.leadTypes.map((entry) => ({
            label: leadTypeLabel(entry.leadType),
            total: entry.total,
          }))
        : [];
  const carried = leadsFiltersOf(state, leadType);
  const dropped = filtersLeadsCannotHold(state, leadType);
  const outcomes = outcomesOf(data.stages);
  const arrivals = arrivalsOf(data.arrivals);
  const rates = winRatesOf(data.sourceSales);
  const open = data.openAge.reduce((sum, entry) => sum + entry.total, 0);
  const waiting = data.openAge
    .filter((entry) => LONG_WAIT_KEYS.includes(entry.key))
    .reduce((sum, entry) => sum + entry.total, 0);
  // Until staff work the site's leads here there is no first reply to measure,
  // only imported history: "nobody replied" would be false.
  const { firstResponse } = data;
  const answered = firstResponse.leads - firstResponse.never;
  const showResponse = answered > 0 && answered >= firstResponse.leads / 4;
  const trendTotal = data.trend.reduce((sum, entry) => sum + entry.current, 0);
  // A card whose only content is "No plan matched" is left out until the site
  // records the thing it charts.
  const known = data.mix.plans.filter((entry) => entry.planId !== null);
  const unmatched = data.mix.plans.find((entry) => entry.planId === null);
  const others = known.slice(DONUT_PLANS).reduce((sum, entry) => sum + entry.total, 0);
  const plans = [
    ...known.slice(0, DONUT_PLANS).map((entry) => ({ label: entry.name, total: entry.total })),
    ...(others > 0 ? [{ label: 'Other plans', total: others, color: 'var(--chart-5)' }] : []),
    ...(known.length > 0 && unmatched
      ? [{ label: unmatched.name, total: unmatched.total, color: 'var(--border)' }]
      : []),
  ];
  const showTeam = data.team.some((entry) => entry.actorId !== null);

  return (
    <div className="grid gap-6">
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.8fr)_minmax(0,1fr)]">
        <ChartCard
          id="chart-trend"
          title="New leads over time"
          description={`New leads per ${data.group}`}
          emptyState={
            trendTotal === 0 ? (
              <EmptyState
                icon={<ChartLineIcon />}
                title="No new leads in this period"
                text="Try a longer period to see the trend."
                bare
              />
            ) : undefined
          }
          summary={{
            columns: ['Bucket', 'This period', ...(comparing ? ['Comparison'] : [])],
            rows: data.trend.map((entry) => [
              bucketLabel(entry.bucket, data.group),
              entry.current,
              ...(comparing ? [entry.previous ?? 0] : []),
            ]),
          }}
        >
          <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
            <p className="text-2xl font-semibold tracking-tight tabular-nums">
              {numberFormat.format(trendTotal)}
            </p>
            <div className="flex flex-wrap gap-4 text-xs text-muted-foreground">
              <span className="flex items-center gap-2">
                <span className="size-2 rounded-full bg-[var(--chart-1)]" />
                This period
              </span>
              {comparing ? (
                <span className="flex items-center gap-2">
                  <span className="w-3 border-t border-dashed border-current" />
                  Comparison
                </span>
              ) : null}
            </div>
          </div>
          <TrendChart data={data.trend} group={data.group} comparing={comparing} />
        </ChartCard>

        <ChartCard
          id="chart-sources"
          drawingIsAccessible
          title="Sources"
          description="Top sources in the period."
          action={<SourcesFullTable workspaceSlug={workspaceSlug} />}
          empty={data.sources.length === 0 ? 'No leads in this period.' : undefined}
          summary={{
            columns: ['Source', 'Leads'],
            rows: data.sources
              .slice(0, DASHBOARD_TOP_SOURCES)
              .map((entry) => [entry.key === '(none)' ? 'No UTM source' : entry.key, entry.total]),
          }}
        >
          <BarList
            label="Top sources"
            items={data.sources.slice(0, DASHBOARD_TOP_SOURCES).map((entry) => ({
              key: entry.key,
              label: entry.key === '(none)' ? 'No UTM source' : entry.key,
              total: entry.total,
            }))}
          />
        </ChartCard>
      </div>
      <ChartCard
        id="chart-flow"
        drawingIsAccessible
        title="Where leads end up"
        description={
          dropped.length === 0
            ? 'Leads that arrived in the period and where they stand now. Click a stage to open its leads.'
            : `Leads that arrived in the period and where they stand now. Click a stage to open its leads, without the ${dropped.join(' and ')} filter, which the Leads page does not have.`
        }
        empty={outcomes.length === 0 ? 'No leads in this period.' : undefined}
      >
        <LeadFlow
          outcomes={outcomes}
          hrefOf={(entry) =>
            leadsHref(workspaceSlug, { ...carried, type: entry.leadType, stage: entry.stage })
          }
        />
      </ChartCard>
      <div className="grid gap-6 xl:grid-cols-2 xl:[&>:last-child:nth-child(odd)]:col-span-2">
        {open > 0 ? (
          <ChartCard
            id="chart-open-age"
            drawingIsAccessible
            title="Open leads waiting"
            description="Every lead open right now, by how long ago it arrived."
          >
            <Headline value={numberFormat.format(waiting)}>
              of {numberFormat.format(open)} open {open === 1 ? 'lead has' : 'leads have'} waited a
              week or more
            </Headline>
            <OpenAgeColumns buckets={data.openAge} />
          </ChartCard>
        ) : null}
        {arrivals.busiest ? (
          <ChartCard
            id="chart-arrivals"
            drawingIsAccessible
            title="When leads arrive"
            description="New leads in the period by weekday and time of day, Toronto time."
          >
            <Headline value={`${arrivals.busiest.weekday}, ${arrivals.busiest.from}`}>
              to {arrivals.busiest.to} is the busiest time, with{' '}
              {numberFormat.format(arrivals.busiest.total)}{' '}
              {arrivals.busiest.total === 1 ? 'lead' : 'leads'}
            </Headline>
            <ArrivalsHeatmap arrivals={arrivals} />
          </ChartCard>
        ) : null}
        {plans.length > 0 || mix.length > 1 ? (
          <ChartCard
            id="chart-mix"
            drawingIsAccessible
            title={plans.length > 0 ? 'What customers choose' : 'Leads by type'}
            description={
              plans.length === 0
                ? 'New leads in the period.'
                : leadType === 'sim_order'
                  ? 'New orders in the period by plan and by SIM type.'
                  : 'New leads in the period by plan.'
            }
          >
            <div className="flex flex-col gap-6">
              {plans.length > 0 ? <Donut data={plans} /> : null}
              {mix.length > 1 ? (
                <SplitBar
                  label={leadType === 'sim_order' ? 'SIM type' : 'Lead type'}
                  parts={mix.map((entry, index) => ({
                    key: entry.label,
                    label: entry.label,
                    total: entry.total,
                    color: color(index),
                  }))}
                />
              ) : null}
            </div>
          </ChartCard>
        ) : null}
        {data.cities.length > 0 ? (
          <ChartCard
            id="chart-cities"
            drawingIsAccessible
            title="Top cities"
            description="The cities with the most new leads in the period, and the share won in each."
          >
            <CityTiles cities={data.cities} />
          </ChartCard>
        ) : null}
        {rates ? (
          <ChartCard
            id="chart-win-rate"
            drawingIsAccessible
            title="Which sources turn into sales"
            description="Share of each source's new leads that are won, against the average."
          >
            <WinRateDots rates={rates} />
          </ChartCard>
        ) : null}
        {showResponse ? (
          <ChartCard
            id="chart-first-response"
            drawingIsAccessible
            title="How fast we reply"
            description="Time until someone first worked a new lead: a note, a stage change or an edit."
          >
            <Headline value={hoursText(firstResponse.medianHours)}>is the typical wait</Headline>
            <SplitBar
              label="First reply"
              parts={[
                {
                  key: 'hour',
                  label: 'Within an hour',
                  total: firstResponse.withinHour,
                  color: 'var(--crm-success)',
                },
                {
                  key: 'day',
                  label: 'Same day',
                  total: firstResponse.withinDay - firstResponse.withinHour,
                  color: 'var(--chart-1)',
                },
                {
                  key: 'later',
                  label: 'Later',
                  total: answered - firstResponse.withinDay,
                  color: 'var(--crm-warning)',
                },
                {
                  key: 'never',
                  label: 'Not worked yet',
                  total: firstResponse.never,
                  color: 'var(--crm-danger)',
                },
              ]}
            />
          </ChartCard>
        ) : null}

        {showTeam ? (
          <Card className="min-w-0">
            <CardContent className="flex flex-col gap-3">
              <div>
                <h2 className="text-base font-medium">Team</h2>
                <p className="text-sm text-muted-foreground">
                  Leads created in the period per assignee, those won, and their overdue follow-ups.
                </p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <caption className="sr-only">Team</caption>
                  <thead>
                    <tr className="border-b text-left text-xs text-muted-foreground">
                      <th scope="col" className="py-2 pr-3 font-normal">
                        Member
                      </th>
                      <th scope="col" className="py-2 pr-3 text-right font-normal">
                        Assigned
                      </th>
                      <th scope="col" className="py-2 pr-3 text-right font-normal">
                        Won
                      </th>
                      <th scope="col" className="py-2 text-right font-normal">
                        Overdue
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.team.map((row) => (
                      <tr key={row.actorId ?? 'none'} className="border-b last:border-0">
                        <th scope="row" className="py-2 pr-3 text-left font-medium">
                          <Link
                            href={leadsHref(workspaceSlug, {
                              where: carried.where,
                              ...(leadType ? { type: leadType } : {}),
                              assignee: row.actorId ?? 'none',
                            })}
                            className="hover:underline"
                          >
                            {nameOf(row.actorId)}
                          </Link>
                        </th>
                        <td className="py-2 pr-3 text-right tabular-nums">{row.assigned}</td>
                        <td className="py-2 pr-3 text-right tabular-nums">{row.won}</td>
                        <td
                          className={cn(
                            'py-2 text-right tabular-nums',
                            row.overdue > 0 && 'font-medium text-rose-700 dark:text-rose-400',
                          )}
                        >
                          {row.overdue}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        ) : null}
      </div>
    </div>
  );
}

/** A chart's one-line answer, above the drawing. */
function Headline({ value, children }: { value: string; children: ReactNode }) {
  return (
    <p className="mb-4 text-sm text-muted-foreground">
      <span className="text-xl font-semibold tracking-tight text-foreground tabular-nums">
        {value}
      </span>{' '}
      {children}
    </p>
  );
}

/** Whether any order carries a payment that is due or made (not merely "not needed"). */
function hasRecorded(statuses: readonly { key: string; total: number }[]): boolean {
  return statuses.some(
    (entry) => entry.key !== '(not set)' && entry.key !== 'not_needed' && entry.total > 0,
  );
}

/**
 * The whole team's open tasks due today or earlier (the viewer's today; due
 * dates are calendar days), most overdue first, each linking to its lead; a
 * plain task (no lead) is listed with "No lead" and links nowhere.
 */
/** The follow-ups card's tasks, loaded once by the dashboard however often the card moves. */
function useFollowUpsDue(workspaceSlug: string) {
  const { accessToken, workspaces } = useStaffSession();
  const workspaceId = workspaces.find((entry) => entry.slug === workspaceSlug)?.id;
  const today = todayDay();
  const load = useMemo(
    () =>
      accessToken && workspaceId
        ? () =>
            listStaffTasks(accessToken, workspaceId, {
              assignee: 'all',
              status: 'active',
              dueBy: today,
              plain: 'include',
              pageSize: SHOWN,
            })
        : undefined,
    [accessToken, workspaceId, today],
  );
  return useResource(load, undefined, {
    store: keptTasks,
    key: keptKey(workspaceId, 'follow-ups', today),
  });
}

function FollowUpsDue({
  workspaceSlug,
  due,
}: {
  workspaceSlug: string;
  due: ReturnType<typeof useFollowUpsDue>;
}) {
  const tasks = due.data?.tasks ?? [];
  const total = due.data?.page.total ?? 0;

  return (
    <Card className="crm-insight-surface crm-insight-panel min-w-0">
      <div className="crm-card-heading rounded-t-[inherit]" data-insight-heading>
        <BellRingIcon aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-medium">Follow-ups due</h2>
          <p className="text-xs text-muted-foreground">
            Open tasks due today or earlier, across the team.
          </p>
        </div>
        {due.data ? (
          <span
            className="rounded-md border border-amber-500/30 bg-amber-500/15 px-2 py-0.5 text-sm text-amber-700 dark:text-amber-300 tabular-nums"
            aria-label={`${total} due`}
          >
            {total}
          </span>
        ) : null}
      </div>
      <CardContent className="flex flex-col gap-3 px-5">
        {due.error ? (
          <p role="alert" className="text-sm text-muted-foreground">
            {due.error === 'permission_denied'
              ? 'Your role does not include lead tasks. Ask the owner if you need them.'
              : describeError(due.failure, 'load the follow-ups')}
          </p>
        ) : !due.data ? (
          <LoadingSkeleton label="Loading follow-ups…" rows={4} />
        ) : tasks.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Nothing due. A task shows up here on the day it is due.
          </p>
        ) : (
          <ul className="-mx-2 grid gap-x-6 lg:grid-cols-2">
            {tasks.map((task) => {
              const lead = task.lead;
              const body = (
                <>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">
                      {lead ? (
                        <>
                          {leadDisplayName(lead.contact)}{' '}
                          <span className="font-mono text-xs font-normal text-muted-foreground">
                            {lead.externalRef ?? leadTypeLabel(lead.leadType)}
                          </span>
                        </>
                      ) : (
                        <span className="font-normal text-muted-foreground">No lead</span>
                      )}
                    </span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {task.title}
                    </span>
                  </span>
                  {task.dueAt ? (
                    <span
                      className={cn(
                        'shrink-0 rounded-md border px-2 py-0.5 text-xs whitespace-nowrap',
                        dueTone(task.dueAt) === 'overdue'
                          ? 'border-rose-500/30 bg-rose-500/15 text-rose-700 dark:text-rose-300'
                          : 'border-amber-500/30 bg-amber-500/15 text-amber-700 dark:text-amber-300',
                      )}
                    >
                      {followUpLabel(task.dueAt)}
                    </span>
                  ) : null}
                </>
              );
              return (
                <li key={task.id} className="min-w-0 border-b">
                  {lead ? (
                    <Link
                      href={`/w/${workspaceSlug}/leads/${lead.id}`}
                      className="flex items-center gap-3 rounded-md px-2 py-2.5 transition-colors hover:bg-muted/40"
                    >
                      {body}
                    </Link>
                  ) : (
                    // A plain task belongs to no lead: it is listed, never a link.
                    <div className="flex items-center gap-3 rounded-md px-2 py-2.5">{body}</div>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        {due.data && total > 0 ? (
          <p className="text-xs text-muted-foreground">
            {total > tasks.length ? `${tasks.length} of ${total} shown. ` : null}
            <Link href={`/w/${workspaceSlug}/leads?due=1`} className="text-primary hover:underline">
              Open the follow-ups in Leads
            </Link>
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}

/**
 * The full source report (received, submitted, made it, per source and
 * campaign), opened from the sources card. It was the Reports page; old links
 * to it land on the Dashboard with `?report=sources`, which opens it.
 */
function SourcesFullTable({ workspaceSlug }: { workspaceSlug: string }) {
  const searchParams = useSearchParams();
  const [open, setOpen] = useState(searchParams.get('report') === 'sources');
  return (
    <>
      <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}>
        View full table
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-4xl">
          <DialogHeader className="sr-only">
            <DialogTitle>Source report</DialogTitle>
            <DialogDescription>
              Leads per source: how many came in, were submitted and made it.
            </DialogDescription>
          </DialogHeader>
          {open ? <SourceReport workspaceSlug={workspaceSlug} /> : null}
        </DialogContent>
      </Dialog>
    </>
  );
}

'use client';

import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useMemo, useState, type ReactNode } from 'react';
import {
  ANALYTICS_LOST_STAGES,
  analyticsFunnel,
  leadStageLabel,
  leadTypeLabel,
  type AnalyticsCompared,
  type AnalyticsResponse,
} from '@gt-sales/contracts';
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
  EmptyState,
} from '@gt-sales/ui';
import {
  ArrowDownIcon,
  ArrowUpIcon,
  BellRingIcon,
  ChartLineIcon,
  CircleCheckIcon,
  CoinsIcon,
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
import { memberName } from '../lib/people';
import { busiest } from '../lib/stats-windows';
import { describeError } from '../lib/error-text';
import { useResource } from '../lib/use-resource';
import {
  analyticsQueryOf,
  dashboardSearch,
  leadsHref,
  parseDashboardState,
  type DashboardState,
} from './analytics/analytics-query';
import {
  BarList,
  ChartCard,
  Donut,
  Funnel,
  MoneyBars,
  StatusBars,
  TrendChart,
  bucketLabel,
  moneyFormat,
  numberFormat,
  percentFormat,
} from './analytics/charts';
import { FieldFilters } from './analytics/field-filters';
import { FilterBar } from './analytics/filter-bar';
import { usePropertyModel } from './properties/use-property-model';
import { DashboardFiltersSkeleton, LoadingSkeleton } from './crm/loading-skeleton';
import { leadDisplayName } from './leads/lead-display';
import { SourceReport } from './reports/source-report';
import { useStaffSession } from './staff-session-provider';

/** As many follow-ups as the card lists before "Open the follow-ups in Leads". */
const SHOWN = 6;

const STATUS_LABELS: Record<string, string> = {
  not_needed: 'Not needed',
  pending: 'Pending',
  paid: 'Paid',
  not_yet: 'Not yet',
  invoiced: 'Invoiced',
  received: 'Received',
  clawback: 'Clawback',
  '(not set)': 'Not set',
};

const statusLabel = (key: string) =>
  STATUS_LABELS[key] ?? key.charAt(0).toUpperCase() + key.slice(1).replaceAll('_', ' ');

/** Closing stages that are not a sale, per type: the lost stages plus internet's other outcomes. */
const NOT_SOLD_STAGES: Readonly<Record<string, readonly string[]>> = {
  ...ANALYTICS_LOST_STAGES,
  internet: ['lost', 'non_serviceable_address', 'existing_shaw', 'old_due'],
};

const TIME_TO_WIN_LABELS: Readonly<Record<string, string>> = {
  same_day: 'Same day',
  '1_3': '1–3 days',
  '4_7': '4–7 days',
  '8_14': '8–14 days',
  '15_30': '15–30 days',
  over_30: 'Over 30 days',
};

const sourceName = (key: string) => (key === '(none)' ? 'No UTM source' : key);

function percentText(part: number, whole: number): string {
  return whole === 0 ? '0%' : `${Math.round((part / whole) * 100)}%`;
}

function daysText(days: number | null): string {
  if (days === null) return '—';
  if (days < 1) return 'same day';
  return `${days} day${days === 1 ? '' : 's'}`;
}

function hoursText(hours: number | null): string {
  if (hours === null) return '—';
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))} min`;
  if (hours < 48) return `${hours} h`;
  return `${Math.round((hours / 24) * 10) / 10} days`;
}

/** Sources and partners the dashboard card lists; the full table has the rest. */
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
      accessToken && workspaceId ? () => getLeadsSummary(accessToken, workspaceId) : undefined,
    [accessToken, workspaceId],
  );
  const summary = useResource(loadSummary);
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
  const members = useResource(loadMembers).data?.members ?? [];
  const loadPlans = useMemo(
    () =>
      accessToken && workspaceId
        ? () => listPlans(accessToken, workspaceId, { includeInactive: 'true' })
        : undefined,
    [accessToken, workspaceId],
  );
  const plans = useResource(loadPlans).data?.plans ?? [];
  const firstName = members
    .find((member) => member.isSelf)
    ?.displayName?.trim()
    .split(/\s+/)[0];

  const query = useMemo(() => analyticsQueryOf(state, leadType), [state, leadType]);
  // Only a specific or default type needs the catalogue to resolve its fallback.
  // Keep this boolean stable when the summary arrives on the all-types view.
  const typeReady = state.type === 'all' || summary.data !== undefined;
  const loadAnalytics = useMemo(
    () =>
      accessToken && workspaceId && typeReady
        ? () => getAnalytics(accessToken, workspaceId, query)
        : undefined,
    [accessToken, workspaceId, typeReady, query],
  );
  const analytics = useResource(loadAnalytics);
  // Loaded here, not in the card: the card is drawn inside the skeleton and
  // then in the page, and must not ask again when it moves.
  const followUps = useFollowUpsDue(workspaceSlug);
  const data = analytics.data;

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
    <div className="crm-dashboard flex flex-col gap-6">
      <header className="flex flex-col gap-3">
        <h2 className="text-xl font-semibold tracking-tight">
          {firstName ? `Welcome back, ${firstName}!` : 'Welcome back!'}
        </h2>
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
          <p className="min-w-0 flex-1 basis-64 text-sm text-muted-foreground">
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
          <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-2">
            <FilterBar
              state={state}
              leadType={leadType}
              onChange={update}
              options={{
                types,
                sources: (data?.sources ?? [])
                  .map((entry) => entry.key)
                  .filter((key) => key !== '(none)'),
                partners: data?.partners ?? [],
                members: members.map((member) => ({
                  actorId: member.actorId,
                  name: member.isSelf ? 'You' : memberName(member),
                })),
                plans: plans
                  .filter((plan) => leadType === undefined || plan.leadType === leadType)
                  .map((plan) => ({ id: plan.id, name: plan.name })),
              }}
            />
            <FieldFilters
              catalog={properties.catalog}
              leadType={leadType}
              filters={state.where ?? []}
              onChange={(where) =>
                update({ ...state, where: where.length > 0 ? where : undefined })
              }
            />
          </div>
        </div>
      </header>

      {summary.error || analytics.error ? (
        <p role="alert" className="text-sm text-muted-foreground">
          {describeError(summary.error ? summary.failure : analytics.failure, 'load the dashboard')}
        </p>
      ) : null}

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
            leadType={leadType}
            workspaceSlug={workspaceSlug}
            compare={compareWords(state.compare)}
          />
          <Charts data={data} leadType={leadType} workspaceSlug={workspaceSlug} members={members}>
            <FollowUpsDue workspaceSlug={workspaceSlug} due={followUps} />
          </Charts>
          <OperationalKpis
            data={data}
            workspaceSlug={workspaceSlug}
            compare={compareWords(state.compare)}
          />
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
      <h2
        className="flex items-center gap-2 text-sm font-normal text-muted-foreground"
        title={hint}
      >
        <Icon className="size-4 shrink-0" aria-hidden="true" />
        {label}
      </h2>
      {/* What the number counts: on hover, and read out, without a line under every tile. */}
      {hint ? <p className="sr-only">{hint}</p> : null}
      <p
        className={cn(
          'font-semibold tracking-tight tabular-nums sm:text-3xl',
          compact ? 'text-xl' : 'text-2xl',
        )}
      >
        {value}
      </p>
      {children}
    </>
  );
  return (
    <div
      className={cn('crm-stat flex min-w-0 flex-col gap-2 py-3', compact ? 'px-3 sm:px-5' : 'px-5')}
    >
      {href ? (
        <Link
          href={href}
          className="-m-2 flex flex-col gap-2 rounded-lg p-2 transition-colors hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring"
        >
          {body}
        </Link>
      ) : (
        body
      )}
    </div>
  );
}

function Kpis({
  data,
  leadType,
  workspaceSlug,
  compare,
}: {
  data: AnalyticsResponse;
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
  const typeHref = leadType ? leadsHref(workspaceSlug, { type: leadType }) : undefined;

  return (
    <section aria-label="Key figures" className="flex flex-col gap-4">
      <div className="crm-kpi-strip crm-kpi-strip-compact grid grid-cols-2 rounded-xl border bg-card lg:grid-cols-4">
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

function OperationalKpis({
  data,
  workspaceSlug,
  compare,
}: {
  data: AnalyticsResponse;
  workspaceSlug: string;
  compare: CompareWords;
}) {
  const { kpis, commission } = data;
  const received = data.statuses.commission.find((entry) => entry.key === 'received')?.total ?? 0;
  const outstanding = data.statuses.commission
    .filter((entry) => !['received', 'clawback', '(not set)'].includes(entry.key))
    .reduce((sum, entry) => sum + entry.total, 0);
  // Money figures appear once the site records them: a card of zeros says nothing.
  const showPaid = kpis.paid.current > 0 || hasRecorded(data.statuses.payment);
  const showCarrier = hasRecorded(data.statuses.commission);

  if (!showPaid && !showCarrier && !commission) return null;

  return (
    <section aria-label="Additional figures" className="flex flex-col gap-4">
      {showPaid || showCarrier ? (
        <div className="crm-kpi-strip crm-kpi-strip-secondary grid rounded-xl border bg-card sm:grid-cols-3">
          {showPaid ? (
            <Kpi
              icon={WalletIcon}
              label="Paid"
              value={numberFormat.format(kpis.paid.current)}
              hint="Created in the period and marked paid"
            >
              <Delta value={kpis.paid} compare={compare} />
            </Kpi>
          ) : null}
          {showCarrier ? (
            <Kpi
              icon={CoinsIcon}
              label="Carrier commission"
              value={`${numberFormat.format(received)} received`}
              hint={`${numberFormat.format(outstanding)} outstanding, orders created in the period`}
            />
          ) : null}
        </div>
      ) : null}

      {commission ? (
        commission.anyPlanHasCommission ? (
          <div
            aria-label="Commission (owner only)"
            role="group"
            className="crm-kpi-strip crm-kpi-strip-secondary grid rounded-xl border bg-card sm:grid-cols-3"
          >
            <Kpi
              icon={CoinsIcon}
              label="Commission earned"
              value={moneyFormat.format(commission.earnedMinor.current / 100)}
              hint="On leads won in the period (won date: first move to a won stage, else created)"
            >
              <Delta
                value={commission.earnedMinor}
                compare={compare}
                format={(minor) => moneyFormat.format(minor / 100)}
              />
            </Kpi>
            <Kpi
              icon={CoinsIcon}
              label="Expected commission"
              value={moneyFormat.format(commission.expectedMinor / 100)}
              hint="Open leads created in the period"
            />
            <Kpi
              icon={CoinsIcon}
              label="Won without a commission"
              value={numberFormat.format(commission.wonWithoutCommission)}
              hint="No plan matched, or its plan has none"
            />
          </div>
        ) : (
          <p className="px-1 text-xs text-muted-foreground">
            Commission figures appear here once a plan has a commission.{' '}
            <Link
              href={`/w/${workspaceSlug}/settings/plans`}
              className="text-primary underline underline-offset-2"
            >
              Set commission on plans in Settings → Plans
            </Link>
            .
          </p>
        )
      ) : null}
    </section>
  );
}

function Charts({
  data,
  leadType,
  workspaceSlug,
  members,
  children,
}: {
  data: AnalyticsResponse;
  leadType: string | undefined;
  workspaceSlug: string;
  members: readonly Parameters<typeof memberName>[0][];
  children: ReactNode;
}) {
  const comparing = data.comparison !== null;
  const notSold = data.stages
    .filter(
      (entry) => entry.total > 0 && (NOT_SOLD_STAGES[entry.leadType] ?? []).includes(entry.stage),
    )
    .sort((a, b) => b.total - a.total)
    .map((entry) => ({
      key: `${entry.leadType}:${entry.stage}`,
      label: leadStageLabel(entry.leadType, entry.stage),
      total: entry.total,
    }));
  const steps = leadType
    ? analyticsFunnel(
        leadType,
        data.stages.filter((entry) => entry.leadType === leadType),
      )
    : [];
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
  const trendTotal = data.trend.reduce((sum, entry) => sum + entry.current, 0);
  // A card whose only content is "No plan matched" or "Not set" is left out until
  // the site records the thing it charts.
  const showMix = data.mix.plans.some((entry) => entry.planId !== null) || mix.length > 1;
  const showStatus = hasRecorded(data.statuses.payment) || hasRecorded(data.statuses.commission);
  const showCommissionTrend = Boolean(
    data.commissionTrend && data.commission?.anyPlanHasCommission,
  );
  // Team fills the row when it would sit alone on it.
  const teamAlone = (Number(showMix) + Number(showStatus) + Number(showCommissionTrend)) % 2 === 0;

  return (
    <div className="grid gap-6">
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1.9fr)_minmax(0,1fr)]">
        <ChartCard
          id="chart-trend"
          title="New leads over time"
          description={`New leads per ${data.group}`}
          emptyState={
            trendTotal === 0 ? (
              <EmptyState
                icon={<ChartLineIcon />}
                title="No new leads in this period"
                description="Try a longer period to see the trend."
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
                <span className="size-2 rounded-full bg-foreground" />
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
          title="Sources and partners"
          description="Top sources and partners in the period."
          action={<SourcesFullTable workspaceSlug={workspaceSlug} />}
          empty={
            data.sources.length === 0 && data.partners.length === 0
              ? 'No leads in this period.'
              : undefined
          }
          summary={{
            columns: ['Source or partner', 'Leads'],
            rows: [
              ...data.sources
                .slice(0, DASHBOARD_TOP_SOURCES)
                .map((entry) => [
                  entry.key === '(none)' ? 'No UTM source' : entry.key,
                  entry.total,
                ]),
              ...data.partners
                .slice(0, DASHBOARD_TOP_SOURCES)
                .map((entry) => [`Partner ${entry.name ?? entry.code}`, entry.total]),
            ],
          }}
        >
          <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-1">
            <div>
              <h3 className="mb-2 text-sm font-medium">Sources</h3>
              <BarList
                label="Top sources"
                items={data.sources.slice(0, DASHBOARD_TOP_SOURCES).map((entry) => ({
                  key: entry.key,
                  label: entry.key === '(none)' ? 'No UTM source' : entry.key,
                  total: entry.total,
                }))}
              />
            </div>
            <div>
              <h3 className="mb-2 text-sm font-medium">Partners</h3>
              {data.partners.length === 0 ? (
                <p className="text-sm text-muted-foreground">No partner leads in this period.</p>
              ) : (
                <BarList
                  label="Top partners"
                  items={data.partners.slice(0, DASHBOARD_TOP_SOURCES).map((entry) => ({
                    key: entry.code,
                    label: entry.name ?? entry.code,
                    ...(entry.name ? { detail: entry.code } : {}),
                    total: entry.total,
                  }))}
                />
              )}
            </div>
          </div>
        </ChartCard>
      </div>
      <div className="grid gap-6 xl:grid-cols-2">
        {children}
        {data.sourceSales.length > 0 ? (
          <ChartCard
            id="chart-source-sales"
            drawingIsAccessible
            title="Sales by source"
            description="New leads from each source in the period, how many are won, and the win rate."
            summary={{
              columns: ['Source', 'Leads', 'Won', 'Win rate'],
              rows: data.sourceSales.map((entry) => [
                sourceName(entry.key),
                entry.total,
                entry.won,
                percentText(entry.won, entry.total),
              ]),
            }}
          >
            <BarList
              label="Sales by source"
              items={data.sourceSales.map((entry) => ({
                key: entry.key,
                label: sourceName(entry.key),
                detail: `${numberFormat.format(entry.won)} won · ${percentText(entry.won, entry.total)}`,
                total: entry.total,
              }))}
            />
          </ChartCard>
        ) : null}
        {notSold.length > 0 ? (
          <ChartCard
            id="chart-not-sold"
            drawingIsAccessible
            title="Why leads didn't buy"
            description="New leads in the period that ended at a closing stage other than won."
            summary={{
              columns: ['Stage', 'Leads'],
              rows: notSold.map((entry) => [entry.label, entry.total]),
            }}
          >
            <BarList label="Why leads didn't buy" items={notSold} />
          </ChartCard>
        ) : null}
        {data.timeToWin.won > 0 ? (
          <ChartCard
            id="chart-time-to-win"
            drawingIsAccessible
            title="Time to win"
            description="Days from a lead arriving to it being won, for leads won in the period."
            summary={{
              columns: ['Days', 'Won leads'],
              rows: data.timeToWin.buckets.map((entry) => [
                TIME_TO_WIN_LABELS[entry.key] ?? entry.key,
                entry.total,
              ]),
            }}
          >
            <p className="mb-3 text-sm text-muted-foreground">
              Typical:{' '}
              <span className="text-lg font-semibold text-foreground tabular-nums">
                {daysText(data.timeToWin.medianDays)}
              </span>{' '}
              · {numberFormat.format(data.timeToWin.won)} won
            </p>
            <BarList
              label="Time to win"
              items={data.timeToWin.buckets.map((entry) => ({
                key: entry.key,
                label: TIME_TO_WIN_LABELS[entry.key] ?? entry.key,
                total: entry.total,
              }))}
            />
          </ChartCard>
        ) : null}
        {data.firstResponse.leads > 0 ? (
          <ChartCard
            id="chart-first-response"
            drawingIsAccessible
            title="First response time"
            description="How soon someone first worked a new lead (a note, stage change or edit). Faster replies win more."
            summary={{
              columns: ['Measure', 'Leads'],
              rows: [
                ['Within an hour', data.firstResponse.withinHour],
                ['Within a day', data.firstResponse.withinDay],
                ['Not worked yet', data.firstResponse.never],
              ],
            }}
          >
            <p className="mb-3 text-sm text-muted-foreground">
              Typical:{' '}
              <span className="text-lg font-semibold text-foreground tabular-nums">
                {hoursText(data.firstResponse.medianHours)}
              </span>
            </p>
            <BarList
              label="First response time"
              items={[
                {
                  key: 'hour',
                  label: 'Within an hour',
                  detail: percentText(data.firstResponse.withinHour, data.firstResponse.leads),
                  total: data.firstResponse.withinHour,
                },
                {
                  key: 'day',
                  label: 'Within a day',
                  detail: percentText(data.firstResponse.withinDay, data.firstResponse.leads),
                  total: data.firstResponse.withinDay,
                },
                {
                  key: 'never',
                  label: 'Not worked yet',
                  detail: percentText(data.firstResponse.never, data.firstResponse.leads),
                  total: data.firstResponse.never,
                },
              ]}
            />
          </ChartCard>
        ) : null}
        {data.cities.length > 0 ? (
          <ChartCard
            id="chart-cities"
            drawingIsAccessible
            title="Leads by city"
            description="The cities with the most new leads in the period, and how many are won."
            summary={{
              columns: ['City', 'Leads', 'Won'],
              rows: data.cities.map((entry) => [entry.key, entry.total, entry.won]),
            }}
          >
            <BarList
              label="Leads by city"
              items={data.cities.map((entry) => ({
                key: entry.key,
                label: entry.key,
                detail: `${numberFormat.format(entry.won)} won`,
                total: entry.total,
              }))}
            />
          </ChartCard>
        ) : null}
        <ChartCard
          id="chart-funnel"
          drawingIsAccessible
          title="Funnel by stage"
          description="Leads created in the period that reached each stage, with the share of the step before."
          empty={
            !leadType
              ? 'Choose a lead type to see its funnel.'
              : steps.length === 0 || (steps[0]?.reached ?? 0) === 0
                ? 'No leads in this period.'
                : undefined
          }
          summary={{
            columns: ['Stage', 'Reached', 'From the step before'],
            rows: steps.map((step) => [
              leadType ? leadStageLabel(leadType, step.stage) : step.stage,
              step.reached,
              step.conversion === null ? '' : percentFormat.format(step.conversion),
            ]),
          }}
        >
          {leadType ? (
            <Funnel
              steps={steps}
              stageLabel={(stage) => leadStageLabel(leadType, stage)}
              hrefOf={(stage) => leadsHref(workspaceSlug, { type: leadType, stage })}
            />
          ) : null}
        </ChartCard>

        {showMix ? (
          <ChartCard
            id="chart-mix"
            drawingIsAccessible
            title="Mix"
            description={
              leadType === 'sim_order'
                ? 'Orders by plan, and eSIM against physical SIM.'
                : leadType === undefined
                  ? 'Leads by plan, and by lead type.'
                  : 'Leads by plan.'
            }
            empty={
              data.mix.plans.length === 0 && mix.length === 0
                ? 'No orders in this period.'
                : undefined
            }
            summary={{
              columns: ['Part', 'Leads'],
              rows: [
                ...data.mix.plans.map((entry) => [entry.name, entry.total]),
                ...mix.map((entry) => [entry.label, entry.total]),
              ],
            }}
          >
            <div className="flex flex-col gap-6">
              {data.mix.plans.length > 0 ? (
                <BarList
                  label="Plans"
                  items={data.mix.plans.map((entry) => ({
                    key: entry.planId ?? 'none',
                    label: entry.name,
                    total: entry.total,
                  }))}
                />
              ) : null}
              {mix.length > 0 ? <Donut data={mix} /> : null}
            </div>
          </ChartCard>
        ) : null}

        {showStatus ? (
          <ChartCard
            id="chart-status"
            title="Payment and commission status"
            description="Orders created in the period, by payment status and by carrier commission status."
            empty={
              data.statuses.payment.length === 0 && data.statuses.commission.length === 0
                ? 'No orders in this period.'
                : undefined
            }
            summary={{
              columns: ['Status', 'Orders'],
              rows: [
                ...data.statuses.payment.map((entry) => [
                  `Payment: ${statusLabel(entry.key)}`,
                  entry.total,
                ]),
                ...data.statuses.commission.map((entry) => [
                  `Commission: ${statusLabel(entry.key)}`,
                  entry.total,
                ]),
              ],
            }}
          >
            <StatusBars
              rows={[
                {
                  label: 'Payment',
                  parts: data.statuses.payment.map((entry) => ({
                    key: `payment:${entry.key}`,
                    label: statusLabel(entry.key),
                    total: entry.total,
                  })),
                },
                {
                  label: 'Commission',
                  parts: data.statuses.commission.map((entry) => ({
                    key: `commission:${entry.key}`,
                    label: statusLabel(entry.key),
                    total: entry.total,
                  })),
                },
              ]}
            />
          </ChartCard>
        ) : null}

        {data.commissionTrend && data.commission?.anyPlanHasCommission ? (
          <ChartCard
            id="chart-commission"
            title="Commission earned over time"
            description={`Per ${data.group}, by won date. Owner only.`}
            empty={
              data.commissionTrend.every((entry) => entry.earnedMinor === 0)
                ? 'No commission earned in this period.'
                : undefined
            }
            summary={{
              columns: ['Bucket', 'Earned'],
              rows: data.commissionTrend.map((entry) => [
                bucketLabel(entry.bucket, data.group),
                moneyFormat.format(entry.earnedMinor / 100),
              ]),
            }}
          >
            <MoneyBars data={data.commissionTrend} group={data.group} />
          </ChartCard>
        ) : null}

        <Card className={cn('min-w-0', teamAlone && 'xl:col-span-2')}>
          <CardContent className="flex flex-col gap-3">
            <div>
              <h2 className="text-base font-medium">Team</h2>
              <p className="text-sm text-muted-foreground">
                Leads created in the period per assignee, those won, and their overdue follow-ups.
              </p>
            </div>
            {data.team.length === 0 ? (
              <p className="text-sm text-muted-foreground">No leads in this period.</p>
            ) : (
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
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

/** Whether any order carries a status other than "not set". */
function hasRecorded(statuses: readonly { key: string; total: number }[]): boolean {
  return statuses.some((entry) => entry.key !== '(not set)' && entry.total > 0);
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
  return useResource(load);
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
    <Card className="min-w-0">
      <div className="crm-card-heading">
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
          <ul className="-mx-2 divide-y">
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
                <li key={task.id}>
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

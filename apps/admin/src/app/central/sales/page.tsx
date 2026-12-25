'use client';

import { useReportSettings } from '../../../components/report-settings';
import { toast } from '../../../lib/toast';
import type { CentralSettingsResponse } from '@gt-sales/contracts';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  centralSalesRequestSchema,
  type CentralSalesRequest,
  type CentralSalesResponse,
  type StaffWorkspace,
} from '@gt-sales/contracts';
import {
  DownloadIcon,
  InboxIcon,
  ShoppingCartIcon,
  BadgeCheckIcon,
  ChartNoAxesColumnIcon,
} from 'lucide-react';
import { Button, Input } from '@gt-sales/ui';
import {
  CentralHeading,
  CentralMetrics,
  CentralNotice,
  CentralTable,
} from '../../../components/central-ui';
import { SiteName } from '../../../components/central-settings';
import { LoadingSkeleton } from '../../../components/crm/loading-skeleton';
import { useCentralSites } from '../../../components/central-sites';
import { useStaffSession } from '../../../components/staff-session-provider';
import { useCentralResource, type CentralAnswers } from '../../../components/central-context';
import { centralSales } from '../../../lib/api';

const salesAnswers: CentralAnswers<CentralSalesResponse> = new WeakMap();

const metrics = [
  ['leads', 'New leads', InboxIcon],
  ['orders', 'New orders', ShoppingCartIcon],
  ['won', 'Won leads', BadgeCheckIcon],
  ['sales', 'Sales', ChartNoAxesColumnIcon],
] as const;
const day = (daysAgo: number) =>
  new Date(Date.now() - daysAgo * 86400000).toISOString().slice(0, 10);

export default function SalesPage() {
  const { data, error, reload } = useCentralSites();
  const { accessToken } = useStaffSession();
  const defaults = useReportSettings(accessToken);
  if (error)
    return (
      <CentralNotice
        error
        action={
          <Button variant="outline" size="sm" onClick={reload}>
            Retry
          </Button>
        }
      >
        Unable to load sites.
      </CentralNotice>
    );
  if (!data || !accessToken) return <LoadingSkeleton label="Loading sites…" variant="table" />;
  if (!data.workspaces.length) return <CentralNotice>No sites assigned.</CentralNotice>;
  if (defaults.error)
    return (
      <p role="alert">
        Couldn’t load report defaults. <Button onClick={() => void defaults.reload()}>Retry</Button>
      </p>
    );
  if (!defaults.data) return <LoadingSkeleton label="Loading report…" variant="report" />;
  return <Sales sites={data.workspaces} token={accessToken} defaults={defaults.data} />;
}

function Sales({
  sites,
  token,
  defaults,
}: {
  sites: StaffWorkspace[];
  token: string;
  defaults: CentralSettingsResponse;
}) {
  const [filter, setFilter] = useState<CentralSalesRequest>(() => ({
    workspaceIds: sites.length <= 32 ? sites.map((s) => s.id) : [],
    from: day(defaults.days - 1),
    to: day(0),
    status: defaults.status,
  }));
  const valid = centralSalesRequestSchema.safeParse(filter).success;
  return (
    <div className="flex flex-col gap-5">
      <CentralHeading
        title="Sales overview"
        description="Compare lead and sales totals across your sites."
      />
      <section
        aria-labelledby="sales-filters"
        className="crm-insight-surface crm-insight-filter flex flex-col gap-4 p-4"
      >
        <div>
          <h2 id="sales-filters" className="text-sm font-semibold">
            Report filters
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            UTC calendar days, including both dates. Choose up to 32 sites and 366 days.
          </p>
        </div>
        <div className="grid gap-3 text-[13px] sm:grid-cols-3">
          <label>
            From
            <Input
              type="date"
              className="mt-1 bg-card"
              value={filter.from}
              onChange={(e) => setFilter({ ...filter, from: e.target.value })}
            />
          </label>
          <label>
            Through
            <Input
              type="date"
              className="mt-1 bg-card"
              value={filter.to}
              onChange={(e) => setFilter({ ...filter, to: e.target.value })}
            />
          </label>
          <label>
            Form status
            <select
              className="mt-1 block h-9 w-full rounded-md border bg-card px-3"
              value={filter.status}
              onChange={(e) => {
                const status = e.target.value;
                if (status === 'all' || status === 'incomplete' || status === 'submitted')
                  setFilter({ ...filter, status });
              }}
            >
              <option value="all">All forms</option>
              <option value="incomplete">Incomplete</option>
              <option value="submitted">Submitted</option>
            </select>
          </label>
        </div>
        <fieldset className="flex flex-wrap gap-2 text-[13px]">
          <legend className="mb-2 font-medium">Sites</legend>
          {sites.map((site) => (
            <label
              key={site.id}
              className="flex items-center gap-2 rounded-lg border bg-card px-3 py-2"
            >
              <input
                type="checkbox"
                className="size-4 accent-primary"
                checked={filter.workspaceIds.includes(site.id)}
                onChange={(e) =>
                  setFilter({
                    ...filter,
                    workspaceIds: e.target.checked
                      ? [...filter.workspaceIds, site.id]
                      : filter.workspaceIds.filter((id) => id !== site.id),
                  })
                }
              />
              {site.name}
            </label>
          ))}
        </fieldset>
      </section>
      {valid ? (
        <Results key={JSON.stringify(filter)} filter={filter} sites={sites} token={token} />
      ) : (
        <CentralNotice error>Select 1–32 sites and a valid range of up to 366 days.</CentralNotice>
      )}
    </div>
  );
}

function ExportReport({ token, filter }: { token: string; filter: CentralSalesRequest }) {
  const [busy, setBusy] = useState(false);
  const active = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const download = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const result = await centralSales(token, { ...filter, exportCsv: true });
      if (!active.current) return;
      if (!result.csv) throw new Error('CSV unavailable');
      const url = URL.createObjectURL(new Blob([result.csv], { type: 'text/csv;charset=utf-8' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = `sales-${filter.from}-${filter.to}.csv`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      if (!active.current) return;
      toast(
        'Couldn’t export this report. Check your export access on every selected site and retry.',
        { tone: 'error' },
      );
    } finally {
      if (active.current) setBusy(false);
    }
  };
  return (
    <Button disabled={busy} variant="outline" onClick={() => void download()}>
      <DownloadIcon aria-hidden="true" />
      {busy ? 'Preparing CSV…' : 'Export CSV'}
    </Button>
  );
}

function Results({
  filter,
  sites,
  token,
}: {
  filter: CentralSalesRequest;
  sites: StaffWorkspace[];
  token: string;
}) {
  const load = useMemo(() => () => centralSales(token, filter), [token, filter]);
  const { data, error, reload } = useCentralResource(salesAnswers, JSON.stringify(filter), load);
  if (error)
    return (
      <CentralNotice
        error
        action={
          <Button variant="outline" size="sm" onClick={() => void reload()}>
            Retry
          </Button>
        }
      >
        Couldn’t verify or load every site.
      </CentralNotice>
    );
  if (!data) return <LoadingSkeleton label="Calculating totals…" variant="report" />;
  return (
    <>
      <CentralMetrics
        label="Sales totals"
        metrics={metrics.map(([key, label, icon]) => ({ label, icon, value: data.totals[key] }))}
      />
      <section aria-labelledby="site-sales-report" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="site-sales-report" className="text-sm font-semibold">
            Site report
          </h2>
          <ExportReport token={token} filter={filter} />
        </div>
        <CentralTable
          aria-label="Sales by site"
          className="w-full whitespace-nowrap text-right tabular-nums"
        >
          <thead>
            <tr>
              <th scope="col" className="px-4 py-3 text-left">
                Site
              </th>
              {metrics.map(([key, label]) => (
                <th key={key} scope="col" className="px-4 py-3">
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.sites.map((row) => {
              const site = sites.find((entry) => entry.id === row.workspaceId);
              return (
                <tr className="border-t" key={row.workspaceId}>
                  <th scope="row" className="p-4 text-left font-medium">
                    {site ? <SiteName site={site} /> : null}
                  </th>
                  {metrics.map(([key]) => (
                    <td key={key} className="p-4">
                      {row[key].toLocaleString()}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </CentralTable>
      </section>
      <p className="mt-4 max-w-3xl text-sm text-muted-foreground">
        New leads follow each site’s creation and stage rules. Won leads use the first winning stage
        change, falling back to creation for imported records. New orders and sales are the SIM,
        internet and mobility subset of new and won leads respectively.
      </p>
    </>
  );
}

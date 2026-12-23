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
import { Button, Input } from '@gt-sales/ui';
import { useCentralSites } from '../../../components/central-sites';
import { useStaffSession } from '../../../components/staff-session-provider';
import { useCentralResource, type CentralAnswers } from '../../../components/central-context';
import { centralSales } from '../../../lib/api';

const salesAnswers: CentralAnswers<CentralSalesResponse> = new WeakMap();

const metrics = [
  ['leads', 'New leads'],
  ['orders', 'New orders'],
  ['won', 'Won leads'],
  ['sales', 'Sales'],
] as const;
const day = (daysAgo: number) =>
  new Date(Date.now() - daysAgo * 86400000).toISOString().slice(0, 10);

export default function SalesPage() {
  const { data, error } = useCentralSites();
  const { accessToken } = useStaffSession();
  const defaults = useReportSettings(accessToken);
  if (error) return <p role="alert">Unable to load sites.</p>;
  if (!data || !accessToken) return <p role="status">Loading sites…</p>;
  if (!data.workspaces.length) return <p>No sites assigned.</p>;
  if (defaults.error)
    return (
      <p role="alert">
        Couldn’t load report defaults. <Button onClick={() => void defaults.reload()}>Retry</Button>
      </p>
    );
  if (!defaults.data) return <p role="status">Loading report…</p>;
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
    <>
      <h1 className="text-2xl font-semibold">Sales overview</h1>
      <p className="mb-6 mt-1 text-sm text-muted-foreground">
        UTC calendar days, including both dates. Choose up to 32 sites and 366 days.
      </p>
      <div className="grid gap-3 text-sm sm:grid-cols-3">
        <label>
          From
          <Input
            type="date"
            className="mt-1 bg-background"
            value={filter.from}
            onChange={(e) => setFilter({ ...filter, from: e.target.value })}
          />
        </label>
        <label>
          Through
          <Input
            type="date"
            className="mt-1 bg-background"
            value={filter.to}
            onChange={(e) => setFilter({ ...filter, to: e.target.value })}
          />
        </label>
        <label>
          Form status
          <select
            className="mt-1 block h-9 w-full rounded-md border bg-background px-3"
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
      <fieldset className="my-5 flex flex-wrap gap-3 text-sm">
        <legend className="mb-2 font-medium">Sites</legend>
        {sites.map((site) => (
          <label
            key={site.id}
            className="flex items-center gap-2 rounded-lg border bg-background px-3 py-2"
          >
            <input
              type="checkbox"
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
      {valid ? (
        <Results key={JSON.stringify(filter)} filter={filter} sites={sites} token={token} />
      ) : (
        <p role="alert">Select 1–32 sites and a valid range of up to 366 days.</p>
      )}
    </>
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
      <p role="alert">
        Couldn’t verify or load every site.{' '}
        <Button variant="outline" onClick={() => void reload()}>
          Retry
        </Button>
      </p>
    );
  if (!data) return <p role="status">Calculating totals…</p>;
  return (
    <>
      <dl className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4">
        {metrics.map(([key, label]) => (
          <div key={key} className="rounded-xl border bg-background p-4">
            <dt className="text-sm text-muted-foreground">{label}</dt>
            <dd className="mt-2 text-3xl font-semibold tabular-nums">
              {data.totals[key].toLocaleString()}
            </dd>
          </div>
        ))}
      </dl>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">Site report</h2>
        <ExportReport token={token} filter={filter} />
      </div>
      <div className="overflow-x-auto rounded-xl border bg-background">
        <table
          aria-label="Sales by site"
          className="w-full whitespace-nowrap text-right text-sm tabular-nums"
        >
          <thead className="bg-muted">
            <tr>
              <th className="p-4 text-left">Site</th>
              {metrics.map(([key, label]) => (
                <th key={key} className="p-4">
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.sites.map((row) => (
              <tr className="border-t" key={row.workspaceId}>
                <th scope="row" className="p-4 text-left font-medium">
                  {sites.find((s) => s.id === row.workspaceId)?.name}
                </th>
                {metrics.map(([key]) => (
                  <td key={key} className="p-4">
                    {row[key].toLocaleString()}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-4 max-w-3xl text-sm text-muted-foreground">
        New leads follow each site’s creation and stage rules. Won leads use the first winning stage
        change, falling back to creation for imported records. New orders and sales are the SIM,
        internet and mobility subset of new and won leads respectively.
      </p>
    </>
  );
}

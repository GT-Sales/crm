'use client';

import { useMemo, useState } from 'react';
import type { CentralSettingsResponse } from '@gt-sales/contracts';
import { Button } from '@gt-sales/ui';
import { CalendarDaysIcon, SlidersHorizontalIcon } from 'lucide-react';
import { centralSettings } from '../lib/api';
import { useCentralResource, type CentralAnswers } from './central-context';
import { toastPromise } from '../lib/toast';
import { CentralHeading, CentralNotice } from './central-ui';
import { LoadingSkeleton } from './crm/loading-skeleton';

const settingsAnswers: CentralAnswers<CentralSettingsResponse> = new WeakMap();

export function useReportSettings(token?: string) {
  return useCentralResource(
    settingsAnswers,
    'settings',
    useMemo(
      () => (token ? () => centralSettings(token, { operation: 'read' }) : undefined),
      [token],
    ),
  );
}

export function ReportSettings({ token }: { token: string }) {
  const { data, loading, error, mutate, reload } = useReportSettings(token);
  if (error)
    return (
      <CentralNotice
        error
        action={
          <Button variant="outline" size="sm" onClick={() => void reload()}>
            Retry settings
          </Button>
        }
      >
        Couldn’t load the shared report defaults.
      </CentralNotice>
    );
  if (!data) return <LoadingSkeleton label="Loading settings…" variant="report" />;
  return (
    <Defaults
      key={data.revision}
      settings={data}
      refreshing={loading}
      token={token}
      refresh={reload}
      saved={(result) => mutate(() => result)}
    />
  );
}

function Defaults({
  settings,
  refreshing,
  token,
  refresh,
  saved,
}: {
  settings: CentralSettingsResponse;
  refreshing: boolean;
  token: string;
  refresh: () => Promise<void>;
  saved: (result: CentralSettingsResponse) => void;
}) {
  const [days, setDays] = useState(settings.days);
  const [status, setStatus] = useState(settings.status);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const next = await toastPromise(
        centralSettings(token, { operation: 'save', days, status, revision: settings.revision }),
        {
          loading: 'Updating shared defaults…',
          success: 'Report defaults saved.',
          error: 'Changes were not saved. Check the latest defaults and try again.',
        },
      );
      saved(next);
    } catch {
      await refresh();
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-6">
      <CentralHeading
        title="Shared report defaults"
        description="Set the reporting period and form status everyone sees when opening the Central sales report."
      />
      <div className="grid max-w-4xl gap-4 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <section
          aria-label="Default report filters"
          className="crm-insight-surface flex flex-col gap-5 p-4 sm:p-5"
        >
          <fieldset disabled={busy}>
            <legend className="mb-2 text-sm font-medium">Reporting period</legend>
            <div className="flex flex-wrap gap-2">
              {([7, 30, 90] as const).map((n) => (
                <label
                  key={n}
                  className="flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-[13px] has-[:checked]:border-primary/50 has-[:checked]:bg-primary/5"
                >
                  <input
                    className="accent-primary"
                    type="radio"
                    name="days"
                    checked={n === days}
                    onChange={() => setDays(n)}
                  />
                  Last {n} days
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset disabled={busy}>
            <legend className="mb-2 text-sm font-medium">Form status</legend>
            <div className="flex flex-wrap gap-2">
              {(['all', 'submitted', 'incomplete'] as const).map((s) => (
                <label
                  key={s}
                  className="flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-[13px] capitalize has-[:checked]:border-primary/50 has-[:checked]:bg-primary/5"
                >
                  <input
                    className="accent-primary"
                    type="radio"
                    name="status"
                    checked={s === status}
                    onChange={() => setStatus(s)}
                  />
                  {s}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="flex flex-wrap items-center gap-3 border-t pt-4">
            <Button
              disabled={
                busy || refreshing || (days === settings.days && status === settings.status)
              }
              onClick={() => void save()}
            >
              Save shared defaults
            </Button>
            <p className="text-xs text-muted-foreground">
              Site dashboards keep their own settings.
            </p>
          </div>
        </section>
        <aside className="crm-insight-surface crm-insight-filter self-start p-4 sm:p-5">
          <h2 className="mb-3 text-sm font-semibold">Sales report preview</h2>
          <dl className="flex flex-col divide-y text-[13px]">
            <div className="flex items-center gap-2 py-3">
              <CalendarDaysIcon
                className="size-4 shrink-0 text-muted-foreground"
                aria-hidden="true"
              />
              <dt className="flex-1 text-muted-foreground">Reporting period</dt>
              <dd className="font-medium">Last {days} days</dd>
            </div>
            <div className="flex items-center gap-2 py-3">
              <SlidersHorizontalIcon
                className="size-4 shrink-0 text-muted-foreground"
                aria-hidden="true"
              />
              <dt className="flex-1 text-muted-foreground">Form status</dt>
              <dd className="font-medium capitalize">{status === 'all' ? 'All forms' : status}</dd>
            </div>
          </dl>
        </aside>
      </div>
    </div>
  );
}

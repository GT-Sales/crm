'use client';

import { useMemo, useState } from 'react';
import type { CentralSettingsResponse } from '@gt-sales/contracts';
import { Button } from '@gt-sales/ui';
import { centralSettings } from '../lib/api';
import { useCentralResource, type CentralAnswers } from './central-context';
import { toastPromise } from '../lib/toast';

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
  if (error) return <Button onClick={() => void reload()}>Retry settings</Button>;
  if (!data) return <p role="status">Loading settings…</p>;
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
    <section className="max-w-xl rounded-xl border bg-background p-6">
      <h1 className="text-xl font-semibold">Shared report defaults</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        These filters apply to everyone who opens the central sales report. Site dashboards keep
        their own settings.
      </p>
      <fieldset disabled={busy} className="my-6 space-y-3">
        <legend className="text-sm font-medium">Reporting period</legend>
        <div className="flex flex-wrap gap-5">
          {([7, 30, 90] as const).map((n) => (
            <label key={n} className="flex items-center gap-2">
              <input type="radio" name="days" checked={n === days} onChange={() => setDays(n)} />
              Last {n} days
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset disabled={busy} className="mb-6 space-y-3">
        <legend className="text-sm font-medium">Form status</legend>
        <div className="flex flex-wrap gap-5">
          {(['all', 'submitted', 'incomplete'] as const).map((s) => (
            <label key={s} className="flex items-center gap-2 capitalize">
              <input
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
      <Button
        disabled={busy || refreshing || (days === settings.days && status === settings.status)}
        onClick={() => void save()}
      >
        Save shared defaults
      </Button>
    </section>
  );
}

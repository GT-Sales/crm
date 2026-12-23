'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { Button, Badge } from '@gt-sales/ui';
import type {
  AiModelSettingsResponse,
  StaffWorkspace,
  UpdateAiModelSettingsRequest,
} from '@gt-sales/contracts';
import { ModelEditor } from '../../../components/ai-models/ai-models-screen';
import { useCentralSites } from '../../../components/central-sites';
import { useStaffSession } from '../../../components/staff-session-provider';
import { centralModels, saveCentralModels } from '../../../lib/api';
import { useCentralResource, type CentralAnswers } from '../../../components/central-context';

interface SiteModels {
  site: StaffWorkspace;
  /** Null when this site's settings could not be loaded. */
  settings: AiModelSettingsResponse | null;
}
const modelAnswers: CentralAnswers<SiteModels[]> = new WeakMap();

export default function CentralModels() {
  const { accessToken } = useStaffSession();
  const { data, error, reload } = useCentralSites();
  const sites = useMemo(() => data?.workspaces.filter((s) => s.roles.includes('owner')), [data]);
  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-semibold tracking-tight">AI models</h1>
      <p className="max-w-2xl text-sm text-muted-foreground">
        Set the models staff can use in Ask AI and choose a default. Changes apply once to the sites
        you select. Sites can still be edited individually.
      </p>
      {error ? (
        <Button onClick={reload}>Retry loading sites</Button>
      ) : !sites || !accessToken ? (
        <p role="status">Loading sites…</p>
      ) : sites.length ? (
        <ModelSites sites={sites} token={accessToken} />
      ) : (
        <p>Only site owners can manage AI models.</p>
      )}
    </div>
  );
}

function ModelSites({ sites, token }: { sites: StaffWorkspace[]; token: string }) {
  const { data, loading, reload, mutate } = useCentralResource(
    modelAnswers,
    'models',
    useMemo(
      () => () =>
        Promise.all(
          sites.map(async (site) => {
            try {
              return { site, settings: await centralModels(token, site.id) };
            } catch {
              return { site, settings: null };
            }
          }),
        ),
      [token, sites],
    ),
  );
  const [ids, select] = useState<string[]>([]);
  const [editing, edit] = useState(false);
  const [draft, review] = useState<UpdateAiModelSettingsRequest>();
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState('');
  if (!data) return <p role="status">Loading model settings…</p>;
  const available = data.filter(
    ({ settings: s }) => s?.storage && s.catalogue.available && s.catalogue.models.length,
  );
  const targets = available.filter((row) => ids.includes(row.site.id));
  const template = targets[0]?.settings;
  async function apply(body: UpdateAiModelSettingsRequest) {
    if (busy || !targets.length) return;
    setBusy(true);
    const failures: string[] = [];
    for (const { site } of targets) {
      try {
        const { saved } = await saveCentralModels(token, site.id, body);
        mutate((rows) =>
          rows.map((r) =>
            r.site.id === site.id && r.settings ? { ...r, settings: { ...r.settings, saved } } : r,
          ),
        );
      } catch {
        failures.push(site.id);
      }
    }
    setReport(
      'Saved on ' +
        (targets.length - failures.length) +
        ' of ' +
        targets.length +
        ' sites.' +
        (failures.length
          ? ' Check settings and retry for ' +
            targets
              .filter((t) => failures.includes(t.site.id))
              .map((t) => t.site.name)
              .join(', ') +
            '.'
          : ''),
    );
    select(failures);
    review(undefined);
    edit(false);
    setBusy(false);
  }
  return (
    <>
      <section className="overflow-hidden rounded-xl border bg-background">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b p-4">
          <h2 className="font-semibold">Sites · {targets.length} selected</h2>
          {!editing && (
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                disabled={!available.length}
                onClick={() =>
                  select(targets.length === available.length ? [] : available.map((r) => r.site.id))
                }
              >
                {available.length && targets.length === available.length
                  ? 'Clear selection'
                  : 'Select all eligible'}
              </Button>
              <Button
                variant="ghost"
                onClick={() => {
                  select([]);
                  setReport('');
                  void reload();
                }}
              >
                Refresh
              </Button>
            </div>
          )}
        </div>
        <div className="divide-y">
          {data.map((row) => {
            const { site, settings } = row;
            return (
              <div
                key={site.id}
                className="grid items-center gap-2 p-4 text-sm sm:grid-cols-[1fr_1fr_auto]"
              >
                <label className="flex items-center gap-3 break-words font-medium">
                  <input
                    type="checkbox"
                    className="size-4 shrink-0 accent-primary"
                    disabled={editing || !available.includes(row)}
                    checked={ids.includes(site.id)}
                    onChange={(e) => {
                      setReport('');
                      select(
                        e.target.checked ? [...ids, site.id] : ids.filter((id) => id !== site.id),
                      );
                    }}
                  />
                  {site.name}
                </label>
                <div className="min-w-0 break-all">
                  {settings ? (
                    <>
                      <div>
                        {settings.saved?.defaultModel ??
                          settings.assistant.configuredModel ??
                          'No default'}
                      </div>
                      <span className="text-muted-foreground">
                        {settings.saved
                          ? settings.saved.allowedModels.length + ' allowed'
                          : 'Deployment default'}
                      </span>
                      {!settings.assistant.enabled && (
                        <Badge variant="secondary" className="ml-2">
                          Ask AI off
                        </Badge>
                      )}
                      {!available.includes(row) && (
                        <p className="text-muted-foreground">Editing unavailable</p>
                      )}
                    </>
                  ) : (
                    <span role="alert">Unable to load settings</span>
                  )}
                </div>
                <Link
                  className="underline underline-offset-4"
                  href={'/w/' + site.slug + '/settings/ai-models'}
                >
                  Site settings
                </Link>
              </div>
            );
          })}
        </div>
      </section>
      {report && <p role="status">{report}</p>}
      {!editing ? (
        <Button
          disabled={!template || loading}
          onClick={() => {
            edit(true);
            setReport('');
          }}
        >
          Configure selected sites
        </Button>
      ) : (
        template && (
          <div className="space-y-4 rounded-xl border bg-background p-5">
            {!draft ? (
              <>
                <p className="text-sm">
                  Starting with the settings for {targets[0]?.site.name}. Review the replacement
                  list before applying.
                </p>
                <ModelEditor
                  data={template}
                  submitLabel="Review changes"
                  onCancel={() => edit(false)}
                  onSave={async (body) => review(body)}
                />
              </>
            ) : (
              <>
                <h2 className="font-semibold">Review changes</h2>
                <p className="break-words text-sm">
                  Replace the allowed models and default for{' '}
                  <strong>{targets.map((t) => t.site.name).join(', ')}</strong>. This will not turn
                  on Ask AI where it is disabled.
                </p>
                <h3 className="text-sm font-medium">New model list</h3>
                <ul className="space-y-1">
                  {draft.allowedModels.map((id) => (
                    <li className="break-all text-sm" key={id}>
                      {id} {id === draft.defaultModel && <Badge>Default</Badge>}
                    </li>
                  ))}
                </ul>
                <h3 className="text-sm font-medium">Changes by site</h3>
                <ul className="divide-y rounded-lg border text-sm">
                  {targets.map(({ site, settings }) => {
                    const previous =
                      settings?.saved?.defaultModel ?? settings?.assistant.configuredModel;
                    const removed =
                      settings?.saved?.allowedModels.filter(
                        (model) => !draft.allowedModels.includes(model.id),
                      ) ?? [];
                    return (
                      <li key={site.id} className="space-y-1 break-all p-3">
                        <strong>{site.name}</strong>
                        <p>
                          {previous === draft.defaultModel
                            ? 'Default unchanged'
                            : (previous ?? 'No default') + ' → ' + draft.defaultModel}
                        </p>
                        {removed.length > 0 && (
                          <p>Removing {removed.map((m) => m.label).join(', ')}</p>
                        )}
                        {!settings?.saved && (
                          <p>This site will use a saved list instead of the deployment default.</p>
                        )}
                      </li>
                    );
                  })}
                </ul>
                <div className="flex flex-wrap gap-2">
                  <Button disabled={busy} onClick={() => void apply(draft)}>
                    {busy
                      ? 'Applying…'
                      : 'Apply to ' + targets.length + (targets.length === 1 ? ' site' : ' sites')}
                  </Button>
                  <Button
                    disabled={busy}
                    variant="outline"
                    onClick={() => {
                      review(undefined);
                      edit(false);
                    }}
                  >
                    Cancel
                  </Button>
                </div>
              </>
            )}
          </div>
        )
      )}
    </>
  );
}

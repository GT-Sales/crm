'use client';

import { useMemo, useState, type JSX } from 'react';
import { flowDraftSchemaFor, type AutomationKey, type FlowRun } from '@gt-sales/contracts';
import { Button, NativeSelect } from '@gt-sales/ui';

import { getAutomationRun, getAutomationVersion, listAutomationRuns } from '../../lib/api';
import { describeError } from '../../lib/error-text';
import { useResource } from '../../lib/use-resource';
import { LoadingSkeleton } from '../crm/loading-skeleton';
import { AutomationRuns } from './automation-runs';
import { flowTitle, namesFromCatalog, namesFromCode, type FlowNames } from './flow-words';
import { ModuleTabs } from './module-tabs';
import { useAutomations } from './use-automations';
import { useAutomationSite, useCatalog } from './use-site';

function Runs({
  workspaceSlug,
  flowKey,
  origin,
  names,
}: {
  workspaceSlug: string;
  flowKey: AutomationKey;
  origin: 'builtin' | 'custom';
  names: FlowNames;
}): JSX.Element {
  const { accessToken, workspaceId } = useAutomationSite(workspaceSlug);
  const load = useMemo(
    () =>
      accessToken && workspaceId
        ? () => listAutomationRuns(accessToken, workspaceId, flowKey)
        : undefined,
    [accessToken, workspaceId, flowKey],
  );
  const { data, error, failure, mutate } = useResource(load);
  const [loadingMore, setLoadingMore] = useState(false);
  const [problem, setProblem] = useState<string>();

  async function loadRun(run: FlowRun) {
    if (!accessToken || !workspaceId) throw new Error('signed_out');
    const [answer, version] = await Promise.all([
      getAutomationRun(accessToken, workspaceId, flowKey, run.id),
      run.version === null
        ? Promise.resolve(null)
        : getAutomationVersion(accessToken, workspaceId, flowKey, run.version),
    ]);
    const parsed = flowDraftSchemaFor(origin).safeParse(version?.version.definition);
    return { run: answer.run, definition: parsed.success ? parsed.data : null };
  }

  async function loadMore() {
    if (!accessToken || !workspaceId || !data?.nextBefore) return;
    setLoadingMore(true);
    setProblem(undefined);
    try {
      const page = await listAutomationRuns(accessToken, workspaceId, flowKey, {
        before: data.nextBefore,
      });
      mutate((current) => ({ ...page, runs: [...current.runs, ...page.runs] }));
    } catch (caught) {
      setProblem(describeError(caught, 'load more history'));
    } finally {
      setLoadingMore(false);
    }
  }

  if (!data) {
    return error ? (
      <p role="alert" className="text-sm text-destructive">
        {describeError(failure, 'load the history')}
      </p>
    ) : (
      <LoadingSkeleton label="Loading the history…" variant="list" />
    );
  }
  return (
    <>
      <AutomationRuns
        workspaceSlug={workspaceSlug}
        runs={data.runs}
        names={names}
        onLoadRun={loadRun}
        nextBefore={data.nextBefore}
        loadingMore={loadingMore}
        onLoadMore={loadMore}
      />
      {problem ? (
        <p role="alert" className="text-sm text-destructive">
          {problem}
        </p>
      ) : null}
    </>
  );
}

/** Automations › History: what ran for which lead, and why something stopped. */
export function HistoryPage({ workspaceSlug }: { workspaceSlug: string }): JSX.Element {
  const { workspaceId } = useAutomationSite(workspaceSlug);
  const { data, error, failure, reload } = useAutomations(workspaceId);
  const catalog = useCatalog(workspaceSlug);
  const names = catalog.data ? namesFromCatalog(catalog.data) : namesFromCode();
  const [picked, setPicked] = useState<string>();
  // The ones that ran, the latest first.
  const flows = (data?.automations ?? [])
    .filter((flow) => flow.lastRunAt !== null)
    .sort((a, b) => (b.lastRunAt ?? '').localeCompare(a.lastRunAt ?? ''));
  const flow = flows.find((entry) => entry.key === picked) ?? flows[0];

  return (
    <div className="flex flex-col gap-6">
      <ModuleTabs
        workspaceSlug={workspaceSlug}
        current="history"
        actions={
          flow ? (
            <NativeSelect
              aria-label="Automation"
              className="h-8 w-auto"
              value={flow.key}
              onChange={(event) => setPicked(event.target.value)}
            >
              {flows.map((entry) => (
                <option key={entry.key} value={entry.key}>
                  {flowTitle(entry)}
                </option>
              ))}
            </NativeSelect>
          ) : null
        }
      />
      <p className="text-sm text-muted-foreground">
        What ran for which lead, and why something stopped.
      </p>
      {!data ? (
        error ? (
          <div className="flex flex-col items-start gap-2">
            <p role="alert" className="text-sm text-destructive">
              {describeError(failure, 'load the automations')}
            </p>
            <Button type="button" size="sm" variant="outline" onClick={() => void reload()}>
              Try again
            </Button>
          </div>
        ) : (
          <LoadingSkeleton label="Loading the history…" variant="list" />
        )
      ) : flow ? (
        <Runs
          key={flow.key}
          workspaceSlug={workspaceSlug}
          flowKey={flow.key}
          origin={flow.origin}
          names={names}
        />
      ) : (
        <p className="text-sm text-muted-foreground">Nothing has run yet.</p>
      )}
    </div>
  );
}

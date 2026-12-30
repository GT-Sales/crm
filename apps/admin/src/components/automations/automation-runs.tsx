'use client';

import { useState, type JSX } from 'react';
import {
  runDidNothing,
  type FlowDefinition,
  type FlowDraft,
  type FlowRun,
} from '@gt-sales/contracts';
import { Button, EmptyState, cn } from '@gt-sales/ui';
import {
  AlertCircleIcon,
  CheckCircle2Icon,
  ChevronDownIcon,
  ClockIcon,
  HistoryIcon,
  MinusCircleIcon,
  type LucideIcon,
} from 'lucide-react';
import Link from 'next/link';

import { dateTimeLabel, relativeTime } from '../../lib/dates';
import { LoadingSkeleton } from '../crm/loading-skeleton';
import { findStepById } from './draft-mutations';
import {
  describeStep,
  namesFromCode,
  runStatusText,
  stepKindLabel,
  stepOutcomeText,
  type FlowNames,
} from './flow-words';

type RunDetail = { run: FlowRun; definition: FlowDefinition | FlowDraft | null };

const MARKS: Readonly<Record<string, { icon: LucideIcon; tone: string }>> = {
  completed: { icon: CheckCircle2Icon, tone: 'text-(--crm-success)' },
  done: { icon: CheckCircle2Icon, tone: 'text-(--crm-success)' },
  waiting: { icon: ClockIcon, tone: 'text-(--crm-warning)' },
  nothing: { icon: AlertCircleIcon, tone: 'text-(--crm-warning)' },
  failed: { icon: AlertCircleIcon, tone: 'text-destructive' },
};
const QUIET = { icon: MinusCircleIcon, tone: 'text-muted-foreground' };

function Mark({ of }: { of: string }): JSX.Element {
  const { icon: Icon, tone } = MARKS[of] ?? QUIET;
  return <Icon aria-hidden="true" className={cn('mt-0.5 size-4 shrink-0', tone)} />;
}

/**
 * When it ran, newest first: for which lead (named only for viewers with
 * contact access), how it went, and what each step did once opened.
 */
export function AutomationRuns({
  workspaceSlug,
  runs,
  definition,
  definitionVersion,
  onLoadRun,
  names = namesFromCode(),
  nextBefore = null,
  loadingMore = false,
  onLoadMore,
}: {
  workspaceSlug: string;
  runs: readonly FlowRun[];
  definition?: FlowDefinition | FlowDraft | null;
  definitionVersion?: number | null | undefined;
  onLoadRun?(run: FlowRun): Promise<RunDetail>;
  names?: FlowNames;
  nextBefore?: string | null;
  loadingMore?: boolean;
  onLoadMore?(): Promise<void> | void;
}): JSX.Element {
  const [openId, setOpenId] = useState<string>();
  const [details, setDetails] = useState<Record<string, RunDetail>>({});
  const [loadingId, setLoadingId] = useState<string>();
  const [failedId, setFailedId] = useState<string>();

  async function toggle(run: FlowRun) {
    if (openId === run.id) {
      setOpenId(undefined);
      return;
    }
    setOpenId(run.id);
    if (!onLoadRun) return;
    setLoadingId(run.id);
    setFailedId(undefined);
    try {
      const detail = await onLoadRun(run);
      setDetails((current) => ({ ...current, [run.id]: detail }));
    } catch {
      setFailedId(run.id);
    } finally {
      setLoadingId((current) => (current === run.id ? undefined : current));
    }
  }

  if (runs.length === 0) {
    return (
      <EmptyState
        className="rounded-xl border bg-card"
        icon={<HistoryIcon />}
        title="It has not run yet"
        description="Once it is on, every time it runs shows up here."
      />
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <ol aria-label="History" className="divide-y rounded-xl border bg-card text-sm shadow-xs">
        {runs.map((run) => {
          const detail = details[run.id];
          const shown = detail?.run ?? run;
          const runDefinition = detail
            ? detail.definition
            : run.version !== null && run.version === definitionVersion
              ? definition
              : undefined;
          const lead = run.leadName ?? `Lead ${run.leadId.slice(0, 8)}`;
          const open = openId === run.id;
          return (
            <li key={run.id} className="px-4 py-3">
              <div className="flex items-start gap-3">
                <Mark of={runDidNothing(shown) ? 'nothing' : shown.status} />
                <div className="min-w-0 flex-1">
                  <Link
                    className="font-medium break-words underline-offset-2 hover:underline"
                    href={`/w/${workspaceSlug}/leads/${run.leadId}`}
                  >
                    {lead}
                  </Link>
                  <p className="text-muted-foreground">
                    {runStatusText(shown)} ·{' '}
                    <time dateTime={run.startedAt} title={dateTimeLabel(run.startedAt)}>
                      {relativeTime(run.startedAt)}
                    </time>
                  </p>
                </div>
                {run.steps.length > 0 ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="text-muted-foreground"
                    aria-expanded={open}
                    aria-label={`What it did for ${lead}`}
                    onClick={() => void toggle(run)}
                  >
                    Details
                    <ChevronDownIcon
                      aria-hidden="true"
                      className={cn(
                        'transition-transform motion-reduce:transition-none',
                        open && 'rotate-180',
                      )}
                    />
                  </Button>
                ) : null}
              </div>
              {open && loadingId === run.id && !detail ? (
                <LoadingSkeleton label="Loading the details…" variant="list" />
              ) : null}
              {open && failedId === run.id ? (
                <p role="alert" className="mt-2 text-destructive">
                  The details could not be loaded. Close and open them to try again.
                </p>
              ) : null}
              {open && (detail || loadingId !== run.id) ? (
                <ol
                  aria-label={`Steps for ${lead}`}
                  className="mt-3 ml-7 flex flex-col gap-2 border-l pl-4"
                >
                  {shown.steps.map((step, index) => {
                    const found = runDefinition
                      ? findStepById(runDefinition.steps, step.stepId)
                      : undefined;
                    return (
                      <li key={`${step.stepId}:${index}`} className="flex items-start gap-2.5">
                        <Mark of={step.outcome} />
                        <span className="min-w-0">
                          <span className="block break-words">
                            {found ? describeStep(found.step, names) : stepKindLabel(step.stepKind)}
                          </span>
                          <span className="block text-muted-foreground">
                            {stepOutcomeText(step)}
                          </span>
                        </span>
                      </li>
                    );
                  })}
                </ol>
              ) : null}
            </li>
          );
        })}
      </ol>
      {nextBefore && onLoadMore ? (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="w-fit"
          disabled={loadingMore}
          onClick={() => void onLoadMore()}
        >
          {loadingMore ? 'Loading…' : 'Show older'}
        </Button>
      ) : null}
    </div>
  );
}

'use client';

import { useCallback, useMemo, useRef, useState, type DragEvent, type JSX } from 'react';
import Link from 'next/link';
import { SidePanel } from '../crm/side-panel';
import {
  ChevronRightIcon,
  Columns3Icon,
  ExternalLinkIcon,
  FlagIcon,
  Table2Icon,
  InboxIcon,
  MicIcon,
} from 'lucide-react';
import {
  JOB_APPLICATION_STAGES,
  JOB_APPLICATION_STAGE_LABELS,
  type JobApplicationStage,
  type JobApplicationSummary,
  type ListJobApplicationsQuery,
} from '@gt-sales/contracts';
import {
  Badge,
  Button,
  EmptyState,
  NativeSelect,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@gt-sales/ui';

import {
  BackendError,
  listJobApplications,
  listJobPostings,
  updateJobApplicationStage,
} from '../../lib/api';
import { describeError } from '../../lib/error-text';
import { useResource } from '../../lib/use-resource';
import { LoadingSkeleton } from '../crm/loading-skeleton';
import { useStaffSession } from '../staff-session-provider';
import { ApplicationDetail } from './application-detail';
import { oneOf } from './job-editor';

type View = 'table' | 'board';

interface OlderPages {
  query: ListJobApplicationsQuery;
  rows: JobApplicationSummary[];
  nextCursor: string | null;
}

const dateFormat = new Intl.DateTimeFormat('en-CA', {
  dateStyle: 'medium',
  timeStyle: 'short',
});

/** A stage's badge look: new stands out, rejected recedes. */
export function stageVariant(stage: JobApplicationStage): 'default' | 'secondary' | 'outline' {
  if (stage === 'new') return 'default';
  if (stage === 'rejected') return 'outline';
  return 'secondary';
}

/**
 * The submitted applications, newest first, as a table or a board with one
 * column per stage. Filters by job (or general applications), stage and the
 * "No" flag; a row or card opens the application beside the list.
 */
export function ApplicationsView({
  workspaceId,
  workspaceSlug,
  job,
  setJob,
}: {
  workspaceId: string;
  workspaceSlug: string;
  job: string;
  setJob(id: string): void;
}): JSX.Element {
  const { accessToken } = useStaffSession();
  const [view, setView] = useState<View>('table');
  const opener = useRef<HTMLElement | null>(null);
  function openRecord(id: string, trigger: HTMLElement) {
    opener.current = trigger;
    setOpenId(id);
  }
  const [stage, setStage] = useState<JobApplicationStage | ''>('');
  const [flaggedOnly, setFlaggedOnly] = useState(false);
  const [openId, setOpenId] = useState<string>();
  const [moveError, setMoveError] = useState<string>();

  const query = useMemo<ListJobApplicationsQuery>(
    () => ({
      ...(job ? { job } : {}),
      // The board shows every stage as a column, so it never filters by one.
      ...(stage && view === 'table' ? { stage } : {}),
      ...(flaggedOnly ? { flagged: 'true' as const } : {}),
    }),
    [job, stage, flaggedOnly, view],
  );

  const loadApplications = useMemo(
    () => (accessToken ? () => listJobApplications(accessToken, workspaceId, query) : undefined),
    [accessToken, workspaceId, query],
  );
  const loadJobs = useMemo(
    () => (accessToken ? () => listJobPostings(accessToken, workspaceId) : undefined),
    [accessToken, workspaceId],
  );
  const applications = useResource(loadApplications);
  const jobs = useResource(loadJobs);
  // Older pages fetched with "Load more", kept only for the query they belong to.
  const [older, setOlder] = useState<OlderPages>();
  const olderNow = older?.query === query ? older : undefined;
  const rows = [...(applications.data?.applications ?? []), ...(olderNow?.rows ?? [])];
  const nextCursor = olderNow ? olderNow.nextCursor : (applications.data?.nextCursor ?? null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<string>();

  const loadMore = useCallback(async () => {
    if (!accessToken || !nextCursor) return;
    setLoadingMore(true);
    setMoreError(undefined);
    try {
      const page = await listJobApplications(accessToken, workspaceId, {
        ...query,
        cursor: nextCursor,
      });
      setOlder({
        query,
        rows: [...(olderNow?.rows ?? []), ...page.applications],
        nextCursor: page.nextCursor,
      });
    } catch (error) {
      setMoreError(describeError(error, 'load more applications'));
    } finally {
      setLoadingMore(false);
    }
  }, [accessToken, workspaceId, query, nextCursor, olderNow]);

  /**
   * Applies a change to every loaded page. A row that no longer matches the
   * stage filter leaves the list (moving someone to Hired under "Shortlisted").
   */
  const patchRows = useCallback(
    (change: (row: JobApplicationSummary) => JobApplicationSummary | undefined) => {
      const apply = (list: JobApplicationSummary[]) =>
        list.flatMap((row) => {
          const next = change(row);
          if (!next) return [];
          return query.stage && next.stage !== query.stage ? [] : [next];
        });
      applications.mutate((current) => ({ ...current, applications: apply(current.applications) }));
      setOlder((current) => (current ? { ...current, rows: apply(current.rows) } : current));
    },
    [applications, query.stage],
  );

  const reloadAll = useCallback(async () => {
    setOlder(undefined);
    await applications.reload();
  }, [applications]);

  const moveTo = useCallback(
    async (application: JobApplicationSummary, next: JobApplicationStage) => {
      if (!accessToken || application.stage === next) return;
      setMoveError(undefined);
      try {
        const answer = await updateJobApplicationStage(accessToken, workspaceId, application.id, {
          stage: next,
          version: application.version,
        });
        patchRows((row) =>
          row.id === application.id
            ? { ...row, stage: answer.application.stage, version: answer.application.version }
            : row,
        );
      } catch (error) {
        setMoveError(
          error instanceof BackendError && error.code === 'version_conflict'
            ? 'Someone else changed this application. The list is reloaded; try again.'
            : describeError(error, 'move the application'),
        );
        await reloadAll();
      }
    },
    [accessToken, workspaceId, patchRows, reloadAll],
  );

  const onDetailChange = useCallback(
    (summary: JobApplicationSummary) => {
      patchRows((row) =>
        row.id === summary.id ? { ...row, stage: summary.stage, version: summary.version } : row,
      );
    },
    [patchRows],
  );

  const onErased = useCallback(
    (id: string) => {
      patchRows((row) => (row.id === id ? undefined : row));
      setOpenId(undefined);
    },
    [patchRows],
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3 rounded-xl border bg-card p-3">
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-muted-foreground">Job</span>
          <NativeSelect
            className="w-56"
            value={job}
            onChange={(event) => setJob(event.target.value)}
          >
            <option value="">All jobs</option>
            {(jobs.data?.jobs ?? []).map((item) => (
              <option key={item.id} value={item.id}>
                {item.title}
              </option>
            ))}
            <option value="general">General applications</option>
          </NativeSelect>
        </label>
        {view === 'table' ? (
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-muted-foreground">Stage</span>
            <NativeSelect
              className="w-40"
              value={stage}
              onChange={(event) =>
                setStage(oneOf(JOB_APPLICATION_STAGES, event.target.value) ?? '')
              }
            >
              <option value="">All stages</option>
              {JOB_APPLICATION_STAGES.map((item) => (
                <option key={item} value={item}>
                  {JOB_APPLICATION_STAGE_LABELS[item]}
                </option>
              ))}
            </NativeSelect>
          </label>
        ) : null}
        <label className="flex h-9 items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={flaggedOnly}
            onChange={(event) => setFlaggedOnly(event.target.checked)}
          />
          Answered “No” only
        </label>
        <div className="ml-auto flex gap-1" role="group" aria-label="View">
          <Button
            size="sm"
            variant={view === 'table' ? 'default' : 'outline'}
            aria-pressed={view === 'table'}
            onClick={() => setView('table')}
          >
            <Table2Icon aria-hidden="true" />
            Table
          </Button>
          <Button
            size="sm"
            variant={view === 'board' ? 'default' : 'outline'}
            aria-pressed={view === 'board'}
            onClick={() => setView('board')}
          >
            <Columns3Icon aria-hidden="true" />
            Board
          </Button>
        </div>
      </div>

      {moveError ? (
        <p role="alert" className="text-sm text-destructive">
          {moveError}
        </p>
      ) : null}

      <div className="flex min-w-0 items-start">
        <div className="min-w-0 flex-1 space-y-4">
          {applications.error && !applications.data ? (
            <p role="alert" className="text-sm text-destructive">
              {describeError(applications.failure, 'load the applications')}
            </p>
          ) : !applications.data ? (
            <LoadingSkeleton label="Loading applications…" />
          ) : rows.length === 0 && view === 'table' ? (
            <EmptyState
              icon={<InboxIcon />}
              title={
                job || stage || flaggedOnly ? 'No matching applications' : 'No applications yet'
              }
              description={
                job || stage || flaggedOnly
                  ? 'Try another job or stage, or clear the screening filter.'
                  : 'Applications sent from the careers page show up here.'
              }
            />
          ) : view === 'table' ? (
            <ApplicationsTable rows={rows} onOpen={openRecord} />
          ) : (
            <ApplicationsBoard rows={rows} onOpen={openRecord} onMove={moveTo} />
          )}

          {applications.data && nextCursor ? (
            <div className="flex flex-col items-start gap-1">
              <Button
                size="sm"
                variant="outline"
                disabled={loadingMore}
                onClick={() => void loadMore()}
              >
                {loadingMore ? 'Loading…' : 'Load older applications'}
              </Button>
              {moreError ? (
                <p role="alert" className="text-sm text-destructive">
                  {moreError}
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
        <div
          className={`sticky top-6 flex self-start overflow-hidden ${openId ? 'md:h-[calc(100dvh-3rem)]' : ''}`}
        >
          <SidePanel
            open={Boolean(openId)}
            recordKey={openId ?? workspaceSlug}
            title="Application"
            onClose={() => {
              setOpenId(undefined);
              opener.current?.focus({ preventScroll: true });
            }}
            actions={
              openId && (
                <Link
                  className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
                  href={`/w/${workspaceSlug}/hiring/applications/${openId}`}
                >
                  <ExternalLinkIcon className="size-3.5" />
                  Open full page
                </Link>
              )
            }
          >
            {openId ? (
              <ApplicationDetail
                key={openId}
                workspaceId={workspaceId}
                applicationId={openId}
                onChange={onDetailChange}
                onOpen={setOpenId}
                onErased={onErased}
              />
            ) : null}
          </SidePanel>
        </div>
      </div>
    </div>
  );
}

function Markers({ row }: { row: JobApplicationSummary }): JSX.Element {
  return (
    <span className="inline-flex items-center gap-1">
      {row.flagged ? (
        <Badge variant="destructive" title="Answered “No” to the job's question">
          <FlagIcon aria-hidden="true" className="size-3" />
          No
        </Badge>
      ) : null}
      {row.hasVoiceNote ? (
        <MicIcon aria-label="Has a voice note" className="size-4 text-muted-foreground" />
      ) : null}
    </span>
  );
}

function ApplicationsTable({
  rows,
  onOpen,
}: {
  rows: readonly JobApplicationSummary[];
  onOpen(id: string, trigger: HTMLElement): void;
}): JSX.Element {
  return (
    <div className="overflow-hidden rounded-xl border bg-card shadow-sm">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Name</TableHead>
            <TableHead>Job</TableHead>
            <TableHead>Applied</TableHead>
            <TableHead>Stage</TableHead>
            <TableHead>
              <span className="sr-only">Markers</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow
              key={row.id}
              className="cursor-pointer hover:bg-muted/50"
              onClick={(event) => {
                if (event.target instanceof Element && event.target.closest('button')) return;
                const trigger = event.currentTarget.querySelector('button');
                if (trigger) onOpen(row.id, trigger);
              }}
            >
              <TableCell>
                <button
                  type="button"
                  className="text-left font-medium underline-offset-4 hover:underline"
                  onClick={(event) => onOpen(row.id, event.currentTarget)}
                >
                  {row.fullName}
                </button>
                <div className="text-xs text-muted-foreground">{row.email}</div>
              </TableCell>
              <TableCell>{row.jobTitle}</TableCell>
              <TableCell>{dateFormat.format(new Date(row.submittedAt))}</TableCell>
              <TableCell>
                <Badge variant={stageVariant(row.stage)}>
                  {JOB_APPLICATION_STAGE_LABELS[row.stage]}
                </Badge>
              </TableCell>
              <TableCell>
                <div className="flex items-center justify-end gap-2">
                  <Markers row={row} />
                  <ChevronRightIcon aria-hidden="true" className="size-4 text-muted-foreground" />
                </div>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

/**
 * One column per stage. A card moves by dragging it to another column, or
 * with its own stage picker, which works from the keyboard and on phones.
 */
function ApplicationsBoard({
  rows,
  onOpen,
  onMove,
}: {
  rows: readonly JobApplicationSummary[];
  onOpen(id: string, trigger: HTMLElement): void;
  onMove(row: JobApplicationSummary, stage: JobApplicationStage): void;
}): JSX.Element {
  const [over, setOver] = useState<JobApplicationStage>();
  const byId = useMemo(() => new Map(rows.map((row) => [row.id, row])), [rows]);

  const drop = (stage: JobApplicationStage) => (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    setOver(undefined);
    const row = byId.get(event.dataTransfer.getData('text/plain'));
    if (row) onMove(row, stage);
  };

  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,13rem),1fr))] gap-3">
      {JOB_APPLICATION_STAGES.map((stage) => {
        const cards = rows.filter((row) => row.stage === stage);
        return (
          <section
            key={stage}
            aria-label={JOB_APPLICATION_STAGE_LABELS[stage]}
            className={`flex min-h-40 flex-col gap-2 rounded-lg border bg-muted/30 p-2 ${
              over === stage ? 'ring-2 ring-ring' : ''
            }`}
            onDragOver={(event) => {
              event.preventDefault();
              setOver(stage);
            }}
            onDragLeave={() => setOver(undefined)}
            onDrop={drop(stage)}
          >
            <h2 className="flex items-center justify-between px-1 text-sm font-medium">
              {JOB_APPLICATION_STAGE_LABELS[stage]}
              <span className="text-muted-foreground">{cards.length}</span>
            </h2>
            {cards.map((row) => (
              <article
                key={row.id}
                onClick={(event) => {
                  if (
                    event.target instanceof Element &&
                    event.target.closest('button, select, option')
                  )
                    return;
                  const trigger = event.currentTarget.querySelector('button');
                  if (trigger) onOpen(row.id, trigger);
                }}
                draggable
                onDragStart={(event) => event.dataTransfer.setData('text/plain', row.id)}
                className="flex cursor-pointer flex-col gap-1 rounded-md border bg-background p-2 text-sm shadow-xs"
              >
                <button
                  type="button"
                  className="text-left font-medium underline-offset-4 hover:underline"
                  onClick={(event) => onOpen(row.id, event.currentTarget)}
                >
                  {row.fullName}
                </button>
                <span className="text-xs text-muted-foreground">{row.jobTitle}</span>
                <span className="text-xs text-muted-foreground">
                  {dateFormat.format(new Date(row.submittedAt))}
                </span>
                <div className="flex items-center justify-between gap-2">
                  <Markers row={row} />
                  <NativeSelect
                    aria-label={`Stage for ${row.fullName}`}
                    className="h-7 w-32 text-xs"
                    value={row.stage}
                    onChange={(event) => {
                      const next = oneOf(JOB_APPLICATION_STAGES, event.target.value);
                      if (next) onMove(row, next);
                    }}
                  >
                    {JOB_APPLICATION_STAGES.map((item) => (
                      <option key={item} value={item}>
                        {JOB_APPLICATION_STAGE_LABELS[item]}
                      </option>
                    ))}
                  </NativeSelect>
                </div>
              </article>
            ))}
          </section>
        );
      })}
    </div>
  );
}

'use client';

import { useCallback, useMemo, useRef, useState, type DragEvent, type JSX } from 'react';
import Link from 'next/link';
import { SidePanel } from '../crm/side-panel';
import { ChevronRightIcon, ExternalLinkIcon, FlagIcon, InboxIcon, MicIcon } from 'lucide-react';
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
  readJobApplicationAhead,
  updateJobApplicationStage,
} from '../../lib/api';
import { describeError } from '../../lib/error-text';
import { keptApplicationLists, keptApplications, keptKey } from '../../lib/kept-screens';
import { useResource } from '../../lib/use-resource';
import { LoadingSkeleton } from '../crm/loading-skeleton';
import { EmptyState } from '../affect/empty-state-clean';
import { Count } from '../leads/inbox-controls';
import { useRowPress } from '../leads/use-row-press';
import { useStaffSession } from '../staff-session-provider';
import { ApplicationDetail } from './application-detail';
import { oneOf } from './job-editor';
import { RejectDialog } from './reject-dialog';
import { saveStage } from './stage-moves';

import type { ApplicationFilters, ApplicationView } from './hiring-toolbar';

/** The pointer handlers of one row (`useRowPress`). */
type RowProps = ReturnType<typeof useRowPress>['rowProps'];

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
  filters,
  view,
  onClearFilters,
}: {
  workspaceId: string;
  workspaceSlug: string;
  filters: ApplicationFilters;
  view: ApplicationView;
  onClearFilters(): void;
}): JSX.Element {
  const { accessToken } = useStaffSession();
  const { job, flagged } = filters;
  const stage = view === 'table' ? filters.stage : undefined;
  const filtered = Boolean(job || stage || flagged);
  const opener = useRef<HTMLElement | null>(null);
  function openRecord(id: string, trigger: HTMLElement) {
    opener.current = trigger;
    setOpenId(id);
  }
  const [openId, setOpenId] = useState<string>();
  const [moveError, setMoveError] = useState<string>();
  // The application a move to Rejected is being asked about.
  const [askRejectId, setAskRejectId] = useState<string>();

  const query = useMemo<ListJobApplicationsQuery>(
    () => ({
      ...(job ? { job } : {}),
      // The board shows every stage as a column, so it never filters by one.
      ...(stage ? { stage } : {}),
      ...(flagged ? { flagged } : {}),
    }),
    [job, stage, flagged],
  );

  const loadApplications = useMemo(
    () => (accessToken ? () => listJobApplications(accessToken, workspaceId, query) : undefined),
    [accessToken, workspaceId, query],
  );
  const applications = useResource(loadApplications, undefined, {
    store: keptApplicationLists,
    key: keptKey(workspaceId, query),
  });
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

  /** The card moves at once; the save follows, and a refusal reads the list again. */
  const moveTo = useCallback(
    async (application: JobApplicationSummary, next: JobApplicationStage) => {
      if (!accessToken || application.stage === next) return;
      setMoveError(undefined);
      patchRows((row) => (row.id === application.id ? { ...row, stage: next } : row));
      try {
        const saved = await saveStage(application, next, (body) =>
          updateJobApplicationStage(accessToken, workspaceId, application.id, body),
        );
        if (!saved) return;
        patchRows((row) =>
          row.id === application.id ? { ...row, stage: saved.stage, version: saved.version } : row,
        );
      } catch (error) {
        patchRows((row) =>
          row.id === application.id ? { ...row, stage: application.stage } : row,
        );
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

  /** Rejecting is asked about first: it can mail the applicant. */
  function pickStage(application: JobApplicationSummary, next: JobApplicationStage) {
    if (next === 'rejected' && application.stage !== 'rejected') setAskRejectId(application.id);
    else void moveTo(application, next);
  }

  /** Reads the application the pointer rests on, so its panel opens filled in. */
  const press = useRowPress((id) => {
    const key = keptKey(workspaceId, id);
    if (!accessToken || key === undefined || id === openId) return;
    keptApplications.readAhead(key, () => readJobApplicationAhead(accessToken, workspaceId, id));
  });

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

  // Read from the list when answered: a save may have ended while the question stood.
  const askReject = rows.find((row) => row.id === askRejectId);

  return (
    <div className="flex flex-col gap-4">
      <RejectDialog
        name={askReject?.fullName}
        onCancel={() => setAskRejectId(undefined)}
        onConfirm={() => {
          setAskRejectId(undefined);
          if (askReject) void moveTo(askReject, 'rejected');
        }}
      />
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
          ) : rows.length === 0 && (view === 'table' || filtered) ? (
            <EmptyState
              icon={<InboxIcon />}
              title={filtered ? 'No matching applications' : 'No applications yet'}
              text={
                filtered
                  ? 'Try another job or stage, or clear the screening filter.'
                  : 'Applications sent from the careers page show up here.'
              }
              action={
                filtered ? (
                  <Button type="button" size="sm" variant="outline" onClick={onClearFilters}>
                    Reset filters
                  </Button>
                ) : null
              }
            />
          ) : view === 'table' ? (
            <ApplicationsTable rows={rows} onOpen={openRecord} rowProps={press.rowProps} />
          ) : (
            <ApplicationsBoard
              rows={rows}
              onOpen={openRecord}
              onMove={pickStage}
              rowProps={press.rowProps}
            />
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
          className={`sticky top-[calc(1.5rem+var(--crm-preview-height,0px))] flex self-start overflow-hidden ${openId ? 'md:h-[calc(100dvh-3rem-var(--crm-preview-height,0px))]' : ''}`}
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
                summary={rows.find((row) => row.id === openId)}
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
  rowProps,
}: {
  rows: readonly JobApplicationSummary[];
  onOpen(id: string, trigger: HTMLElement): void;
  rowProps: RowProps;
}): JSX.Element {
  return (
    <div className="overflow-hidden rounded-xl border bg-card [&_[data-slot=table-container]]:max-h-[max(16rem,calc(100dvh-17rem-var(--crm-preview-height,0px)))] [&_[data-slot=table-container]]:overflow-auto [&_[data-slot=table-container]]:rounded-none [&_[data-slot=table-container]]:border-0">
      <Table aria-label="Applications" className="text-[13px]">
        <TableHeader className="sticky top-0 z-10 bg-muted">
          <TableRow>
            <TableHead>Name</TableHead>
            <TableHead className="hidden md:table-cell">Job</TableHead>
            <TableHead className="hidden sm:table-cell">Applied</TableHead>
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
              {...rowProps(row.id)}
              className="cursor-pointer hover:bg-muted/50"
              onClick={(event) => {
                if (event.target instanceof Element && event.target.closest('button')) return;
                const trigger = event.currentTarget.querySelector('button');
                if (trigger) onOpen(row.id, trigger);
              }}
            >
              <TableCell className="min-w-28 wrap-anywhere whitespace-normal">
                <button
                  type="button"
                  className="text-left font-medium underline-offset-4 hover:underline"
                  onClick={(event) => onOpen(row.id, event.currentTarget)}
                >
                  {row.fullName}
                </button>
                <div className="max-w-44 truncate text-xs text-muted-foreground" title={row.email}>
                  {row.email}
                </div>
                <div className="mt-0.5 text-xs text-muted-foreground md:hidden">{row.jobTitle}</div>
                <time
                  dateTime={row.submittedAt}
                  className="text-xs text-muted-foreground sm:hidden"
                >
                  {dateFormat.format(new Date(row.submittedAt))}
                </time>
              </TableCell>
              <TableCell className="hidden wrap-anywhere whitespace-normal md:table-cell">
                {row.jobTitle}
              </TableCell>
              <TableCell className="hidden whitespace-normal sm:table-cell">
                {dateFormat.format(new Date(row.submittedAt))}
              </TableCell>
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
  rowProps,
}: {
  rows: readonly JobApplicationSummary[];
  onOpen(id: string, trigger: HTMLElement): void;
  onMove(row: JobApplicationSummary, stage: JobApplicationStage): void;
  rowProps: RowProps;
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
    <div
      role="region"
      aria-label="Applicant stages"
      tabIndex={0}
      className="flex snap-x gap-3 overflow-x-auto pb-3 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
    >
      {JOB_APPLICATION_STAGES.map((stage) => {
        const cards = rows.filter((row) => row.stage === stage);
        return (
          <section
            key={stage}
            aria-label={JOB_APPLICATION_STAGE_LABELS[stage]}
            className={`flex min-h-48 w-[min(15rem,80vw)] shrink-0 snap-start flex-col gap-2 rounded-xl border bg-muted/35 p-2.5 ${
              over === stage ? 'ring-2 ring-ring' : ''
            }`}
            onDragOver={(event) => {
              event.preventDefault();
              setOver(stage);
            }}
            onDragLeave={() => setOver(undefined)}
            onDrop={drop(stage)}
          >
            <h2 className="flex items-center justify-between border-b px-1 pb-2 text-[13px] font-medium">
              {JOB_APPLICATION_STAGE_LABELS[stage]}
              <Count value={cards.length} />
            </h2>
            {cards.map((row) => (
              <article
                key={row.id}
                {...rowProps(row.id)}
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
                className="flex cursor-pointer flex-col gap-1 rounded-lg border bg-card p-2.5 text-[13px] shadow-xs hover:border-primary/40"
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

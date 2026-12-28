'use client';

import { useMemo, useState, type JSX } from 'react';
import { BriefcaseBusinessIcon, PlusIcon } from 'lucide-react';
import {
  JOB_EMPLOYMENT_TYPE_LABELS,
  JOB_POSTING_LIMIT,
  JOB_WORK_MODE_LABELS,
  type JobPosting,
  type JobPostingContent,
  type JobPostingStatus,
} from '@gt-sales/contracts';
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@gt-sales/ui';

import { BackendError, createJobPosting, listJobPostings, updateJobPosting } from '../../lib/api';
import { describeError } from '../../lib/error-text';
import { keptJobs, keptKey } from '../../lib/kept-screens';
import { useResource } from '../../lib/use-resource';
import { LoadingSkeleton } from '../crm/loading-skeleton';
import { EmptyState } from '../affect/empty-state-clean';
import { useStaffSession } from '../staff-session-provider';
import { JobEditor } from './job-editor';

const STATUS_LABELS: Readonly<Record<JobPostingStatus, string>> = {
  draft: 'Draft',
  open: 'Open',
  closed: 'Closed',
};

/** What went wrong with a job write, in words the owner can act on. */
export function jobError(error: unknown): string {
  if (error instanceof BackendError) {
    switch (error.code) {
      case 'job_posting_slug_taken':
        return 'Another job already uses that web address. Choose a different one.';
      case 'job_posting_slug_locked':
        return 'This job has been open, so its web address can no longer change.';
      case 'job_posting_limit':
        return `This site already has ${JOB_POSTING_LIMIT} job posts.`;
      case 'version_conflict':
        return 'Someone else changed this job while you were editing. The latest version is loaded; make your change again.';
      default:
        break;
    }
  }
  return describeError(error, 'save the job');
}

/**
 * The job posts: drafts, open and closed, each with its application count.
 * A new post starts as a draft; "Open" puts it on the careers page and
 * "Close" takes it off (its page then says the position is closed).
 */
export function JobsView({
  workspaceId,
  onApplications,
}: {
  workspaceId: string;
  onApplications(id: string): void;
}): JSX.Element {
  const { accessToken } = useStaffSession();
  const load = useMemo(
    () => (accessToken ? () => listJobPostings(accessToken, workspaceId) : undefined),
    [accessToken, workspaceId],
  );
  const jobs = useResource(load, undefined, { store: keptJobs, key: keptKey(workspaceId) });
  const [editing, setEditing] = useState<{ job?: JobPosting }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [listError, setListError] = useState<string>();

  const save = async (content: JobPostingContent) => {
    if (!accessToken || !editing) return;
    setBusy(true);
    setError(undefined);
    try {
      if (editing.job) {
        const { slug, ...rest } = content;
        await updateJobPosting(accessToken, workspaceId, editing.job.id, {
          ...rest,
          ...(editing.job.openedAt === null ? { slug } : {}),
          version: editing.job.version,
        });
      } else {
        await createJobPosting(accessToken, workspaceId, content);
      }
      setEditing(undefined);
      await jobs.reload();
    } catch (failure) {
      setError(jobError(failure));
      if (failure instanceof BackendError && failure.code === 'version_conflict') {
        await jobs.reload();
        setEditing(undefined);
      }
    } finally {
      setBusy(false);
    }
  };

  const setStatus = async (job: JobPosting, status: JobPostingStatus) => {
    if (!accessToken) return;
    setBusy(true);
    setListError(undefined);
    try {
      await updateJobPosting(accessToken, workspaceId, job.id, { status, version: job.version });
      await jobs.reload();
    } catch (failure) {
      setListError(jobError(failure));
      await jobs.reload();
    } finally {
      setBusy(false);
    }
  };

  const list = jobs.data?.jobs ?? [];

  return (
    <div className="flex flex-col gap-4">
      <div className="flex justify-end">
        <Button
          onClick={() => {
            setError(undefined);
            setEditing({});
          }}
        >
          <PlusIcon aria-hidden="true" />
          New job
        </Button>
      </div>
      {listError ? (
        <p role="alert" className="text-sm text-destructive">
          {listError}
        </p>
      ) : null}
      {jobs.error && !jobs.data ? (
        <p role="alert" className="text-sm text-destructive">
          {describeError(jobs.failure, 'load the job posts')}
        </p>
      ) : !jobs.data ? (
        <LoadingSkeleton label="Loading job posts…" />
      ) : list.length === 0 ? (
        <EmptyState
          icon={<BriefcaseBusinessIcon />}
          title="No job posts yet"
          text="Write a job post, then open it to show it on the careers page."
        />
      ) : (
        <ul className="flex flex-col gap-3">
          {list.map((job) => (
            <li
              key={job.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-3 sm:px-4"
            >
              <div className="flex min-w-0 flex-col gap-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[13px] font-semibold">{job.title}</span>
                  <Badge variant={job.status === 'open' ? 'default' : 'outline'}>
                    {STATUS_LABELS[job.status]}
                  </Badge>
                </div>
                <span className="text-sm text-muted-foreground">
                  /careers/{job.slug} · {JOB_EMPLOYMENT_TYPE_LABELS[job.employmentType]} ·{' '}
                  {JOB_WORK_MODE_LABELS[job.workMode]} · {job.location.locality}
                </span>
                <button
                  type="button"
                  onClick={() => onApplications(job.id)}
                  className="self-start text-sm font-medium text-primary underline-offset-4 hover:underline"
                >
                  {job.applicationCount === 1
                    ? '1 application'
                    : `${job.applicationCount} applications`}
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => {
                    setError(undefined);
                    setEditing({ job });
                  }}
                >
                  Edit
                </Button>
                {job.status === 'open' ? (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => void setStatus(job, 'closed')}
                  >
                    Close
                  </Button>
                ) : (
                  <Button size="sm" disabled={busy} onClick={() => void setStatus(job, 'open')}>
                    {job.status === 'closed' ? 'Reopen' : 'Open'}
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      <Dialog
        open={editing !== undefined}
        onOpenChange={(open) => (open ? null : setEditing(undefined))}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>{editing?.job ? 'Edit job post' : 'New job post'}</DialogTitle>
            <DialogDescription>
              {editing?.job?.status === 'open'
                ? 'This job is open: changes show on the careers page as soon as you save.'
                : 'Saved as a draft. Open it from the list to show it on the careers page.'}
            </DialogDescription>
          </DialogHeader>
          {editing ? (
            <JobEditor
              key={editing.job?.id ?? 'new'}
              {...(editing.job ? { job: editing.job } : {})}
              slugLocked={editing.job?.openedAt != null}
              busy={busy}
              {...(error ? { error } : {})}
              onSubmit={(content) => void save(content)}
              onCancel={() => setEditing(undefined)}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}

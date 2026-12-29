'use client';

import { useMemo, useState } from 'react';
import {
  CUSTOMER_EMAIL_JOB_TYPE,
  STAFF_INVITATION_JOB_TYPE,
  STAFF_NOTIFICATION_JOB_TYPE,
  TRACKING_CODE_JOB_TYPE,
  type AdminJob,
  type ListWorkspaceJobsResponse,
  type StaffWorkspace,
} from '@gt-sales/contracts';
import {
  Badge,
  Button,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@gt-sales/ui';

import { CentralTable } from './central-ui';
import { listWorkspaceJobs, resolveUncertainWorkspaceJob, retryWorkspaceJob } from '../lib/api';
import { dateTimeLabel, recentOrDate } from '../lib/dates';
import { describeError } from '../lib/error-text';
import type { CentralAnswers } from './central-context';
import {
  CentralSettingPage,
  Problems,
  SiteName,
  UnreadSites,
  centralSelectClass,
  useSiteSettings,
  type SiteAnswer,
} from './central-settings';
import { useCentralSites } from './central-sites';

const jobAnswers: CentralAnswers<SiteAnswer<ListWorkspaceJobsResponse>[]> = new WeakMap();

/** What staff recorded for a job they checked and gave up on; it needs nobody any more. */
const SETTLED = 'staff_confirmed_not_delivered';

const JOB_LABELS: ReadonlyMap<string, string> = new Map([
  [CUSTOMER_EMAIL_JOB_TYPE, 'Email to a customer'],
  [STAFF_NOTIFICATION_JOB_TYPE, 'Email to the team'],
  [STAFF_INVITATION_JOB_TYPE, 'Staff invitation'],
  [TRACKING_CODE_JOB_TYPE, 'Order tracking code'],
]);
const ERROR_LABELS: ReadonlyMap<string, string> = new Map([
  ['max_attempts_exhausted', 'Gave up after several tries'],
  ['provider_uncertain', 'The email service did not confirm it'],
  ['provider_unavailable', 'The email service did not answer, trying again'],
  ['retry_window_passed', 'Too late to try again safely'],
  ['timeout', 'The other service took too long'],
  ['refused', 'The other service refused it'],
  ['feature_not_ready', 'This feature is not set up yet'],
  [SETTLED, 'Marked not delivered by staff'],
]);

/** A code as words, for one this admin does not know: "bad_address" is "Bad address". */
export function codeWords(code: string): string {
  const words = code.replaceAll(/[_.]+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

interface SiteJob {
  site: StaffWorkspace;
  job: AdminJob;
  canRetry: boolean;
}

/**
 * Failed and unconfirmed background jobs of every site, newest first, with the
 * same actions as a site's own Background jobs page. Jobs staff already marked
 * "not delivered" are settled and stay out of the way until asked for.
 */
export function CentralJobs() {
  const list = useCentralSites().data?.workspaces;
  // Anyone who can open a site can read its jobs; the answer says who may retry.
  const roles = useMemo(() => [...new Set(list?.flatMap((site) => site.roles))], [list]);
  const { token, rows, reload } = useSiteSettings(jobAnswers, 'jobs', roles, listWorkspaceJobs);
  const [siteId, setSiteId] = useState('');
  const [settled, setSettled] = useState(false);
  const [busy, setBusy] = useState<string>();
  const [problem, setProblem] = useState<string>();

  const all = (rows ?? []).flatMap(({ site, value }) =>
    (value?.jobs ?? []).map((job): SiteJob => ({ site, job, canRetry: value?.canRetry ?? false })),
  );
  const inSite = all.filter((row) => !siteId || row.site.id === siteId);
  const failed = inSite.filter(({ job }) => job.status === 'failed' || job.status === 'uncertain');
  const settledCount = failed.filter(({ job }) => job.lastErrorCode === SETTLED).length;
  const shown = failed
    .filter(({ job }) => settled || job.lastErrorCode !== SETTLED)
    .sort((a, b) => Date.parse(b.job.updatedAt) - Date.parse(a.job.updatedAt));
  const waiting = inSite.length - failed.length;
  const open = failed.length - settledCount;
  const capped = (rows ?? []).filter(
    ({ value }) => value?.total !== undefined && value.total > value.jobs.length,
  );

  async function act(job: AdminJob, run: (token: string) => Promise<unknown>, action: string) {
    if (!token || busy) return;
    setBusy(job.id);
    setProblem(undefined);
    try {
      await run(token);
      await reload();
    } catch (error) {
      setProblem(describeError(error, action));
    } finally {
      setBusy(undefined);
    }
  }

  return (
    <CentralSettingPage
      title="Background jobs"
      description="Emails and other work the CRM does by itself. Only the ones that went wrong are listed."
      rows={rows}
      denied="No sites are assigned to your account."
    >
      <UnreadSites rows={rows ?? []} reload={reload} />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <select
          aria-label="Filter by site"
          className={centralSelectClass}
          value={siteId}
          onChange={(event) => setSiteId(event.target.value)}
        >
          <option value="">All sites</option>
          {rows?.map(({ site }) => (
            <option key={site.id} value={site.id}>
              {site.name}
            </option>
          ))}
        </select>
        {settledCount ? (
          <label className="flex cursor-pointer items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="size-4 accent-primary"
              checked={settled}
              onChange={(event) => setSettled(event.target.checked)}
            />
            Show {settledCount.toLocaleString()} already settled
          </label>
        ) : null}
      </div>
      <section aria-labelledby="central-jobs-count" className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <h2 id="central-jobs-count" className="text-sm font-semibold">
            {open.toLocaleString()} {open === 1 ? 'job needs' : 'jobs need'} attention
          </h2>
          <p className="text-sm text-muted-foreground">
            {waiting.toLocaleString()} waiting or running normally.
            {shown.some(({ job }) => job.status === 'uncertain')
              ? ' An unconfirmed job may have been delivered: check before you mark it.'
              : ''}
          </p>
          {capped.map(({ site }) => (
            <p key={site.id} className="text-sm text-muted-foreground">
              {site.name} has more jobs than can be listed. Only its newest are counted here.
            </p>
          ))}
        </div>
        <Problems list={problem ? [problem] : []} />
        {shown.length ? (
          <CentralTable aria-label="Jobs that went wrong" className="bg-card">
            <TableHeader>
              <TableRow>
                <TableHead className="pl-4">Job</TableHead>
                <TableHead className="max-md:hidden">Site</TableHead>
                <TableHead className="max-sm:hidden">Reason</TableHead>
                <TableHead className="max-md:hidden">Last tried</TableHead>
                <TableHead>
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map(({ site, job, canRetry }) => {
                const name = JOB_LABELS.get(job.jobType) ?? codeWords(job.jobType);
                const reason = job.lastErrorCode
                  ? (ERROR_LABELS.get(job.lastErrorCode) ?? codeWords(job.lastErrorCode))
                  : 'No reason was recorded';
                const when = (
                  <time dateTime={job.updatedAt} title={dateTimeLabel(job.updatedAt)}>
                    {recentOrDate(job.updatedAt)}
                  </time>
                );
                return (
                  <TableRow key={job.id}>
                    <TableCell className="pl-4 whitespace-normal">
                      <span className="flex flex-wrap items-center gap-2 font-medium">
                        {name}
                        {job.status === 'uncertain' ? (
                          <Badge variant="outline">Unconfirmed</Badge>
                        ) : null}
                      </span>
                      <span className="text-xs text-muted-foreground md:hidden">
                        {site.name} · {when}
                        <span className="sm:hidden"> · {reason}</span>
                      </span>
                    </TableCell>
                    <TableCell className="max-md:hidden">
                      <SiteName site={site} />
                    </TableCell>
                    <TableCell className="whitespace-normal max-sm:hidden">{reason}</TableCell>
                    <TableCell className="text-muted-foreground max-md:hidden">{when}</TableCell>
                    <TableCell className="text-right">
                      {!canRetry ? null : job.status === 'failed' ? (
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={busy !== undefined}
                          aria-label={`Retry ${name}, ${site.name}`}
                          onClick={() =>
                            void act(
                              job,
                              (value) => retryWorkspaceJob(value, site.id, job.id),
                              'retry the job',
                            )
                          }
                        >
                          {busy === job.id ? 'Retrying…' : 'Retry'}
                        </Button>
                      ) : (
                        <span className="inline-flex flex-wrap justify-end gap-2">
                          {[true, false].map((delivered) => (
                            <Button
                              key={String(delivered)}
                              variant="outline"
                              size="sm"
                              disabled={busy !== undefined}
                              onClick={() =>
                                void act(
                                  job,
                                  (value) =>
                                    resolveUncertainWorkspaceJob(value, site.id, job.id, delivered),
                                  'record the outcome',
                                )
                              }
                            >
                              {delivered ? 'Delivered' : 'Not delivered'}
                            </Button>
                          ))}
                        </span>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </CentralTable>
        ) : (
          <p role="status" className="text-sm text-muted-foreground">
            Nothing has gone wrong{siteId ? ' on this site' : ''}.
          </p>
        )}
      </section>
    </CentralSettingPage>
  );
}

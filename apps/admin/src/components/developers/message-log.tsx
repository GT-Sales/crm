'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import type { AppMessage, StaffWorkspace } from '@gt-sales/contracts';
import {
  Badge,
  Button,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@gt-sales/ui';

import { listAppMessages, retryWorkspaceJob } from '../../lib/api';
import { dateTimeLabel, recentOrDate } from '../../lib/dates';
import { describeError } from '../../lib/error-text';
import { toast } from '../../lib/toast';
import { useResource } from '../../lib/use-resource';
import { sendFailureText } from '../automations/connection-words';
import { CentralNotice, CentralTable } from '../central-ui';
import { PAST_EVENT_LABELS } from '../connected-app-words';
import { LoadingSkeleton } from '../crm/loading-skeleton';
import { useStaffSession } from '../staff-session-provider';

const STATUS_LABELS: Readonly<Record<AppMessage['status'], string>> = {
  waiting: 'Waiting',
  sent: 'Arrived',
  skipped: 'Not needed',
  failed: 'Failed',
};

/** What there is to say beside the result, when there is anything. */
function detailOf({ status, errorCode, attempts }: AppMessage): string | undefined {
  if (status === 'skipped') return 'The lead or the app was gone, or nothing it may see changed.';
  if (errorCode === null || status === 'sent') return undefined;
  if (errorCode === 'max_attempts_exhausted') return `Gave up after ${attempts} tries.`;
  return `${sendFailureText(errorCode)}${status === 'waiting' ? ' It tries again by itself.' : ''}`;
}

/** The newest messages the CRM sent to a site's connected apps, and whether each one arrived. */
export function MessageLog({ site }: { site: StaffWorkspace }) {
  const { accessToken } = useStaffSession();
  const load = useMemo(
    () => (accessToken ? () => listAppMessages(accessToken, site.id) : undefined),
    [accessToken, site.id],
  );
  const { data, error, failure, reload } = useResource(load);
  const [busy, setBusy] = useState<string>();
  const [problem, setProblem] = useState<string>();

  async function again(message: AppMessage) {
    if (!accessToken || busy) return;
    setBusy(message.id);
    setProblem(undefined);
    try {
      await retryWorkspaceJob(accessToken, site.id, message.id);
      toast('It will be sent again in a moment.');
      await reload();
    } catch (caught) {
      setProblem(describeError(caught, 'send it again'));
    } finally {
      setBusy(undefined);
    }
  }

  const refresh = (label: string) => (
    <Button type="button" size="sm" variant="outline" onClick={() => void reload()}>
      {label}
    </Button>
  );
  if (!data) {
    return error ? (
      <CentralNotice error action={refresh('Try again')}>
        {describeError(failure ?? error, 'load the messages')}
      </CentralNotice>
    ) : (
      <LoadingSkeleton label="Loading the messages…" variant="table" />
    );
  }
  return (
    <section aria-label="Messages to apps" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          {data.messages.length === 0
            ? 'Nothing has been sent to an app yet.'
            : `The newest ${data.messages.length === 1 ? 'message' : `${data.messages.length} messages`}.`}
        </p>
        {refresh('Refresh')}
      </div>
      {problem ? <CentralNotice error>{problem}</CentralNotice> : null}
      {data.messages.length === 0 ? null : (
        <CentralTable aria-label="Messages to apps">
          <TableHeader>
            <TableRow>
              <TableHead className="pl-4">What happened</TableHead>
              <TableHead className="max-md:hidden">App</TableHead>
              <TableHead>Result</TableHead>
              <TableHead className="max-md:hidden">When</TableHead>
              <TableHead>
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.messages.map((message) => {
              const app = message.app ?? 'Removed app';
              const detail = detailOf(message);
              const when = (
                <time dateTime={message.createdAt} title={dateTimeLabel(message.createdAt)}>
                  {recentOrDate(message.createdAt)}
                </time>
              );
              return (
                <TableRow key={message.id}>
                  <TableCell className="pl-4 align-top whitespace-normal">
                    <span className="block font-medium">{PAST_EVENT_LABELS[message.event]}</span>
                    <Link
                      className="text-xs text-muted-foreground underline"
                      href={`/w/${site.slug}/leads/${message.leadId}`}
                    >
                      Open the lead
                    </Link>
                    <span className="block text-xs text-muted-foreground md:hidden">
                      {app} · {when}
                    </span>
                  </TableCell>
                  <TableCell className="align-top whitespace-normal max-md:hidden">{app}</TableCell>
                  <TableCell className="align-top whitespace-normal">
                    <Badge variant={message.status === 'failed' ? 'destructive' : 'outline'}>
                      {STATUS_LABELS[message.status]}
                    </Badge>
                    {detail ? (
                      <span className="mt-1 block text-xs text-muted-foreground">{detail}</span>
                    ) : null}
                  </TableCell>
                  <TableCell className="align-top text-muted-foreground max-md:hidden">
                    {when}
                  </TableCell>
                  <TableCell className="text-right align-top">
                    {message.status === 'failed' ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={busy !== undefined}
                        onClick={() => void again(message)}
                      >
                        {busy === message.id ? 'Sending…' : 'Send again'}
                      </Button>
                    ) : null}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </CentralTable>
      )}
    </section>
  );
}

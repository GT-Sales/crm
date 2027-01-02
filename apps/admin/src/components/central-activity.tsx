'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  CUSTOMER_EMAIL_TEMPLATE_LABELS,
  STAFF_SIGNED_IN,
  customerEmailTemplateSchema,
  type CentralActivityEntry,
  type CentralActivityKind,
  type CentralActivityQuery,
  type CentralActivityResponse,
} from '@gt-sales/contracts';
import { Button, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@gt-sales/ui';

import { CentralHeading, CentralTable } from './central-ui';
import { centralActivity } from '../lib/api';
import { dateTimeLabel, recentOrDate } from '../lib/dates';
import { describeError } from '../lib/error-text';
import { useCentralResource, type CentralAnswers } from './central-context';
import { codeWords } from './central-jobs';
import { Problems, SiteName, centralSelectClass } from './central-settings';
import { useCentralSites } from './central-sites';
import { LoadingSkeleton } from './crm/loading-skeleton';
import { useStaffSession } from './staff-session-provider';

const activityAnswers: CentralAnswers<CentralActivityResponse> = new WeakMap();

const KINDS: readonly { kind: CentralActivityKind; label: string }[] = [
  { kind: 'settings', label: 'Settings changes' },
  { kind: 'people', label: 'Staff access' },
  { kind: 'records', label: 'Work on leads' },
];

/** What each recorded action was, in words that read on into the name after them. */
const ACTIONS: ReadonlyMap<string, string> = new Map([
  [STAFF_SIGNED_IN, 'Logged in'],
  ['plan.created', 'Added plan'],
  ['plan.updated', 'Changed plan'],
  ['automation.created', 'Created automation'],
  ['automation.renamed', 'Renamed automation'],
  ['automation.paused', 'Paused email sequence'],
  ['automation.resumed', 'Started email sequence again'],
  ['automation.activated', 'Published automation'],
  ['automation.tested', 'Tested automation'],
  ['automation.archived', 'Archived automation'],
  ['automation.restored', 'Restored automation'],
  ['automation.reset', 'Reset automation'],
  ['automation.draft_discarded', 'Discarded the draft of automation'],
  ['automation.builtins_seeded', 'Added the built-in automations'],
  ['email.settings_updated', 'Changed the email settings'],
  ['email.template_created', 'Created email'],
  ['email.template_saved', 'Changed email'],
  ['email.template_restored', 'Restored email'],
  ['email.template_archived', 'Archived email'],
  ['email.test_sent', 'Sent a test email'],
  ['property.created', 'Added field'],
  ['property.updated', 'Changed field'],
  ['property.deleted', 'Deleted field'],
  ['property_layout.updated', 'Changed the field layout'],
  ['service_credential.created', 'Created a website key'],
  ['service_credential.revoked', 'Revoked a website key'],
  ['service_credential.lead_types_updated', 'Changed what a website key may send'],
  ['workspace.branding_updated', 'Changed the branding'],
  ['ai.models_updated', 'Changed the AI models'],
  ['job_posting.created', 'Created job post'],
  ['job_posting.updated', 'Changed job post'],
  ['job_posting.opened', 'Opened job post'],
  ['job_posting.closed', 'Closed job post'],
  ['outbox_job.retry', 'Retried a background job'],
  ['outbox_job.uncertain_resolved', 'Settled an unconfirmed background job'],
  ['membership.invited', 'Invited a person'],
  ['membership.invitation_resent', 'Sent an invite again to a person'],
  ['membership.accepted', 'Accepted an invite'],
  ['membership.roles_changed', 'Changed the roles of'],
  ['membership.revoked', 'Removed the access of'],
  ['membership.display_name_set', 'Set the display name'],
  ['membership.photo_set', 'Set their photo'],
  ['lead.created', 'Created a lead'],
  ['lead.updated', 'Changed a lead'],
  ['lead.trashed', 'Moved a lead to the trash'],
  ['lead.restored', 'Restored a lead'],
  ['lead.exported', 'Exported leads'],
  ['lead.note_added', 'Added a note'],
  ['lead.task_created', 'Added a task'],
  ['lead.task_updated', 'Changed a task'],
  ['lead.customer_emailed', 'Emailed a customer'],
  ['lead.identity_revealed', 'Viewed a full ID number'],
  ['lead.documents_overridden', 'Went ahead without all documents'],
  ['lead.change_request_approved', 'Approved a customer’s change'],
  ['lead.change_request_rejected', 'Rejected a customer’s change'],
  ['file.download_issued', 'Opened a document'],
  ['file.intent_created', 'Started a document upload'],
  ['file.attached', 'Added a document'],
  ['file.reviewed', 'Reviewed a document'],
  ['file.released', 'Released a document'],
  ['file.rejected', 'Rejected a document'],
  ['file.deleted', 'Deleted a document'],
  ['job_application.stage_changed', 'Moved an applicant to another stage'],
  ['job_application.note_added', 'Added a note on an applicant'],
  ['job_application.erased', 'Erased an application'],
  ['ai.lead_updated', 'Changed a lead with Ask AI'],
  ['ai.lead_edited', 'Changed a lead with Ask AI'],
  ['ai.task_updated', 'Changed a task with Ask AI'],
]);

/** Names worth showing after an action; the rest of `ACTIONS` is a whole sentence. */
const WITH_SUBJECT =
  /^(plan\.|automation\.|email\.template|property\.|job_posting\.|membership\.(roles|revoked))/;

const WRITERS: ReadonlyMap<string, string> = new Map([
  ['staff actor', 'Unnamed staff member'],
  ['staff', 'Unnamed staff member'],
  ['documents', 'Unnamed staff member'],
  ['scheduler', 'Automatic'],
  ['system', 'Automatic'],
]);

function whatOf({ action, switchedOn, stage }: CentralActivityEntry): string {
  if (stage)
    return `${action === 'lead.updated' ? 'Moved a lead' : 'Moved an applicant'} to ${stage}`;
  if (action === 'automation.toggled')
    return switchedOn ? 'Turned on automation' : 'Turned off automation';
  return ACTIONS.get(action) ?? codeWords(action);
}

function whoOf({ actorName, actorLabel }: CentralActivityEntry): string {
  return (
    actorName ?? WRITERS.get(actorLabel) ?? actorLabel.charAt(0).toUpperCase() + actorLabel.slice(1)
  );
}

function subjectOf({ action, subject }: CentralActivityEntry): string | undefined {
  if (!subject || !WITH_SUBJECT.test(action)) return undefined;
  const template = customerEmailTemplateSchema.safeParse(subject);
  if (template.success) return CUSTOMER_EMAIL_TEMPLATE_LABELS[template.data];
  // A built-in automation has only its key.
  return /^[a-z]+(_[a-z]+)+$/.test(subject) ? codeWords(subject) : subject;
}

/** Who changed what on the sites the caller owns, newest first. */
export function CentralActivity() {
  const sites = useCentralSites().data?.workspaces.filter((site) => site.roles.includes('owner'));
  const [kind, setKind] = useState<CentralActivityKind>('settings');
  const [siteId, setSiteId] = useState('');
  return (
    <div className="flex flex-col gap-6">
      <CentralHeading
        title="Activity"
        description="Who changed what, and when, on the sites you own."
      />
      {!sites ? (
        <LoadingSkeleton label="Loading activity" variant="table" />
      ) : sites.length === 0 ? (
        <p role="status" className="text-sm text-muted-foreground">
          You need the owner role on a site to see its activity.
        </p>
      ) : (
        <>
          <div className="crm-insight-surface crm-insight-filter flex flex-wrap gap-2 p-2.5">
            <select
              aria-label="Kind of activity"
              className={centralSelectClass}
              value={kind}
              onChange={(event) => {
                const chosen = KINDS.find((entry) => entry.kind === event.target.value);
                if (chosen) setKind(chosen.kind);
              }}
            >
              {KINDS.map((entry) => (
                <option key={entry.kind} value={entry.kind}>
                  {entry.label}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter by site"
              className={centralSelectClass}
              value={siteId}
              onChange={(event) => setSiteId(event.target.value)}
            >
              <option value="">All sites</option>
              {sites.map((site) => (
                <option key={site.id} value={site.id}>
                  {site.name}
                </option>
              ))}
            </select>
          </div>
          <ActivityEntries
            key={`${kind}:${siteId}`}
            kind={kind}
            {...(siteId ? { workspaceId: siteId } : {})}
          />
        </>
      )}
    </div>
  );
}

/** One filtered list. Give it a `key` of its filters, so a change starts it over. */
export function ActivityEntries({
  kind,
  workspaceId,
  actorId,
  exactTime = false,
}: Pick<CentralActivityQuery, 'kind' | 'workspaceId' | 'actorId'> & {
  /** The date and time of every row instead of "3h ago". */
  exactTime?: boolean;
}) {
  const { accessToken } = useStaffSession();
  const list = useCentralSites().data?.workspaces;
  const query = useMemo(
    () => ({
      kind,
      ...(workspaceId ? { workspaceId } : {}),
      ...(actorId ? { actorId } : {}),
    }),
    [kind, workspaceId, actorId],
  );
  const load = useMemo(
    () => (accessToken ? () => centralActivity(accessToken, query) : undefined),
    [accessToken, query],
  );
  const { data, failure, reload } = useCentralResource(
    activityAnswers,
    [kind, workspaceId, actorId].join(':'),
    load,
  );
  /** Older pages, for the first page they were asked after: a newer first page starts over. */
  const [older, setOlder] = useState<{ after: string; pages: CentralActivityResponse[] }>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();

  if (!data)
    return failure ? (
      <div role="alert" className="flex flex-wrap items-center gap-3 text-sm">
        {describeError(failure, 'load the activity')}
        <Button variant="outline" size="sm" onClick={() => void reload()}>
          Try again
        </Button>
      </div>
    ) : (
      <LoadingSkeleton label="Loading activity" variant="table" />
    );

  const pages = [data, ...(older && older.after === data.nextCursor ? older.pages : [])];
  const entries = pages.flatMap((page) => page.entries);
  const next = pages.at(-1)?.nextCursor;

  async function more() {
    const after = data?.nextCursor;
    if (!accessToken || !after || !next || busy) return;
    setBusy(true);
    setProblem(undefined);
    try {
      const page = await centralActivity(accessToken, { ...query, cursor: next });
      setOlder((current) => ({
        after,
        pages: [...(current?.after === after ? current.pages : []), page],
      }));
    } catch (error) {
      setProblem(describeError(error, 'load more activity'));
    } finally {
      setBusy(false);
    }
  }

  if (!entries.length)
    return (
      <p role="status" className="text-sm text-muted-foreground">
        Nothing recorded yet.
      </p>
    );
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <CentralTable aria-label="Activity">
        <TableHeader>
          <TableRow>
            <TableHead className="pl-4">What</TableHead>
            <TableHead className="max-sm:hidden">Who</TableHead>
            <TableHead className="max-md:hidden">Site</TableHead>
            <TableHead className="max-sm:hidden">When</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {entries.map((entry) => {
            // Names and access come from the live list, so a site lost since is not shown.
            const site = list?.find((item) => item.id === entry.workspaceId);
            if (!site && entry.workspaceId) return null;
            const subject = subjectOf(entry);
            const when = (
              <time dateTime={entry.at} title={dateTimeLabel(entry.at)}>
                {exactTime ? dateTimeLabel(entry.at) : recentOrDate(entry.at)}
              </time>
            );
            return (
              <TableRow key={entry.id}>
                <TableCell className="pl-4 whitespace-normal">
                  <span>{whatOf(entry)}</span>
                  {subject ? <span className="font-medium"> {subject}</span> : null}
                  {entry.leadId && site ? (
                    <Link
                      href={`/w/${site.slug}/leads/${entry.leadId}`}
                      className="ml-2 text-primary underline-offset-4 hover:underline"
                    >
                      Open lead
                    </Link>
                  ) : null}
                  <span className="mt-1 block text-xs text-muted-foreground md:hidden">
                    <span className="sm:hidden">{whoOf(entry)} · </span>
                    {site?.name}
                    <span className="sm:hidden">
                      {site ? ' · ' : null}
                      {when}
                    </span>
                  </span>
                </TableCell>
                <TableCell className="whitespace-normal max-sm:hidden">{whoOf(entry)}</TableCell>
                <TableCell className="max-md:hidden">
                  {site ? <SiteName site={site} /> : null}
                </TableCell>
                <TableCell className="text-muted-foreground max-sm:hidden">{when}</TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </CentralTable>
      <Problems list={problem ? [problem] : []} />
      {next ? (
        <Button variant="outline" disabled={busy} onClick={() => void more()}>
          {busy ? 'Loading…' : 'Show more'}
        </Button>
      ) : null}
    </div>
  );
}

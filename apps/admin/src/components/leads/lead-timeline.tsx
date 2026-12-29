'use client';

import Link from 'next/link';
import { Fragment, useId, useState, type FormEvent, type ReactNode } from 'react';
import {
  codePropertyCatalog,
  DRAFT_SAVE_VALUE_MAX,
  emailTemplateLabel,
  LEGACY_IMPORT_ACTOR_ID,
  leadStageLabel,
  type AssignableMember,
  type DraftSaveValue,
  type LeadActivity,
  type LeadDetail,
  type PropertyCatalog,
} from '@gt-sales/contracts';
import {
  Button,
  Textarea,
  cn,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@gt-sales/ui';
import {
  ArchiveIcon,
  ArrowRightIcon,
  BotIcon,
  CheckIcon,
  EyeIcon,
  FilePenLineIcon,
  GlobeIcon,
  InboxIcon,
  MailIcon,
  PencilIcon,
  RotateCcwIcon,
  ShieldAlertIcon,
  StickyNoteIcon,
  TagIcon,
  UserIcon,
  XIcon,
} from 'lucide-react';

import { addLeadNote } from '../../lib/api';
import { dateTimeLabel, relativeTime, todayDay } from '../../lib/dates';
import { actorName, memberName } from '../../lib/people';
import { describeError } from '../../lib/error-text';
import { SegmentedControl, type SegmentOption } from '../affect/segmented-control-clean';
import { documentTypeLabel } from '../plans/document-types';
import { documentLabel } from './lead-documents';
import { fieldLabel } from './lead-fields';
import { listText } from './stage-move-dialog';

const CONTACT_LABELS: Record<string, string> = { fullName: 'name', email: 'email', phone: 'phone' };

/** The keys a customer's draft save names that are not form fields: the contact and the order. */
const DRAFT_KEY_LABELS: Record<string, string> = {
  ...CONTACT_LABELS,
  countryCode: 'country',
  plan: 'plan',
  quantity: 'quantity',
};

function draftFieldLabel(key: string, leadType: string, catalog?: PropertyCatalog): string {
  return DRAFT_KEY_LABELS[key] ?? fieldLabel(leadType, key, catalog);
}

/**
 * A value a customer entered, as the record shows it: a choice by its
 * option's label, anything else as it was kept. A cut value is never matched
 * to an option.
 */
function draftValueText(
  entry: DraftSaveValue,
  leadType: string,
  catalog: PropertyCatalog = codePropertyCatalog,
): string {
  if (entry.cut) return `${entry.value}…`;
  const property = catalog.forType(leadType).find((candidate) => candidate.key === entry.key);
  const option =
    property?.kind === 'choice'
      ? property.options?.find((candidate) => candidate.value === entry.value)
      : undefined;
  return option?.label ?? entry.value;
}

/**
 * What the customer entered in a draft save (issue #87): each changed field
 * with its new value. Long and many-line values wrap inside the entry.
 */
function DraftSaveValues({
  values,
  leadType,
  catalog,
}: {
  values: readonly DraftSaveValue[];
  leadType: string;
  catalog?: PropertyCatalog;
}) {
  return (
    <dl
      role="group"
      aria-label="What the customer entered"
      className="mt-2 grid grid-cols-[minmax(0,10rem)_minmax(0,1fr)] gap-x-3 gap-y-1 rounded-md border bg-card px-3 py-2"
    >
      {values.map((entry) => {
        const label = draftFieldLabel(entry.key, leadType, catalog);
        return (
          <Fragment key={entry.key}>
            <dt className="text-muted-foreground">
              {label.charAt(0).toUpperCase() + label.slice(1)}
            </dt>
            {entry.value === '' ? (
              <dd className="text-muted-foreground italic">Cleared</dd>
            ) : (
              <dd
                className="max-h-40 overflow-y-auto break-words whitespace-pre-wrap"
                title={
                  entry.cut
                    ? `Cut short: only the first ${DRAFT_SAVE_VALUE_MAX} characters are kept.`
                    : undefined
                }
              >
                {draftValueText(entry, leadType, catalog)}
              </dd>
            )}
          </Fragment>
        );
      })}
    </dl>
  );
}

/** A change request names the order's plan by `planId`; staff read it as "plan". */
const REQUEST_KEY_LABELS: Record<string, string> = { ...CONTACT_LABELS, planId: 'plan' };

type SystemActivity = Extract<LeadActivity, { kind: 'system' }>;

/** `asked to change the phone and arrival in Canada, and sent a new passport (request #12)`. */
export function changeRequestText(
  activity: SystemActivity,
  leadType: string,
  catalog?: PropertyCatalog,
): string {
  const fields = (activity.fields ?? []).map(
    (field) => REQUEST_KEY_LABELS[field] ?? fieldLabel(leadType, field, catalog),
  );
  const documents = (activity.documents ?? []).map((document) =>
    documentLabel(document).toLowerCase(),
  );
  const parts: string[] = [];
  if (fields.length > 0) parts.push(`asked to change the ${listText(fields)}`);
  if (documents.length > 0) {
    // A comma keeps "and sent" apart from a list that has its own "and".
    const joiner = fields.length > 1 ? ', and sent' : fields.length > 0 ? ' and sent' : 'sent';
    parts.push(`${joiner} a new ${listText(documents)}`);
  }
  const what = parts.length > 0 ? parts.join('').trimStart() : 'asked to change their order';
  return activity.requestNo ? `${what} (request #${activity.requestNo})` : what;
}

/**
 * The newest change request carried over from the old admin that nobody has
 * decided yet, if any (activities come newest first). Requests made through
 * the CRM are not counted: the change request card decides those.
 */
export function pendingChangeRequest(
  activities: readonly LeadActivity[],
): SystemActivity | undefined {
  const decided = new Set(
    activities.flatMap((activity) =>
      activity.kind === 'system' &&
      activity.actorId === LEGACY_IMPORT_ACTOR_ID &&
      (activity.event === 'change_approved' || activity.event === 'change_rejected')
        ? [activity.requestNo]
        : [],
    ),
  );
  return activities.find(
    (activity): activity is SystemActivity =>
      activity.kind === 'system' &&
      activity.actorId === LEGACY_IMPORT_ACTOR_ID &&
      activity.event === 'change_requested' &&
      activity.requestNo !== undefined &&
      !decided.has(activity.requestNo),
  );
}

function personName(actorId: string | null, members: readonly AssignableMember[]): string {
  if (actorId === null) return 'nobody';
  const member = members.find((entry) => entry.actorId === actorId);
  if (!member) return 'a former teammate';
  return member.isSelf ? 'you' : memberName(member);
}

/**
 * An entry's icon and words. `actor` null leaves out who: an automation
 * queued the mail, whoever made the move that fired it. An entry a flow wrote
 * (a move, an assignment, a correction) reads "… by automation <name>",
 * linked to the flow, rather than naming the member who activated it.
 */
function describe(
  activity: LeadActivity,
  leadType: string,
  members: readonly AssignableMember[],
  catalog: PropertyCatalog | undefined,
  workspaceSlug: string,
): { icon: ReactNode; text: ReactNode; actor?: null } {
  const described = describeEntry(activity, leadType, members, catalog, workspaceSlug);
  const isMail = activity.kind === 'system' && activity.event === 'customer_emailed';
  if (!activity.automation || !activity.automationName || isMail) return described;
  return {
    icon: <BotIcon />,
    actor: null,
    text: (
      <>
        {described.text} by automation{' '}
        <Link
          href={`/w/${workspaceSlug}/automations/${activity.automation}`}
          className="underline-offset-2 hover:underline"
        >
          {activity.automationName}
        </Link>
      </>
    ),
  };
}

function describeEntry(
  activity: LeadActivity,
  leadType: string,
  members: readonly AssignableMember[],
  catalog: PropertyCatalog | undefined,
  workspaceSlug: string,
): { icon: ReactNode; text: ReactNode; actor?: null } {
  switch (activity.kind) {
    case 'note':
      return { icon: <StickyNoteIcon />, text: 'added a note' };
    case 'status_change':
      return {
        icon: <ArrowRightIcon />,
        text: (
          <>
            moved this from <strong>{leadStageLabel(leadType, activity.from)}</strong> to{' '}
            <strong>{leadStageLabel(leadType, activity.to)}</strong>
          </>
        ),
      };
    case 'assignment':
      if (activity.to === null) {
        return { icon: <UserIcon />, text: <>unassigned {personName(activity.from, members)}</> };
      }
      if (activity.to === activity.actorId) return { icon: <UserIcon />, text: 'took this lead' };
      return {
        icon: <UserIcon />,
        text: (
          <>
            assigned this to <strong>{personName(activity.to, members)}</strong>
          </>
        ),
      };
    case 'edit':
      return {
        icon: <PencilIcon />,
        text: `corrected the ${listText(
          activity.fields.map(
            (field) => CONTACT_LABELS[field] ?? fieldLabel(leadType, field, catalog),
          ),
        )}`,
      };
    case 'document': {
      const approved = activity.decision === 'approved';
      return {
        icon: approved ? <CheckIcon /> : <XIcon />,
        text: `${approved ? 'approved' : 'rejected'} the ${documentLabel(
          activity.documentType,
        ).toLowerCase()}`,
      };
    }
    case 'system':
      // `trashed` is the API's name for an archive.
      if (activity.event === 'trashed') return { icon: <ArchiveIcon />, text: 'archived this' };
      if (activity.event === 'restored') return { icon: <RotateCcwIcon />, text: 'restored this' };
      if (activity.event === 'opened') return { icon: <EyeIcon />, text: 'opened this' };
      if (activity.event === 'submitted' && members.some((m) => m.actorId === activity.actorId)) {
        // A staff move rescued a checkout the customer never finished (merge phase 8, O9).
        return { icon: <ArrowRightIcon />, text: 'submitted this checkout for the customer' };
      }
      if (activity.event === 'submitted') {
        // The website's credential made the move, so no name is shown.
        return {
          icon: <ArrowRightIcon />,
          actor: null,
          text: (
            <>
              Submitted on the website and moved to{' '}
              <strong>{leadStageLabel(leadType, 'pending')}</strong>
            </>
          ),
        };
      }
      if (activity.event === 'tags_changed') {
        const quoted = (tags: readonly string[]) => tags.map((tag) => `“${tag}”`);
        const added = quoted(activity.tagsAdded ?? []);
        const removed = quoted(activity.tagsRemoved ?? []);
        const parts = [
          ...(added.length > 0
            ? [`added the ${added.length === 1 ? 'tag' : 'tags'} ${listText(added)}`]
            : []),
          ...(removed.length > 0
            ? [`removed the ${removed.length === 1 ? 'tag' : 'tags'} ${listText(removed)}`]
            : []),
        ];
        return { icon: <TagIcon />, text: parts.join(' and ') || 'changed the tags' };
      }
      if (activity.event === 'draft_saved') {
        // The website's credential saved it for the customer, so no name is shown.
        const fields = (activity.fields ?? []).map((field) =>
          draftFieldLabel(field, leadType, catalog),
        );
        return {
          icon: <FilePenLineIcon />,
          actor: null,
          text:
            fields.length > 0
              ? `The customer changed the ${listText(fields)} on their unfinished checkout`
              : 'The customer changed their unfinished checkout',
        };
      }
      if (activity.event === 'change_requested') {
        // Made through the CRM: the website's own credential is the actor, so no name is shown.
        if (activity.actorId !== LEGACY_IMPORT_ACTOR_ID) {
          return {
            icon: <FilePenLineIcon />,
            actor: null,
            text: `The customer ${changeRequestText(activity, leadType, catalog)}`,
          };
        }
        return {
          icon: <FilePenLineIcon />,
          text: changeRequestText(activity, leadType, catalog),
        };
      }
      if (activity.event === 'change_approved' || activity.event === 'change_rejected') {
        const approved = activity.event === 'change_approved';
        const number = activity.requestNo ? ` #${activity.requestNo}` : '';
        // The CRM's own wording is plain; the old admin's carried-over entries keep theirs.
        const customers = activity.actorId === LEGACY_IMPORT_ACTOR_ID ? 'customer’s' : "customer's";
        return {
          icon: approved ? <CheckIcon /> : <XIcon />,
          text: `${approved ? 'approved' : 'rejected'} the ${customers} change request${number}`,
        };
      }
      if (activity.event === 'documents_override') {
        return {
          icon: <ShieldAlertIcon />,
          text: `moved on without approved documents: ${(activity.missing ?? [])
            .map(documentTypeLabel)
            .join(', ')}. Reason: ${activity.reason ?? '—'}`,
        };
      }
      if (activity.event === 'customer_emailed' && activity.automation && activity.template) {
        return {
          icon: <BotIcon />,
          actor: null,
          text: (
            <>
              {emailTemplateLabel(activity.template, activity.templateName)} email queued by{' '}
              <Link
                href={`/w/${workspaceSlug}/automations/${activity.automation}`}
                title={activity.automationName}
                className="underline-offset-2 hover:underline"
              >
                an automation
              </Link>
              {activity.templateVersion === undefined
                ? ''
                : ` (version ${activity.templateVersion})`}
            </>
          ),
        };
      }
      if (activity.event === 'order_link_opened') {
        return {
          icon: <InboxIcon />,
          actor: null,
          text: 'Customer opened their order from the email link',
        };
      }
      if (activity.event === 'customer_replied') {
        return {
          icon: <MailIcon />,
          actor: null,
          text: activity.otherSender
            ? 'a reply came by email from another address'
            : 'the customer replied by email',
        };
      }
      if (activity.event === 'customer_emailed') {
        return {
          icon: <MailIcon />,
          text:
            activity.template === 'sim_number_ready'
              ? 'emailed the customer their SIM number'
              : 'emailed the customer',
        };
      }
      return { icon: <InboxIcon />, text: 'recorded a change' };
  }
}

/**
 * The heading a timeline day sits under, by the viewer's own calendar:
 * `Today`, `Yesterday`, then the date (`Mon, Oct 26`, with the year when it
 * is not this year's).
 */
export function timelineDayLabel(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  const day = todayDay(date);
  if (day === todayDay(now)) return 'Today';
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (day === todayDay(yesterday)) return 'Yesterday';
  return date.toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
  });
}

/**
 * Entries in the order given, cut into runs that fall on the same day. Runs
 * follow the entries' order, so the timeline reads exactly as before, with a
 * heading wherever the day changes.
 */
export function groupByDay<T extends { createdAt: string }>(
  entries: readonly T[],
  now: Date = new Date(),
): { day: string; label: string; entries: T[] }[] {
  const groups: { day: string; label: string; entries: T[] }[] = [];
  for (const entry of entries) {
    const day = todayDay(new Date(entry.createdAt));
    const last = groups[groups.length - 1];
    if (last && last.day === day) last.entries.push(entry);
    else groups.push({ day, label: timelineDayLabel(entry.createdAt, now), entries: [entry] });
  }
  return groups;
}

/**
 * How long ago for today's entries; for older ones the time of day, since the
 * day heading above already names the date (so a phone, which has no hover,
 * still sees when it happened). The full date and time on hover and focus.
 */
function EntryTime({ iso }: { iso: string }) {
  const date = new Date(iso);
  const label =
    todayDay(date) === todayDay()
      ? relativeTime(iso)
      : date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <time
          dateTime={iso}
          tabIndex={0}
          className="mb-1 block w-fit rounded-sm text-xs text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {label}
        </time>
      </TooltipTrigger>
      <TooltipContent side="top" align="start">
        {dateTimeLabel(iso)}
      </TooltipContent>
    </Tooltip>
  );
}

/** What the timeline's filter sorts entries into. */
type EntryGroup = 'note' | 'email' | 'change';

const ENTRY_GROUPS: readonly { value: EntryGroup; label: string }[] = [
  { value: 'note', label: 'Notes' },
  { value: 'email', label: 'Emails' },
  { value: 'change', label: 'Changes' },
];

/** Notes and emails carry a tint, so a conversation stands out from the record's own changes. */
const GROUP_TONE: Record<EntryGroup, string> = {
  note: 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300',
  email: 'border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300',
  change: 'bg-muted text-muted-foreground',
};

function entryGroup(activity: LeadActivity): EntryGroup {
  if (activity.kind === 'note') return 'note';
  if (
    activity.kind === 'system' &&
    (activity.event === 'customer_emailed' || activity.event === 'customer_replied')
  )
    return 'email';
  return 'change';
}

/** The entry's icon on the line that joins a day's entries. */
function TimelineMarker({ group, children }: { group: EntryGroup; children: ReactNode }) {
  return (
    <span aria-hidden="true" className="relative flex w-7 shrink-0 justify-center">
      <span className="absolute top-8 -bottom-6 left-1/2 w-px -translate-x-1/2 bg-border group-last/timeline:hidden" />
      <span
        data-slot="timeline-marker"
        data-group={group}
        className={cn(
          'relative flex size-7 items-center justify-center rounded-full border [&_svg]:size-3.5',
          GROUP_TONE[group],
        )}
      >
        {children}
      </span>
    </span>
  );
}

/**
 * The lead's history, newest first, with each event's icon on a connecting
 * line and its time above it. Where it holds more than one sort of entry, a
 * filter shows only the notes, the emails or the changes. Staff who manage leads write notes at the top; the panel's
 * Notes tab keeps its separate note list and composer.
 */
export function LeadTimeline({
  lead,
  activities,
  members,
  canWrite,
  accessToken,
  workspaceSlug,
  catalog,
  onNoteAdded,
  mode = 'timeline',
}: {
  lead: LeadDetail;
  activities: readonly LeadActivity[];
  members: readonly AssignableMember[];
  canWrite: boolean;
  accessToken: string;
  /** The site's slug, for the links an entry carries (Automations). */
  workspaceSlug: string;
  /** The site's catalogue, so a correction names custom properties by label. */
  catalog?: PropertyCatalog;
  onNoteAdded(activity: LeadActivity): void;
  /** Notes alone for the panel's Notes tab; the full page keeps the complete history. */
  mode?: 'timeline' | 'notes';
}) {
  const id = useId();
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string>();
  const [picked, setPicked] = useState<EntryGroup | 'all'>('all');

  async function submit(event?: FormEvent) {
    event?.preventDefault();
    const body = draft.trim();
    if (!body || saving) return;
    setSaving(true);
    setMessage(undefined);
    try {
      const result = await addLeadNote(accessToken, lead.workspaceId, lead.id, body);
      onNoteAdded(result.activity);
      // The new note must not be hidden by a filter on emails or changes.
      setPicked((current) => (current === 'note' ? current : 'all'));
      setDraft('');
    } catch (error) {
      setMessage(describeError(error, 'save the note'));
    } finally {
      setSaving(false);
    }
  }

  // An open carried over from the old admin tells staff nothing.
  const shown = activities
    .filter((activity) => mode === 'timeline' || activity.kind === 'note')
    .filter(
      (activity) =>
        !(
          activity.kind === 'system' &&
          activity.event === 'opened' &&
          activity.actorId === LEGACY_IMPORT_ACTOR_ID
        ),
    );

  // The website sending the lead is the timeline's last entry, a change like the rest.
  const totals: Record<EntryGroup, number> = { note: 0, email: 0, change: 1 };
  for (const activity of shown) totals[entryGroup(activity)] += 1;
  const groups = ENTRY_GROUPS.filter((group) => totals[group.value] > 0);
  const filter = picked === 'all' || totals[picked] > 0 ? picked : 'all';
  const filterOptions: SegmentOption<EntryGroup | 'all'>[] = [
    { value: 'all', label: 'All' },
    ...groups.map((group) => ({ ...group, count: totals[group.value] })),
  ];
  const listed =
    filter === 'all' ? shown : shown.filter((activity) => entryGroup(activity) === filter);

  function entry(activity: LeadActivity) {
    const approvingMember =
      activity.viaAi && !activity.automation
        ? members.find((member) => member.actorId === activity.actorId)
        : undefined;
    const { icon, text, actor } = describe(
      activity,
      lead.leadType,
      members,
      catalog,
      workspaceSlug,
    );
    // A data migration (the 0012 stage clean-up) says in words what it changed.
    const body = activity.kind === 'system' ? activity.body : undefined;
    return (
      <li
        key={activity.id}
        className={
          mode === 'timeline'
            ? 'group/timeline relative flex gap-3 pb-7 last:pb-0'
            : 'relative flex gap-3 pb-5 last:pb-0'
        }
      >
        {mode === 'timeline' ? (
          <TimelineMarker group={entryGroup(activity)}>{icon}</TimelineMarker>
        ) : (
          <span
            aria-hidden="true"
            className="flex size-7 shrink-0 items-center justify-center rounded-full border bg-muted text-muted-foreground [&_svg]:size-3.5"
          >
            {icon}
          </span>
        )}
        <div
          className={mode === 'timeline' ? 'min-w-0 flex-1 text-sm' : 'min-w-0 flex-1 pt-1 text-sm'}
        >
          {mode === 'timeline' ? <EntryTime iso={activity.createdAt} /> : null}
          <p className={actor === null ? 'first-letter:uppercase' : undefined}>
            {actor === null ? null : (
              <>
                <span className="font-medium">
                  {/* The customer asked, through the website; the import only carried it over. */}
                  {activity.kind === 'system' && activity.event === 'change_requested'
                    ? 'Customer'
                    : approvingMember
                      ? memberName(approvingMember)
                      : activity.appName
                        ? `App: ${activity.appName}`
                        : actorName(activity.actorId, members)}
                  {activity.viaAi && !activity.automation ? (
                    <span className="text-xs font-normal text-primary"> · via Ask AI</span>
                  ) : null}
                </span>{' '}
              </>
            )}
            <span className="text-muted-foreground">{text}</span>{' '}
            {mode === 'notes' ? (
              <time
                dateTime={activity.createdAt}
                title={dateTimeLabel(activity.createdAt)}
                className="text-xs text-muted-foreground"
              >
                · {relativeTime(activity.createdAt)}
              </time>
            ) : null}
          </p>
          {activity.kind === 'note' ? (
            <p className="mt-2 rounded-md border bg-card px-3 py-2 whitespace-pre-wrap">
              {activity.body}
            </p>
          ) : null}
          {body ? <p className="mt-1 text-muted-foreground">{body}</p> : null}
          {activity.kind === 'system' &&
          activity.event === 'draft_saved' &&
          activity.values &&
          activity.values.length > 0 ? (
            <DraftSaveValues values={activity.values} leadType={lead.leadType} catalog={catalog} />
          ) : null}
        </div>
      </li>
    );
  }

  return (
    <section aria-labelledby={`${id}-heading`} className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 id={`${id}-heading`} className="text-base font-semibold">
          {mode === 'notes' ? 'Notes' : 'Timeline'}
        </h2>
        {mode === 'timeline' && groups.length > 1 ? (
          <SegmentedControl<EntryGroup | 'all'>
            aria-label="Show in timeline"
            variant="tray"
            size="sm"
            value={filter}
            onChange={setPicked}
            options={filterOptions}
          />
        ) : null}
      </div>
      {canWrite ? (
        <form onSubmit={(event) => void submit(event)} className="flex flex-col gap-2">
          <label htmlFor={`${id}-note`} className="sr-only">
            Add a note
          </label>
          <Textarea
            id={`${id}-note`}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) void submit();
            }}
            placeholder="Add a note: what was said, what happens next…"
            maxLength={4000}
            rows={3}
          />
          <div className="flex items-center gap-3">
            <Button type="submit" size="sm" disabled={saving || draft.trim() === ''}>
              {saving ? 'Saving…' : 'Add note'}
            </Button>
            <span className="text-xs text-muted-foreground">Ctrl or ⌘ + Enter</span>
            {message ? (
              <span role="alert" className="text-sm text-rose-700 dark:text-rose-300">
                {message}
              </span>
            ) : null}
          </div>
        </form>
      ) : null}

      {mode === 'timeline' ? (
        <TooltipProvider delayDuration={300}>
          <div className="flex flex-col gap-5">
            {groupByDay([
              ...listed.map((activity) => ({
                createdAt: activity.createdAt,
                id: activity.id,
                node: entry(activity),
              })),
              ...(filter === 'all' || filter === 'change'
                ? [
                    {
                      createdAt: lead.createdAt,
                      id: 'website',
                      node: (
                        <li key="website" className="group/timeline relative flex gap-3">
                          <TimelineMarker group="change">
                            <GlobeIcon />
                          </TimelineMarker>
                          <div className="min-w-0 flex-1 text-sm">
                            <EntryTime iso={lead.createdAt} />
                            <p>
                              <span className="font-medium">Website</span>{' '}
                              <span className="text-muted-foreground">
                                sent this {lead.status === 'submitted' ? 'lead' : 'draft'}
                              </span>{' '}
                            </p>
                          </div>
                        </li>
                      ),
                    },
                  ]
                : []),
            ]).map((group, index) => (
              <div key={`${group.day}-${index}`} className="flex flex-col gap-3">
                <h3 id={`${id}-day-${index}`} className="text-xs font-medium text-muted-foreground">
                  {group.label}
                </h3>
                <ol aria-labelledby={`${id}-day-${index}`} className="flex flex-col">
                  {group.entries.map((item) => item.node)}
                </ol>
              </div>
            ))}
          </div>
        </TooltipProvider>
      ) : (
        <ol className="flex flex-col">{shown.map((activity) => entry(activity))}</ol>
      )}
      {mode === 'notes' && !activities.some((activity) => activity.kind === 'note') ? (
        <p className="text-sm text-muted-foreground">No notes yet.</p>
      ) : null}
    </section>
  );
}

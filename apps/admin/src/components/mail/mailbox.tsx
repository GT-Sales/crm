'use client';

import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Fragment, useEffect, useId, useMemo, useRef, useState } from 'react';
import { leadTypeLabel, type MailboxBox, type MailboxItem } from '@gt-sales/contracts';
import {
  Badge,
  Button,
  cn,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  NativeSelect,
} from '@gt-sales/ui';
import {
  ArrowLeftIcon,
  ArrowUpRightIcon,
  BotIcon,
  ChevronDownIcon,
  InboxIcon,
  MailIcon,
  PenLineIcon,
  ReplyIcon,
  SearchIcon,
  SparklesIcon,
  XIcon,
} from 'lucide-react';

import { assistAiMail, getStaffLeads, listMailbox, searchMailbox } from '../../lib/api';
import { dateTimeLabel, relativeTime } from '../../lib/dates';
import { describeError } from '../../lib/error-text';
import { LEAD_WORK_SAVED } from '../../lib/lead-work-events';
import { mailDraft } from '../../lib/mail-drafts';
import { initials } from '../../lib/people';
import { useResource } from '../../lib/use-resource';
import { Badge as CleanBadge } from '../affect/badge-clean';
import { EmptyState } from '../affect/empty-state-clean';
import { SegmentedControl } from '../affect/segmented-control-clean';
import { LoadingSkeleton } from '../crm/loading-skeleton';
import { leadDisplayName } from '../leads/lead-display';
import { MAIL_STATUS_BADGE, mailSender, mailTitle } from '../leads/lead-mail';
import { useSiteTags } from '../leads/lead-tags';
import { useLeadWorkspace } from '../leads/use-lead-workspace';
import { MailComposer, replySubject, useMailAi } from './mail-composer';

const LEAD_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SEARCH_MIN = 2;
const SEARCH_DELAY_MS = 250;
const INBOX_COLUMNS =
  '@min-[34rem]/mail-list:grid @min-[34rem]/mail-list:grid-cols-[minmax(7.5rem,1fr)_minmax(0,2fr)_minmax(5rem,0.7fr)_4rem] @min-[34rem]/mail-list:gap-3';

/** The customer a conversation is with: a lead of this site. */
interface Person {
  leadId: string;
  name: string;
  leadType?: string;
}

/** The start of a mail's text on one line, for the list. */
function snippet(text: string | undefined): string {
  return (text ?? '').replace(/\s+/g, ' ').trim().slice(0, 140);
}

/** Statuses worth seeing in the list: the customer did not get the mail, or may not have. */
const PROBLEMS: ReadonlySet<MailboxItem['mailStatus']> = new Set([
  'bounced',
  'complained',
  'failed',
  'uncertain',
  'skipped',
] as const);

function StatusBadge({ item }: { item: MailboxItem }) {
  const status = item.mailStatus ? MAIL_STATUS_BADGE[item.mailStatus] : undefined;
  if (!status) return null;
  return (
    <Badge
      variant="outline"
      title={status.title}
      className={cn('shrink-0 font-normal', status.className)}
    >
      {status.label}
    </Badge>
  );
}

function Avatar({ name }: { name: string }) {
  return (
    <span
      aria-hidden="true"
      className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary"
    >
      {initials(name) || '?'}
    </span>
  );
}

/** "New email": find the customer to write to among the site's leads. */
function FindCustomer({
  accessToken,
  workspaceId,
  onPick,
}: {
  accessToken: string;
  workspaceId: string;
  onPick: (person: Person) => void;
}) {
  const inputId = useId();
  const [term, setTerm] = useState('');
  const [found, setFound] = useState<(Person & { email?: string })[]>();
  const generation = useRef(0);

  useEffect(() => {
    const current = ++generation.current;
    const text = term.trim();
    if (text.length < SEARCH_MIN) {
      setFound(undefined);
      return;
    }
    const timer = setTimeout(() => {
      getStaffLeads(accessToken, workspaceId, {
        q: text.slice(0, 100),
        view: 'active',
        pageSize: 6,
      }).then(
        (page) => {
          if (generation.current !== current) return;
          setFound(
            page.leads.map((lead) => ({
              leadId: lead.id,
              name: leadDisplayName(lead.contact),
              leadType: lead.leadType,
              ...(lead.contact.email ? { email: lead.contact.email } : {}),
            })),
          );
        },
        () => {
          if (generation.current === current) setFound([]);
        },
      );
    }, SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [term, accessToken, workspaceId]);

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <Label htmlFor={inputId}>Write to</Label>
      <Input
        id={inputId}
        value={term}
        autoFocus
        autoComplete="off"
        placeholder="Name, email, phone or order number"
        onChange={(event) => setTerm(event.target.value)}
      />
      {found ? (
        found.length === 0 ? (
          <p className="text-sm text-muted-foreground">No customer matches.</p>
        ) : (
          <ul aria-label="Customers found" className="divide-y rounded-md border">
            {found.map((person) => (
              <li key={person.leadId}>
                <button
                  type="button"
                  onClick={() => onPick(person)}
                  className="flex w-full flex-col px-3 py-2 text-left text-sm hover:bg-muted/40"
                >
                  <span className="font-medium">{person.name}</span>
                  <span className="text-xs text-muted-foreground">
                    {person.email ?? 'No email address'}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )
      ) : null}
    </div>
  );
}

/** Ask AI's few lines on where a conversation stands, shown above it. */
function Summary({
  accessToken,
  workspaceId,
  leadId,
  onClose,
}: {
  accessToken: string;
  workspaceId: string;
  leadId: string;
  onClose: () => void;
}) {
  const load = useMemo(
    () => () => assistAiMail(accessToken, workspaceId, { task: 'summary', leadId }),
    [accessToken, workspaceId, leadId],
  );
  const summary = useResource(load);
  return (
    <section
      aria-label="AI summary"
      className="mb-4 rounded-xl border border-primary/30 bg-primary/5 px-4 py-3 text-sm"
    >
      <div className="flex items-center gap-2">
        <SparklesIcon aria-hidden="true" className="size-4 text-primary" />
        <h3 className="flex-1 font-medium">Summary</h3>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="size-7"
          aria-label="Close summary"
          onClick={onClose}
        >
          <XIcon aria-hidden="true" />
        </Button>
      </div>
      {summary.failure ? (
        <p role="alert" className="mt-1 text-destructive">
          {describeError(summary.failure, 'summarize the emails')}
        </p>
      ) : (
        <p role="status" className="mt-1 leading-relaxed break-words whitespace-pre-line">
          {summary.data?.summary ?? 'AI is reading the emails…'}
        </p>
      )}
    </section>
  );
}

/** One customer's mails, oldest at the top like a conversation, the writing box under them. */
function Conversation({
  accessToken,
  workspaceId,
  workspaceSlug,
  person,
  version,
  onSent,
  onBack,
  composing,
  suggestReply,
  onCompose,
  onCloseComposer,
}: {
  accessToken: string;
  workspaceId: string;
  workspaceSlug: string;
  person: Person;
  /** Bumped when a mail to this site was sent elsewhere (Ask AI, the lead page). */
  version: number;
  onSent: () => void;
  onBack: () => void;
  composing: boolean;
  /** The composer was opened with "Reply with AI". */
  suggestReply: boolean;
  onCompose: (withAi: boolean) => void;
  onCloseComposer: () => void;
}) {
  const { members } = useLeadWorkspace(workspaceSlug);
  const ai = useMailAi();
  /** The newest mail when the summary was asked for: a newer one makes it out of date. */
  const [summaryOf, setSummaryOf] = useState<string>();
  const load = useMemo(
    () => () => listMailbox(accessToken, workspaceId, { leadId: person.leadId }),
    // `version` asks again without changing the request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [accessToken, workspaceId, person.leadId, version],
  );
  const thread = useResource(load);
  const canReply = Boolean(thread.data || thread.error);
  const readingPane = useRef<HTMLDivElement>(null);
  const replyButton = useRef<HTMLButtonElement>(null);
  const restoreReplyFocus = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const openedForCompose = useRef(composing);
  useEffect(() => {
    if (!openedForCompose.current) heading.current?.focus({ preventScroll: true });
  }, []);
  const mails = useMemo(() => [...(thread.data?.items ?? [])].reverse(), [thread.data]);
  const latest = mails[mails.length - 1];
  const newest = latest?.id;
  const answering = latest?.direction === 'in';
  useEffect(() => {
    const pane = readingPane.current;
    if (pane) pane.scrollTop = pane.scrollHeight;
  }, [newest]);
  // The writing box is under the last mail: bring it into view.
  useEffect(() => {
    const pane = readingPane.current;
    if (composing && pane) pane.scrollTop = pane.scrollHeight;
  }, [composing]);
  useEffect(() => {
    if (!composing && canReply && restoreReplyFocus.current) {
      replyButton.current?.focus();
      restoreReplyFocus.current = false;
    }
  }, [composing, canReply]);
  const leadType = person.leadType ?? mails[0]?.lead.leadType;
  // A conversation opened by its link has no row to read the name from: the mails carry it.
  const name = mails[0]?.lead.name ?? person.name;
  const total = thread.data?.page.total ?? 0;
  const drafted = mailDraft(workspaceId, person.leadId) !== undefined;

  // A mail leaves within a minute: look again, so "Sending" does not sit there
  // inviting a second send. A few looks, not a poll.
  const reloadThread = thread.reload;
  const looks = useRef(0);
  const waiting = mails.some((mail) => mail.mailStatus === 'queued');
  useEffect(() => {
    if (!waiting || looks.current >= 3) return;
    const timer = window.setTimeout(() => {
      looks.current += 1;
      void reloadThread();
    }, 75_000);
    return () => window.clearTimeout(timer);
  }, [waiting, reloadThread, thread.data]);

  return (
    <section
      aria-label={`Emails to ${name}`}
      className="@container/mail flex min-h-0 min-w-0 flex-col bg-card"
    >
      <header className="flex shrink-0 items-center gap-2.5 border-b px-3 py-3 sm:px-5">
        <Button
          type="button"
          size="sm"
          variant="ghost"
          aria-label="Back to the list"
          className="shrink-0"
          onClick={onBack}
        >
          <ArrowLeftIcon aria-hidden="true" className="size-4 lg:hidden" />
          <XIcon aria-hidden="true" className="hidden size-4 lg:block" />
        </Button>
        <Avatar name={name} />
        <div className="min-w-0 flex-1">
          <h2 ref={heading} tabIndex={-1} title={name} className="text-base font-semibold">
            {/* On its own element: a heading's text-wrap undoes `truncate`. */}
            <span className="block truncate">{name}</span>
          </h2>
          {leadType ? (
            <p className="truncate text-xs text-muted-foreground">{leadTypeLabel(leadType)}</p>
          ) : null}
        </div>
        {ai?.reads && newest ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            aria-label="Summarize with AI"
            disabled={summaryOf === newest}
            onClick={() => {
              setSummaryOf(newest);
              if (readingPane.current) readingPane.current.scrollTop = 0;
            }}
          >
            <SparklesIcon aria-hidden="true" className="size-3.5 text-primary" />
            <span className="hidden @min-[32rem]/mail:inline">Summarize</span>
          </Button>
        ) : null}
        <Button asChild size="sm" variant="outline">
          <Link href={`/w/${workspaceSlug}/leads/${person.leadId}`} aria-label="Open lead">
            <span className="@max-[24rem]/mail:hidden">Open lead</span>
            <ArrowUpRightIcon aria-hidden="true" className="size-3.5" />
          </Link>
        </Button>
      </header>

      <div
        ref={readingPane}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-4 sm:px-4"
      >
        <div className="mx-auto max-w-3xl">
          {ai?.reads && newest && summaryOf === newest ? (
            <Summary
              accessToken={accessToken}
              workspaceId={workspaceId}
              leadId={person.leadId}
              onClose={() => setSummaryOf(undefined)}
            />
          ) : null}
          {thread.error && !thread.data ? (
            <p role="alert" className="text-sm text-destructive">
              {describeError(thread.failure, 'load the emails')}
            </p>
          ) : !thread.data ? (
            <LoadingSkeleton label="Loading emails…" variant="list" rows={2} />
          ) : mails.length === 0 ? (
            <p className="m-auto text-sm text-muted-foreground">No emails to {name} yet.</p>
          ) : (
            <ol aria-label="Emails" className="space-y-3">
              {total > mails.length ? (
                <li className="border-b px-4 py-3 text-center text-xs text-muted-foreground">
                  These are the newest {mails.length} of {total} emails. Open the lead to read the
                  older ones.
                </li>
              ) : null}
              {mails.map((mail) => (
                <li
                  key={mail.id}
                  data-direction={mail.direction}
                  className={cn(
                    'rounded-lg px-2 py-3 text-sm sm:px-3',
                    mail.direction === 'out' && 'ml-5 border border-border/70 bg-muted/50',
                  )}
                >
                  <div className="flex items-start gap-2">
                    <div className="min-w-0 flex-1">
                      <h3 className="text-[15px] font-semibold break-words">{mailTitle(mail)}</h3>
                      <p className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted-foreground">
                        {mail.direction === 'in' ? (
                          <ReplyIcon aria-hidden="true" className="size-3.5 text-primary" />
                        ) : mail.automation || mail.appName ? (
                          <BotIcon aria-hidden="true" className="size-3.5" />
                        ) : null}
                        {mail.direction === 'in'
                          ? `${name} replied${mail.otherSender ? ' from another address' : ''}`
                          : mailSender(mail, members)}{' '}
                        · <time dateTime={mail.createdAt}>{dateTimeLabel(mail.createdAt)}</time>
                      </p>
                    </div>
                    <StatusBadge item={mail} />
                  </div>
                  {mail.text ? (
                    <p className="mt-4 leading-relaxed break-words whitespace-pre-wrap">
                      {mail.text}
                    </p>
                  ) : (
                    <p className="mt-3 text-muted-foreground">
                      The words of this email were not kept: it was sent before the CRM saved email
                      text, or the customer’s data has been erased.
                    </p>
                  )}
                  {mail.textCut ? (
                    <p className="mt-2 text-xs text-muted-foreground">
                      This is the start of a long email; the rest was not kept.
                    </p>
                  ) : null}
                </li>
              ))}
            </ol>
          )}
          {composing ? (
            <MailComposer
              accessToken={accessToken}
              workspaceId={workspaceId}
              leadId={person.leadId}
              name={name}
              suggestedSubject={replySubject(latest?.subject)}
              answering={answering}
              suggestReply={suggestReply}
              onClose={() => {
                restoreReplyFocus.current = true;
                onCloseComposer();
              }}
              onSent={() => {
                restoreReplyFocus.current = true;
                onCloseComposer();
                onSent();
              }}
            />
          ) : null}
        </div>
      </div>
      {!composing && canReply ? (
        <div className="flex shrink-0 items-center justify-end gap-2 border-t px-3 py-2.5 sm:px-5">
          {ai?.reads && answering && !drafted ? (
            <Button type="button" size="sm" variant="outline" onClick={() => onCompose(true)}>
              <SparklesIcon aria-hidden="true" className="text-primary" />
              Reply with AI
            </Button>
          ) : null}
          <Button ref={replyButton} type="button" size="sm" onClick={() => onCompose(false)}>
            <ReplyIcon aria-hidden="true" />
            {drafted
              ? 'Continue draft'
              : thread.data && mails.length === 0
                ? 'Write an email'
                : 'Reply'}
          </Button>
        </div>
      ) : null}
    </section>
  );
}

/**
 * Shared inbox: the site's mail as conversations. The customers written to on the
 * left (their latest mail each); the chosen customer's mails on the right, with
 * a composer on demand, the customer's replies among them when the site
 * receives them (else they go to its reply-to mailbox). The chosen customer is `?lead=` in the address, which is
 * also how Ask AI knows whom a draft is for.
 */
export function Mailbox({ workspaceSlug }: { workspaceSlug: string }) {
  const { workspaceId, accessToken } = useLeadWorkspace(workspaceSlug);
  const router = useRouter();
  const pathname = usePathname();
  const queried = useSearchParams().get('lead');
  const leadId = queried !== null && LEAD_ID.test(queried) ? queried : undefined;
  const [page, setPage] = useState(1);
  const [finding, setFinding] = useState(false);
  const [composeFor, setComposeFor] = useState<{ leadId: string; withAi: boolean }>();
  /** The customer last opened, who may have no row in the list (no mail yet, or another filter). */
  const [picked, setPicked] = useState<Person>();
  const [version, setVersion] = useState(0);
  const [box, setBox] = useState<'all' | MailboxBox>('all');
  const [tag, setTag] = useState('');
  const siteTags = useSiteTags(accessToken, workspaceId, version);
  /** What is typed, and what the list was asked for a moment later. */
  const [filter, setFilter] = useState('');
  const [search, setSearch] = useState('');
  const [collapsed, setCollapsed] = useState<Partial<Record<'in' | 'out', boolean>>>({});
  const filterId = useId();
  const listRef = useRef<HTMLElement>(null);
  const newEmailRef = useRef<HTMLButtonElement>(null);
  const pickedRecipient = useRef(false);
  const returnTo = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (leadId || !returnTo.current) return;
    const previous = listRef.current?.querySelector<HTMLButtonElement>(
      `[data-conversation="${returnTo.current}"]`,
    );
    (previous ?? newEmailRef.current)?.focus();
    returnTo.current = undefined;
  }, [leadId]);
  const load = useMemo(
    () =>
      accessToken && workspaceId
        ? () => {
            const view = { page, ...(box === 'all' ? {} : { box }), ...(tag ? { tag } : {}) };
            return search
              ? searchMailbox(accessToken, workspaceId, { ...view, q: search })
              : listMailbox(accessToken, workspaceId, view);
          }
        : undefined,
    [accessToken, workspaceId, page, box, tag, search],
  );
  useEffect(() => {
    const text = filter.trim().slice(0, 100);
    const next = text.length < SEARCH_MIN ? '' : text;
    if (next === search) return;
    const timer = setTimeout(
      () => {
        setPage(1);
        setSearch(next);
      },
      next ? SEARCH_DELAY_MS : 0,
    );
    return () => clearTimeout(timer);
  }, [filter, search]);
  const people = useResource(load);
  const reloadPeople = people.reload;

  // A mail sent from Ask AI or a lead panel shows here without a refresh.
  useEffect(() => {
    const saved = () => {
      setVersion((current) => current + 1);
      void reloadPeople();
    };
    window.addEventListener(LEAD_WORK_SAVED, saved);
    return () => window.removeEventListener(LEAD_WORK_SAVED, saved);
  }, [reloadPeople]);

  // The list got shorter (leads archived) while a later page was open: go back to the first.
  const emptyPage = people.data !== undefined && people.data.items.length === 0 && page > 1;
  useEffect(() => {
    if (emptyPage) setPage(1);
  }, [emptyPage]);

  if (!accessToken || !workspaceId) return null;
  if (people.error && !people.data) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {people.error === 'permission_denied'
          ? "Your role doesn't show customer emails. Ask the owner if you need to read them."
          : describeError(people.failure, 'load the mail')}
      </p>
    );
  }
  if (!people.data) return <LoadingSkeleton label="Loading mail…" variant="mail" />;

  const { items, counts } = people.data;
  const narrowed = Boolean(search) || box !== 'all' || tag !== '';
  const pages = Math.max(1, Math.ceil(people.data.page.total / people.data.page.pageSize));
  const choose = (next: string | undefined) => {
    const address = next ? `${pathname}?lead=${next}` : pathname;
    // From the list, a new step: the browser's Back closes the conversation.
    if (next && !leadId) router.push(address, { scroll: false });
    else router.replace(address, { scroll: false });
  };
  const row = items.find((item) => item.lead.id === leadId);
  const person: Person | undefined =
    leadId === undefined
      ? undefined
      : row
        ? {
            leadId,
            name: row.lead.name ?? 'Unnamed customer',
            leadType: row.lead.leadType,
          }
        : picked?.leadId === leadId
          ? picked
          : { leadId, name: 'Customer' };

  // The backend's counts cover every page; an older one sends none.
  const groups = [
    {
      direction: 'in',
      label: 'Customer replies',
      count: box === 'problems' ? 0 : counts?.replies,
    },
    {
      direction: 'out',
      label: 'Sent mail',
      count: counts && (box === 'problems' ? counts.problems : counts.all - counts.replies),
    },
  ] as const;

  return (
    <div
      className={cn(
        'grid h-[calc(100dvh-9rem-var(--crm-preview-height,0px))] min-h-[22rem] grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)] overflow-hidden rounded-xl border bg-card',
        person && 'lg:grid-cols-[minmax(17rem,2fr)_minmax(0,3fr)]',
      )}
    >
      <aside
        ref={listRef}
        aria-label="Customers"
        className={cn(
          '@container/mail-list flex min-h-0 min-w-0 flex-col',
          person && 'hidden lg:flex lg:border-r',
        )}
      >
        <header className="flex shrink-0 items-center gap-2 px-3 pt-3 pb-2 sm:px-4">
          <InboxIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          <h2 className="min-w-0 flex-1 truncate text-sm font-semibold">Shared inbox</h2>
        </header>
        {people.error ? (
          <p role="alert" className="px-3 py-2 text-sm text-destructive">
            {describeError(people.failure, 'refresh the mail')}
          </p>
        ) : null}
        <div className="flex items-center justify-end gap-2 px-3 pb-3 sm:px-4">
          {items.length > 0 || narrowed || filter ? (
            <div className="relative mr-auto min-w-0 flex-1 max-w-sm">
              <Label htmlFor={filterId} className="sr-only">
                Search conversations
              </Label>
              <SearchIcon
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
              />
              <Input
                id={filterId}
                value={filter}
                autoComplete="off"
                placeholder="Search name, email or words"
                className="h-9 bg-background pr-9 pl-8 text-base sm:text-[13px]"
                onChange={(event) => setFilter(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Escape' && filter) {
                    event.stopPropagation();
                    setFilter('');
                  }
                }}
              />
              {filter ? (
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  aria-label="Clear search"
                  className="absolute top-1/2 right-0.5 size-7 -translate-y-1/2"
                  onClick={() => setFilter('')}
                >
                  <XIcon aria-hidden="true" className="size-4" />
                </Button>
              ) : null}
            </div>
          ) : null}
          <Button ref={newEmailRef} type="button" size="sm" onClick={() => setFinding(true)}>
            <PenLineIcon aria-hidden="true" className="size-3.5" />
            New email
          </Button>
        </div>
        <div className="flex shrink-0 items-center gap-2 border-y px-3 py-2 text-xs font-medium text-muted-foreground sm:px-4">
          <SegmentedControl<'all' | MailboxBox>
            size="sm"
            aria-label="Show"
            value={box}
            onChange={(next) => {
              setPage(1);
              setBox(next);
            }}
            options={[
              { value: 'all', label: 'All', count: counts?.all },
              { value: 'replies', label: 'Replies', count: counts?.replies },
              { value: 'problems', label: 'Not delivered', count: counts?.problems },
            ]}
          />
          {siteTags.length > 0 ? (
            <NativeSelect
              aria-label="Tag"
              value={tag}
              className="h-8 w-auto max-w-40 min-w-0 text-xs"
              onChange={(event) => {
                setPage(1);
                setTag(event.target.value);
              }}
            >
              <option value="">Any tag</option>
              {siteTags.map((entry) => (
                <option key={entry.tag} value={entry.tag}>
                  {entry.tag}
                </option>
              ))}
            </NativeSelect>
          ) : null}
          {!people.data.repliesEnabled ? (
            <span className="ml-auto hidden text-right font-normal @min-[40rem]/mail-list:inline">
              Replies go to the site’s reply-to mailbox.
            </span>
          ) : null}
        </div>
        {items.length === 0 && !narrowed ? (
          <EmptyState
            bare
            className="m-auto px-3"
            icon={<MailIcon />}
            title="No emails have been sent to customers yet."
            text="Press New email to write the first one."
          />
        ) : items.length === 0 ? (
          <EmptyState
            bare
            className="m-auto px-3"
            icon={search ? <SearchIcon /> : <InboxIcon />}
            title={
              search || tag
                ? 'No conversations match'
                : box === 'replies'
                  ? 'No replies are waiting'
                  : 'Every email went out'
            }
            text={
              search
                ? 'Check the spelling, or try part of the name or a word from the email.'
                : tag
                  ? `No customer tagged “${tag}” has emails here.`
                  : box === 'replies'
                    ? 'A customer who answers shows here until you write back.'
                    : 'An email that bounces or is not sent shows here.'
            }
            action={
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  setFilter('');
                  setPage(1);
                  setBox('all');
                  setTag('');
                }}
              >
                Show all
              </Button>
            }
          />
        ) : (
          <>
            <div
              aria-hidden="true"
              className={cn(
                'mx-3 mt-2 hidden shrink-0 rounded-md bg-muted/60 px-2 py-2 text-xs text-muted-foreground sm:mx-4 sm:px-4',
                INBOX_COLUMNS,
              )}
            >
              <span>Customer</span>
              <span>Message</span>
              <span>Lead type</span>
              <span className="text-right">Latest</span>
            </div>
            <ul
              aria-label="Conversations"
              aria-busy={people.loading || undefined}
              className="mx-3 min-h-0 flex-1 overflow-y-auto overscroll-contain sm:mx-4"
            >
              {groups.map(({ direction, label, count }) => {
                const conversations = items.filter(
                  (item) => (item.direction === 'in' ? 'in' : 'out') === direction,
                );
                if (conversations.length === 0) return null;
                const expanded = !collapsed[direction] || Boolean(search);
                return (
                  <Fragment key={direction}>
                    <li role="presentation" className="border-b bg-muted/20">
                      <button
                        type="button"
                        aria-expanded={expanded}
                        disabled={Boolean(search)}
                        onClick={() =>
                          setCollapsed((current) => ({ ...current, [direction]: expanded }))
                        }
                        className="flex w-full items-center gap-2 px-2 py-2.5 text-left text-xs font-medium text-muted-foreground hover:bg-accent/60 sm:px-4"
                      >
                        <ChevronDownIcon
                          aria-hidden="true"
                          className={cn(
                            'size-3.5 transition-transform motion-reduce:transition-none',
                            !expanded && '-rotate-90',
                          )}
                        />
                        {label}
                        <CleanBadge
                          count={count ?? conversations.length}
                          max={Number.MAX_SAFE_INTEGER}
                        />
                      </button>
                    </li>
                    {expanded
                      ? conversations.map((item) => {
                          const name = item.lead.name ?? 'Unnamed customer';
                          const active = item.lead.id === leadId;
                          return (
                            <li key={item.lead.id} className="border-b last:border-b-0">
                              <button
                                type="button"
                                aria-current={active ? 'true' : undefined}
                                data-conversation={item.lead.id}
                                onClick={() => {
                                  setComposeFor(undefined);
                                  setPicked({
                                    leadId: item.lead.id,
                                    name,
                                    leadType: item.lead.leadType,
                                  });
                                  choose(item.lead.id);
                                }}
                                className={cn(
                                  'flex w-full items-center gap-2 px-2 py-2 text-left hover:bg-accent/60 focus-visible:outline-offset-[-2px] sm:px-4',
                                  INBOX_COLUMNS,
                                  active &&
                                    'bg-primary/8 shadow-[inset_2px_0_0_var(--primary)] hover:bg-primary/10',
                                )}
                              >
                                <span className="contents min-w-0 items-center gap-2 @min-[34rem]/mail-list:flex">
                                  <Avatar name={name} />
                                  <span className="hidden truncate text-[13px] font-medium @min-[34rem]/mail-list:block">
                                    {name}
                                  </span>
                                </span>
                                <span className="min-w-0 flex-1">
                                  <span className="flex items-center gap-2 @min-[34rem]/mail-list:hidden">
                                    <span className="min-w-0 flex-1 truncate text-[13px] font-medium">
                                      {name}
                                    </span>
                                    <time
                                      dateTime={item.createdAt}
                                      title={dateTimeLabel(item.createdAt)}
                                      className="shrink-0 text-xs text-muted-foreground"
                                    >
                                      {relativeTime(item.createdAt)}
                                    </time>
                                  </span>
                                  <span className="flex min-w-0 items-center gap-1.5">
                                    {direction === 'in' ? (
                                      <ReplyIcon
                                        aria-label="Replied"
                                        className="size-3.5 shrink-0 text-primary"
                                      />
                                    ) : null}
                                    <span
                                      className={cn(
                                        'truncate text-[13px]',
                                        direction === 'in' && 'font-semibold',
                                      )}
                                    >
                                      {mailTitle(item)}
                                    </span>
                                    {(item.mails ?? 1) > 1 ? (
                                      <span
                                        title={`${item.mails} emails`}
                                        className="shrink-0 rounded-full bg-muted px-1.5 text-xs text-muted-foreground tabular-nums"
                                      >
                                        {item.mails}
                                      </span>
                                    ) : null}
                                    {PROBLEMS.has(item.mailStatus) ? (
                                      <StatusBadge item={item} />
                                    ) : null}
                                    {!active && mailDraft(workspaceId, item.lead.id) ? (
                                      <span className="shrink-0 text-xs font-medium text-primary">
                                        Draft
                                      </span>
                                    ) : null}
                                    <span className="hidden min-w-0 truncate text-xs text-muted-foreground @min-[34rem]/mail-list:block">
                                      {snippet(item.text)}
                                    </span>
                                  </span>
                                  <span className="block truncate text-xs text-muted-foreground @min-[34rem]/mail-list:hidden">
                                    {snippet(item.text) ||
                                      MAIL_STATUS_BADGE[item.mailStatus ?? 'sent'].label}
                                  </span>
                                </span>
                                <span className="hidden min-w-0 @min-[34rem]/mail-list:block">
                                  <span className="inline-block max-w-full truncate rounded-md bg-primary/10 px-1.5 py-0.5 align-middle text-xs text-primary">
                                    {leadTypeLabel(item.lead.leadType)}
                                  </span>
                                </span>
                                <time
                                  dateTime={item.createdAt}
                                  title={dateTimeLabel(item.createdAt)}
                                  className="hidden text-right text-xs text-muted-foreground @min-[34rem]/mail-list:block"
                                >
                                  {relativeTime(item.createdAt)}
                                </time>
                              </button>
                            </li>
                          );
                        })
                      : null}
                  </Fragment>
                );
              })}
            </ul>
          </>
        )}
        {pages > 1 ? (
          <div className="flex items-center gap-2 border-t px-3 py-2 text-xs text-muted-foreground">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={page <= 1}
              onClick={() => setPage(page - 1)}
            >
              Previous
            </Button>
            <span className="mx-auto">
              Page {page} of {pages}
            </span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={page >= pages}
              onClick={() => setPage(page + 1)}
            >
              Next
            </Button>
          </div>
        ) : null}
      </aside>

      {person ? (
        <Conversation
          // Another customer starts from an empty conversation, not the last one's mails.
          key={person.leadId}
          accessToken={accessToken}
          workspaceId={workspaceId}
          workspaceSlug={workspaceSlug}
          person={person}
          version={version}
          composing={composeFor?.leadId === person.leadId}
          suggestReply={composeFor?.withAi ?? false}
          onCompose={(withAi) => setComposeFor({ leadId: person.leadId, withAi })}
          onCloseComposer={() => setComposeFor(undefined)}
          onBack={() => {
            returnTo.current = person.leadId;
            setComposeFor(undefined);
            choose(undefined);
          }}
          onSent={() => {
            setVersion((current) => current + 1);
            setPage(1);
            void reloadPeople();
          }}
        />
      ) : null}
      <Dialog open={finding} onOpenChange={setFinding}>
        <DialogContent
          className="sm:max-w-md"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (!pickedRecipient.current) newEmailRef.current?.focus();
            pickedRecipient.current = false;
          }}
        >
          <DialogHeader>
            <DialogTitle>New email</DialogTitle>
            <DialogDescription>Find a customer in this workspace.</DialogDescription>
          </DialogHeader>
          {finding ? (
            <FindCustomer
              accessToken={accessToken}
              workspaceId={workspaceId}
              onPick={(found) => {
                pickedRecipient.current = true;
                setPicked(found);
                setComposeFor({ leadId: found.leadId, withAi: false });
                setFinding(false);
                choose(found.leadId);
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}

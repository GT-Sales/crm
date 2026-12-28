'use client';

import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Fragment, useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { leadTypeLabel, type MailboxItem } from '@gt-sales/contracts';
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
  Textarea,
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
  SendIcon,
  SparklesIcon,
  XIcon,
} from 'lucide-react';

import { emailLeadCustomer, getStaffLeads, listMailbox } from '../../lib/api';
import { dateTimeLabel, relativeTime } from '../../lib/dates';
import { describeError } from '../../lib/error-text';
import { LEAD_WORK_SAVED } from '../../lib/lead-work-events';
import { initials } from '../../lib/people';
import { errorReason, useResource } from '../../lib/use-resource';
import { Badge as CleanBadge } from '../affect/badge-clean';
import { EmptyState } from '../affect/empty-state-clean';
import { useOptionalAssistant } from '../ai/assistant-provider';
import { LoadingSkeleton } from '../crm/loading-skeleton';
import { leadDisplayName } from '../leads/lead-display';
import { MAIL_STATUS_BADGE, mailSender, mailTitle } from '../leads/lead-mail';
import { useLeadWorkspace } from '../leads/use-lead-workspace';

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

/** The writing box under a conversation, with Ask AI to draft the mail. */
function Reply({
  accessToken,
  workspaceId,
  person,
  onSent,
  open,
  onClose,
}: {
  accessToken: string;
  workspaceId: string;
  person: Person;
  onSent: () => void;
  open: boolean;
  onClose: () => void;
}) {
  const formId = useId();
  const assistant = useOptionalAssistant();
  const aiReady =
    assistant?.capabilities.status === 'ready' && assistant.capabilities.data.available;
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState<string>();
  const [asking, setAsking] = useState(false);
  const [brief, setBrief] = useState('');
  const subjectRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (open) subjectRef.current?.focus();
  }, [open]);

  async function send(event: FormEvent) {
    event.preventDefault();
    if (sending || !subject.trim() || !body.trim()) return;
    setSending(true);
    setMessage(undefined);
    try {
      await emailLeadCustomer(accessToken, workspaceId, person.leadId, {
        subject: subject.trim(),
        body: body.trim(),
      });
      setSubject('');
      setBody('');
      onSent();
    } catch (error) {
      const reason = errorReason(error);
      setMessage(
        reason === 'conflict'
          ? 'This customer has no usable email address. Add one on the lead first.'
          : reason === 'feature_not_ready'
            ? 'Emailing customers is not set up for this site yet. Ask the owner to set up Settings → Email.'
            : reason === 'permission_denied'
              ? "Your role can't email customers. It needs the Agent role."
              : reason === 'lead_trashed'
                ? 'This lead is archived. Restore it to email the customer.'
                : describeError(error, 'send the email'),
      );
    } finally {
      setSending(false);
    }
  }

  function askAi(event: FormEvent) {
    event.preventDefault();
    const wanted = brief.trim();
    if (!assistant || !wanted) return;
    // Ask AI already knows the customer: the page's address names the lead.
    assistant.open();
    const question = `Write an email to this customer (${person.name}). ${wanted}`;
    let sent = assistant.send(question);
    if (!sent && assistant.conversations.load.status !== 'idle') {
      // The open conversation cannot take a question (still opening, or gone): a new one can.
      assistant.newChat();
      sent = assistant.send(question);
    }
    // The brief stays when nothing was sent (an answer is still coming), so it is not lost.
    if (!sent) return;
    setBrief('');
    setAsking(false);
  }

  return (
    <div hidden={!open} className="mt-5 rounded-xl border bg-card shadow-xs">
      <div className="flex items-center justify-between gap-2 border-b px-4 py-2">
        <p className="truncate text-sm font-medium">To {person.name}</p>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="size-8"
          aria-label="Close composer"
          disabled={sending}
          onClick={onClose}
        >
          <XIcon aria-hidden="true" />
        </Button>
      </div>
      <div className="p-4">
        {asking ? (
          <form
            onSubmit={askAi}
            aria-label="Write with AI"
            className="mb-3 flex flex-col gap-2 rounded-lg border border-primary/30 bg-primary/5 p-3"
          >
            <Label htmlFor={`${formId}-brief`}>What should the email say?</Label>
            <Textarea
              id={`${formId}-brief`}
              value={brief}
              rows={2}
              autoFocus
              maxLength={600}
              placeholder="For example: tell them the SIM was mailed today and arrives in 3 to 5 days"
              onChange={(event) => setBrief(event.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              Ask AI writes a draft in its panel. You can edit it there and press Send; nothing goes
              out until you do.
            </p>
            <div className="flex items-center gap-2">
              <Button type="submit" size="sm" disabled={!brief.trim()}>
                <SparklesIcon aria-hidden="true" className="size-3.5" />
                Write the draft
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setAsking(false)}>
                Cancel
              </Button>
            </div>
          </form>
        ) : null}
        <form
          onSubmit={(event) => void send(event)}
          aria-label="New email"
          className="flex flex-col gap-2"
        >
          <Label htmlFor={`${formId}-subject`} className="sr-only">
            Subject
          </Label>
          <Input
            ref={subjectRef}
            id={`${formId}-subject`}
            value={subject}
            maxLength={150}
            placeholder="Subject"
            onChange={(event) => setSubject(event.target.value)}
          />
          <Label htmlFor={`${formId}-body`} className="sr-only">
            Message
          </Label>
          <Textarea
            id={`${formId}-body`}
            value={body}
            rows={4}
            maxLength={3500}
            placeholder={`Write to ${person.name}…`}
            onChange={(event) => setBody(event.target.value)}
          />
          {message ? (
            <p role="alert" className="text-sm text-destructive">
              {message}
            </p>
          ) : null}
          <div className="flex flex-wrap items-center gap-2">
            {aiReady && !asking ? (
              <Button type="button" size="sm" variant="outline" onClick={() => setAsking(true)}>
                <SparklesIcon aria-hidden="true" className="size-3.5 text-primary" />
                Write with AI
              </Button>
            ) : null}
            <span className="mr-auto text-xs text-muted-foreground">
              Sent from this site’s own sender, within a minute.
            </span>
            <Button type="submit" size="sm" disabled={sending || !subject.trim() || !body.trim()}>
              <SendIcon aria-hidden="true" className="size-3.5" />
              {sending ? 'Sending…' : 'Send'}
            </Button>
          </div>
        </form>
      </div>
    </div>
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
  onCompose: () => void;
  onCloseComposer: () => void;
}) {
  const { members } = useLeadWorkspace(workspaceSlug);
  const load = useMemo(
    () => () => listMailbox(accessToken, workspaceId, { leadId: person.leadId }),
    // `version` asks again without changing the request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [accessToken, workspaceId, person.leadId, version],
  );
  const thread = useResource(load);
  const readingPane = useRef<HTMLDivElement>(null);
  const replyButton = useRef<HTMLButtonElement>(null);
  const restoreReplyFocus = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const openedForCompose = useRef(composing);
  useEffect(() => {
    if (!openedForCompose.current) heading.current?.focus({ preventScroll: true });
  }, []);
  const mails = useMemo(() => [...(thread.data?.items ?? [])].reverse(), [thread.data]);
  const newest = mails[mails.length - 1]?.id;
  useEffect(() => {
    const pane = readingPane.current;
    if (pane) pane.scrollTop = pane.scrollHeight;
  }, [newest]);
  useEffect(() => {
    if (!composing && restoreReplyFocus.current) {
      replyButton.current?.focus();
      restoreReplyFocus.current = false;
    }
  }, [composing]);
  const leadType = person.leadType ?? mails[0]?.lead.leadType;
  // A conversation opened by its link has no row to read the name from: the mails carry it.
  const name = mails[0]?.lead.name ?? person.name;
  const total = thread.data?.page.total ?? 0;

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
    <section aria-label={`Emails to ${name}`} className="flex min-h-0 min-w-0 flex-col bg-card">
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
          <h2 ref={heading} tabIndex={-1} className="truncate text-base font-semibold">
            {name}
          </h2>
          {leadType ? (
            <p className="text-xs text-muted-foreground">{leadTypeLabel(leadType)}</p>
          ) : null}
        </div>
        <Button asChild size="sm" variant="outline">
          <Link href={`/w/${workspaceSlug}/leads/${person.leadId}`}>
            Open lead
            <ArrowUpRightIcon aria-hidden="true" className="size-3.5" />
          </Link>
        </Button>
      </header>

      <div
        ref={readingPane}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-4 sm:px-4"
      >
        <div className="mx-auto max-w-3xl">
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
          <Reply
            key={person.leadId}
            accessToken={accessToken}
            workspaceId={workspaceId}
            person={{ ...person, name }}
            open={composing}
            onClose={() => {
              restoreReplyFocus.current = true;
              onCloseComposer();
            }}
            onSent={onSent}
          />
        </div>
      </div>
      {!composing ? (
        <div className="flex shrink-0 items-center justify-end border-t px-3 py-2.5 sm:px-5">
          <Button ref={replyButton} type="button" size="sm" variant="outline" onClick={onCompose}>
            <ReplyIcon aria-hidden="true" />
            {thread.data && mails.length === 0 ? 'Write an email' : 'Reply'}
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
  const [composeFor, setComposeFor] = useState<string>();
  /** A customer picked by search, who may have no mail yet and so no row in the list. */
  const [picked, setPicked] = useState<Person>();
  const [version, setVersion] = useState(0);
  const [filter, setFilter] = useState('');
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
        ? () => listMailbox(accessToken, workspaceId, { page })
        : undefined,
    [accessToken, workspaceId, page],
  );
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

  const { items } = people.data;
  // Search the conversations on this page by customer or latest subject.
  const needle = filter.trim().toLowerCase();
  const shown = needle
    ? items.filter((item) =>
        [item.lead.name ?? 'Unnamed customer', mailTitle(item)].some((value) =>
          value.toLowerCase().includes(needle),
        ),
      )
    : items;
  const pages = Math.max(1, Math.ceil(people.data.page.total / people.data.page.pageSize));
  const choose = (next: string | undefined) =>
    router.replace(next ? `${pathname}?lead=${next}` : pathname, { scroll: false });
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

  const groups = [
    { direction: 'in', label: 'Customer replies' },
    { direction: 'out', label: 'Sent mail' },
  ] as const;

  return (
    <div
      className={cn(
        'grid h-[calc(100dvh-9rem-var(--crm-preview-height,0px))] min-h-[22rem] grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)] overflow-hidden rounded-xl border bg-card',
        person && 'lg:grid-cols-[minmax(0,1fr)_clamp(21rem,30%,27rem)]',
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
          {items.length > 0 ? (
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
                placeholder="Search name or subject"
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
          Conversations
          <CleanBadge count={people.data.page.total} max={Number.MAX_SAFE_INTEGER} />
          {!people.data.repliesEnabled ? (
            <span className="ml-auto text-right font-normal">
              Replies go to the site’s reply-to mailbox.
            </span>
          ) : null}
        </div>
        {items.length === 0 ? (
          <EmptyState
            bare
            className="m-auto px-3"
            icon={<MailIcon />}
            title="No emails have been sent to customers yet."
            text="Press New email to write the first one."
          />
        ) : shown.length === 0 ? (
          <EmptyState
            bare
            className="m-auto px-3"
            icon={<SearchIcon />}
            title="No conversations match"
            text={
              pages > 1
                ? 'Search covers this page. Try another page to find more conversations.'
                : 'Check the spelling, or try part of the name.'
            }
            action={
              <Button type="button" size="sm" variant="outline" onClick={() => setFilter('')}>
                Clear search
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
              className="mx-3 min-h-0 flex-1 overflow-y-auto overscroll-contain sm:mx-4"
            >
              {groups.map(({ direction, label }) => {
                const conversations = shown.filter(
                  (item) => (item.direction === 'in' ? 'in' : 'out') === direction,
                );
                if (conversations.length === 0) return null;
                const expanded = !collapsed[direction] || Boolean(needle);
                return (
                  <Fragment key={direction}>
                    <li role="presentation" className="border-b bg-muted/20">
                      <button
                        type="button"
                        aria-expanded={expanded}
                        disabled={Boolean(needle)}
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
                        <CleanBadge count={conversations.length} max={Number.MAX_SAFE_INTEGER} />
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
                                  setPicked(undefined);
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
          composing={composeFor === person.leadId}
          onCompose={() => setComposeFor(person.leadId)}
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
                setComposeFor(found.leadId);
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

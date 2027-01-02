'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  allowedStageMoves,
  leadCountdownField,
  leadStageLabel,
  leadTypeLabel,
  stageGates,
  type AssignableMember,
  type LeadAccess,
  type LeadListItem,
  type LeadTableColumn,
  type LeadTagSummary,
  type PropertyCatalog,
} from '@gt-sales/contracts';
import {
  Button,
  Checkbox,
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@gt-sales/ui';
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronsLeftIcon,
  ChevronsRightIcon,
  CopyIcon,
  ExternalLinkIcon,
  MoreHorizontalIcon,
  InboxIcon,
  PanelRightOpenIcon,
  UserPlusIcon,
  UserRoundIcon,
} from 'lucide-react';

import { getStaffLeads, updateStaffLead } from '../../lib/api';
import { notifyLeadWorkSaved } from '../../lib/lead-work-events';
import { toast } from '../../lib/toast';
import { keptKey, keptLeadLists } from '../../lib/kept-screens';
import { errorReason, useResource } from '../../lib/use-resource';
import { stageMoveRefusal } from './stage-move-dialog';
import {
  dateTimeLabel,
  dayLabel,
  dueLabel,
  dueTone,
  recentOrDate,
  todayDay,
} from '../../lib/dates';
import { assigneeName, memberName } from '../../lib/people';
import { describeError } from '../../lib/error-text';
import { PropertyValueText } from '../properties/property-value';
import type { InboxQuery } from './inbox-query';
import {
  LEAD_PAGE_SIZE_KEY,
  LEAD_PAGE_SIZES,
  useStoredChoice,
  type LeadPageSize,
  type TableDensity,
} from './view-preferences';
import { TableRowsSkeleton } from '../crm/loading-skeleton';
import { EmptyState } from '../affect/empty-state-clean';
import {
  CountdownLabel,
  leadDisplayName,
  leadNameWeight,
  NewBadge,
  PersonChip,
  StageBadge,
} from './lead-display';
import { RowTags, TagSummary } from './lead-tags';
import { useRowPress } from './use-row-press';
import { propertyColumnLabel, propertyColumnProperty } from './lead-fields';
import { readableSource } from '../../lib/source-label';

const HEAD_CELL = 'px-3 py-2.5 text-left font-medium whitespace-nowrap';
/** The row padding: comfortable or compact rows (View options). */
const CELL_Y = { comfortable: 'py-2.5', compact: 'py-1' } as const;
/**
 * Below `md` a row is two lines in the Lead cell (name and stage, then type,
 * assignee, source and last activity); the other columns are for wider screens.
 */
const WIDE = 'hidden md:table-cell';
/**
 * One long value sets its whole column's width, which leaves a gap beside every
 * other row: a long stage ("Non-serviceable address") is cut, its name in the
 * tooltip, as a long lead name is.
 */
const STAGE_CAP = 'max-w-[8rem]';

export const DUE_TONE_CLASS = {
  overdue: 'text-rose-700 dark:text-rose-300',
  today: 'text-amber-700 dark:text-amber-300',
  upcoming: 'text-muted-foreground',
} as const;

function ariaSortFor(
  currentSort: string | undefined,
  field: string,
): 'ascending' | 'descending' | 'none' {
  if (currentSort === `${field}:asc`) return 'ascending';
  if (currentSort === `${field}:desc`) return 'descending';
  return 'none';
}

/** The leads ticked for an action on several at once (the export). */
export interface LeadSelection {
  /** The ticked lead ids, across pages. */
  selected: ReadonlySet<string>;
  /** Every lead matching the list's filters, on every page, rather than a set of ids. */
  allMatching: boolean;
}

export const NO_LEAD_SELECTION: LeadSelection = { selected: new Set(), allMatching: false };

const countFormat = new Intl.NumberFormat('en-CA');
/** A menu renders in a portal, but its clicks still bubble to the row in React: stop them there. */
const stopRowClick = (event: { stopPropagation(): void }) => event.stopPropagation();
/**
 * A cell's value as a quiet menu button: the arrow shows on hover and focus,
 * over the cell's padding, so it takes no width from the columns at rest.
 */
const QUICK_TRIGGER =
  'group/quick relative -mx-1.5 inline-flex max-w-full items-center gap-1 rounded-md px-1.5 py-0.5 outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60';
const QUICK_CHEVRON =
  'absolute left-full size-3 text-muted-foreground opacity-0 transition-opacity group-hover/quick:opacity-100 group-focus-visible/quick:opacity-100 group-data-[state=open]/quick:opacity-100';

export function cycleLeadSort(currentSort: string | undefined, field: string): string | undefined {
  if (currentSort === `${field}:asc`) return `${field}:desc`;
  if (currentSort === `${field}:desc`) return undefined;
  return `${field}:asc`;
}

function SortableHeader({
  label,
  field,
  currentSort,
  canSort,
  onSort,
  className,
}: {
  label: string;
  field: string;
  currentSort: string | undefined;
  canSort: boolean;
  onSort?(next: string | undefined): void;
  className?: string;
}) {
  if (!canSort || !onSort) {
    return (
      <th scope="col" className={cn(HEAD_CELL, className)}>
        {label}
      </th>
    );
  }
  const direction = ariaSortFor(currentSort, field);
  return (
    <th
      scope="col"
      aria-sort={direction}
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onSort(cycleLeadSort(currentSort, field));
        }
      }}
      className={cn(HEAD_CELL, className)}
    >
      <button
        type="button"
        onClick={() => onSort(cycleLeadSort(currentSort, field))}
        className="inline-flex items-center gap-1 font-medium text-muted-foreground hover:text-foreground"
      >
        <span>{label}</span>
        <span aria-hidden="true" className="text-[10px]">
          {direction === 'ascending' ? '↑' : direction === 'descending' ? '↓' : '↕'}
        </span>
      </button>
    </th>
  );
}

/**
 * A row's `…` menu: open the lead (here or in a new tab), assign it to the
 * viewer, copy the email. Only what the row already has data and permission
 * for. Shown on hover and focus, and always on a touch screen; its clicks
 * never reach the row.
 */
function RowActions({
  name,
  pageHref,
  email,
  canAssignToMe,
  onOpen,
  onAssignToMe,
  onCopyEmail,
}: {
  name: string;
  pageHref: string;
  email?: string;
  canAssignToMe: boolean;
  onOpen(): void;
  onAssignToMe(): void;
  onCopyEmail(email: string): void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={`Actions for ${name}`}
          className="size-8 text-muted-foreground transition-opacity md:size-7 md:opacity-0 group-focus-within/row:opacity-100 group-hover/row:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100 motion-reduce:transition-none pointer-coarse:opacity-100"
          onClick={stopRowClick}
        >
          <MoreHorizontalIcon aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" onClick={stopRowClick}>
        <DropdownMenuItem onSelect={onOpen}>
          <PanelRightOpenIcon aria-hidden="true" />
          Open lead
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <a href={pageHref} target="_blank" rel="noopener noreferrer">
            <ExternalLinkIcon aria-hidden="true" />
            Open in new tab
          </a>
        </DropdownMenuItem>
        {canAssignToMe ? (
          <DropdownMenuItem onSelect={onAssignToMe}>
            <UserPlusIcon aria-hidden="true" />
            Assign to me
          </DropdownMenuItem>
        ) : null}
        {email ? (
          <DropdownMenuItem onSelect={() => onCopyEmail(email)}>
            <CopyIcon aria-hidden="true" />
            Copy email
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * The inbox as a table: one row per lead, newest activity first (follow-ups
 * due: most overdue first). Property columns read through the site's
 * catalogue; `waiting` holds the load while that catalogue is still needed.
 */
export function LeadsTable({
  workspaceSlug,
  workspaceId,
  accessToken,
  members,
  query,
  catalog,
  waiting,
  canUseProperties,
  tagging,
  onPage,
  onSort,
  onClearFilters,
  panel,
  reloadToken,
  openedLead,
  selection,
  onSelectionChange,
  selectionActions,
  selectionBar = true,
  onLoaded,
  density = 'comfortable',
}: {
  workspaceSlug: string;
  workspaceId: string;
  accessToken: string;
  members: readonly AssignableMember[];
  query: InboxQuery;
  catalog: PropertyCatalog;
  waiting?: boolean;
  canUseProperties?: boolean;
  /** The site's tags: with them, whoever manages leads adds one from a row. */
  tagging?: { known: readonly LeadTagSummary[]; canCreate: boolean; onTagged(): void };
  onPage(page: number): void;
  onSort?(sort: string | undefined): void;
  onClearFilters?(): void;
  /**
   * Rows open in the inbox's side panel instead of the lead page: a row or
   * its name opens `onOpen`, and the name links to `href` (the list with the
   * panel open) for a new tab.
   */
  panel?: {
    openId?: string;
    href(leadId: string): string;
    onOpen(leadId: string): void;
    /** The pointer rests on a lead: likely the next one opened. */
    onHover?(leadId: string): void;
  };
  /** A new value asks for the same page again (a lead changed in the side panel). */
  reloadToken?: number;
  /** A lead just opened for the first time: its "New" badge goes, nothing is read again. */
  openedLead?: string | undefined;
  /**
   * With a selection the table grows a checkbox column: a box per row, one in
   * the header for the page, and, once the whole page is ticked, the offer to
   * take every lead matching the filters. Without it the table is as before.
   */
  selection?: LeadSelection;
  onSelectionChange?(next: LeadSelection): void;
  /** What can be done with the ticked leads, shown beside their count. */
  selectionActions?: ReactNode;
  /**
   * False when the parent renders its own selection actions.
   */
  selectionBar?: boolean;
  /** Told how many leads match the filters, and which are on the page, each time a page arrives. */
  onLoaded?(info: {
    total: number;
    rowIds: readonly string[];
    leads: readonly LeadListItem[];
    access: LeadAccess;
    page: number;
    pageSize: number;
  }): void;
  /** Row padding, the viewer's choice in View options. */
  density?: TableDensity;
}) {
  const router = useRouter();
  const press = useRowPress(panel?.onHover);
  const [pageSizeChoice, setPageSizeChoice] = useStoredChoice<LeadPageSize>(
    LEAD_PAGE_SIZE_KEY,
    LEAD_PAGE_SIZES,
    '20',
  );
  const pageSize = Number(pageSizeChoice);
  // Due by the viewer's own today: due dates are calendar days.
  const dueBy = query.due ? todayDay() : undefined;
  const request = useMemo<Parameters<typeof getStaffLeads>[2]>(
    () => ({
      type: query.type,
      stage: query.stage,
      ...(query.importBatchId ? { importBatchId: query.importBatchId } : {}),
      assignee: query.assignee,
      q: query.q,
      view: query.archived ? 'archived' : 'active',
      dueBy,
      ...(query.where && query.where.length > 0 ? { where: query.where } : {}),
      ...(query.sort ? { sort: query.sort } : {}),
      ...(query.columns && query.columns.length > 0 ? { columns: query.columns } : {}),
      page: query.page,
      pageSize,
    }),
    [
      query.type,
      query.stage,
      query.assignee,
      query.importBatchId,
      query.q,
      query.archived,
      dueBy,
      query.where,
      query.sort,
      query.columns,
      query.page,
      pageSize,
    ],
  );
  const load = useMemo(
    () => (waiting ? undefined : () => getStaffLeads(accessToken, workspaceId, request)),
    [waiting, accessToken, workspaceId, request],
  );
  // A page, tab or filter seen before is back at once, and read again behind it.
  const leads = useResource(load, undefined, {
    store: keptLeadLists,
    key: keptKey(workspaceId, request),
  });
  // Asked again in place, keeping the rows on screen while it loads.
  const { mutate: mutateList } = leads;
  // Only a lead opened while this is on screen: a fresh list already knows.
  const seenOpened = useRef(openedLead);
  useEffect(() => {
    if (openedLead === undefined || seenOpened.current === openedLead) return;
    seenOpened.current = openedLead;
    mutateList((current) => ({
      ...current,
      leads: current.leads.map((lead) =>
        lead.id === openedLead ? { ...lead, isNew: false } : lead,
      ),
    }));
  }, [openedLead, mutateList]);
  const seenToken = useRef(reloadToken);
  const { reload } = leads;
  useEffect(() => {
    if (seenToken.current === reloadToken) return;
    seenToken.current = reloadToken;
    void reload();
  }, [reloadToken, reload]);
  const loadedPage = leads.data;
  const reportLoaded = useRef(onLoaded);
  useEffect(() => {
    reportLoaded.current = onLoaded;
  }, [onLoaded]);
  useEffect(() => {
    if (loadedPage)
      reportLoaded.current?.({
        total: loadedPage.page.total,
        rowIds: loadedPage.leads.map((lead) => lead.id),
        leads: loadedPage.leads,
        access: loadedPage.access,
        page: loadedPage.page.page,
        pageSize: loadedPage.page.pageSize,
      });
  }, [loadedPage]);
  const rows = leads.data?.leads ?? [];
  const page = leads.data?.page ?? { page: query.page, pageSize, total: 0 };
  const pages = Math.max(1, Math.ceil(page.total / page.pageSize));
  const pagerBusy = !leads.data || Boolean(waiting) || leads.loading;
  const leadHref = (lead: LeadListItem) =>
    panel ? panel.href(lead.id) : `/w/${workspaceSlug}/leads/${lead.id}`;
  const openLead = (lead: LeadListItem) =>
    panel ? panel.onOpen(lead.id) : router.push(leadHref(lead));
  const contactsAllowed = leads.data ? leads.data.access.contacts : (canUseProperties ?? false);
  const canSort = contactsAllowed && !query.archived && Boolean(onSort);

  // The type's countdown (a SIM order's arrival) gets a column; on every type's
  // tab, when this page holds a lead that has one.
  const countdownType = query.type ?? rows.find((lead) => lead.countdownDate)?.leadType;
  const countdownField = countdownType ? leadCountdownField(countdownType) : undefined;
  const showCol = (key: LeadTableColumn) => !query.hide.includes(key);
  const showingCountdown = Boolean(countdownField && showCol('countdown'));
  // The ordered plan, when this page holds a lead with one; passport and visa
  // dots on SIM orders, as the old admin showed them.
  const showingPlan = showCol('plan') && rows.some((lead) => Boolean(lead.planName));
  const showingDocuments =
    showCol('documents') &&
    (query.type === 'sim_order' || rows.some((lead) => lead.leadType === 'sim_order'));
  const initialLoading = !leads.data || Boolean(waiting);
  const propertyColumns = contactsAllowed
    ? (query.columns ?? []).filter((key) => !(showingCountdown && countdownField?.key === key))
    : [];
  const hasFilters = Boolean(
    query.importBatchId ||
    query.q ||
    query.stage ||
    query.assignee ||
    (query.where && query.where.length > 0),
  );
  const optionalColumns: readonly LeadTableColumn[] = [
    'stage',
    'assignee',
    'nextTask',
    'created',
    'source',
    'activity',
  ];
  const selecting = selection !== undefined && onSelectionChange !== undefined;

  // Stage and assignee change in place for whoever manages leads (not in the archive).
  const canQuickEdit = leads.data?.access.manage === true && !query.archived;
  const [quickBusy, setQuickBusy] = useState<string>();
  const self = members.find((member) => member.isSelf);
  async function quickUpdate(
    lead: LeadListItem,
    body: { stage: string } | { assignedActorId: string | null },
  ) {
    setQuickBusy(lead.id);
    // The row answers the click; the saved list replaces it, and a refused
    // change springs back.
    const show = (change: Partial<Pick<LeadListItem, 'stage' | 'assignedActorId'>>) =>
      leads.mutate((current) => ({
        ...current,
        leads: current.leads.map((entry) =>
          entry.id === lead.id ? { ...entry, ...change } : entry,
        ),
      }));
    show(body);
    try {
      await updateStaffLead(accessToken, workspaceId, lead.id, body);
      notifyLeadWorkSaved(workspaceId, lead.id);
      // The inbox asks the list to load again itself.
      if (reloadToken === undefined) void leads.reload();
    } catch (error) {
      show('stage' in body ? { stage: lead.stage } : { assignedActorId: lead.assignedActorId });
      const refusal =
        'stage' in body
          ? stageMoveRefusal(errorReason(error), lead.leadType, lead.stage)
          : undefined;
      toast(refusal ?? describeError(error, 'save the change'), { tone: 'error' });
    } finally {
      setQuickBusy(undefined);
    }
  }
  async function tagRow(lead: LeadListItem, tag: string) {
    setQuickBusy(lead.id);
    try {
      await updateStaffLead(accessToken, workspaceId, lead.id, { addTags: [tag] });
      notifyLeadWorkSaved(workspaceId, lead.id);
      // The parent reads the list and the site's tags again.
      tagging?.onTagged();
      toast(`Added “${tag}”.`);
    } catch (error) {
      toast(describeError(error, 'add the tag'), { tone: 'error' });
    } finally {
      setQuickBusy(undefined);
    }
  }
  async function copyEmail(email: string) {
    try {
      await navigator.clipboard.writeText(email);
      toast('Email copied.');
    } catch {
      toast('The browser did not allow copying. Open the lead and copy it from there.', {
        tone: 'error',
      });
    }
  }
  function quickStage(lead: LeadListItem, to: string) {
    // A move that asks for details or documents is made on the lead itself.
    if (stageGates(lead.leadType, to).length > 0) openLead(lead);
    else void quickUpdate(lead, { stage: to });
  }
  const canTagRows = canQuickEdit && tagging !== undefined;
  const rowTags = (lead: LeadListItem) =>
    tagging ? (
      <RowTags
        name={leadDisplayName(lead.contact)}
        tags={lead.tags ?? []}
        known={tagging.known}
        canCreate={tagging.canCreate}
        unfinished={lead.status === 'incomplete'}
        busy={quickBusy === lead.id}
        onPick={(tag) => void tagRow(lead, tag)}
      />
    ) : null;
  const isTicked = (leadId: string) =>
    selecting && (selection.allMatching || selection.selected.has(leadId));
  const tickedOnPage = rows.filter((lead) => isTicked(lead.id)).length;
  const pageTicked = rows.length > 0 && tickedOnPage === rows.length;
  const tickedCount = !selecting ? 0 : selection.allMatching ? page.total : selection.selected.size;

  function tickRow(leadId: string, on: boolean) {
    if (!selecting) return;
    // "Every lead matching" minus one is this page's other rows, as ticks.
    const next = new Set(selection.allMatching ? rows.map((lead) => lead.id) : selection.selected);
    if (on) next.add(leadId);
    else next.delete(leadId);
    onSelectionChange({ selected: next, allMatching: false });
  }
  function tickPage(on: boolean) {
    if (!selecting) return;
    const next = new Set(selection.allMatching ? [] : selection.selected);
    for (const lead of rows) {
      if (on) next.add(lead.id);
      else next.delete(lead.id);
    }
    onSelectionChange({ selected: next, allMatching: false });
  }

  const cell = cn('px-3', CELL_Y[density]);
  const columnCount =
    Number(selecting) +
    1 +
    1 /* row actions */ +
    Number(!query.type && showCol('type')) +
    optionalColumns.filter(showCol).length +
    Number(showingCountdown) +
    Number(showingPlan) +
    Number(showingDocuments) +
    propertyColumns.length;

  if (leads.error) {
    return (
      <p role="alert" className="py-10 text-center text-sm text-muted-foreground">
        {describeError(leads.failure, 'load the leads')}{' '}
        <button type="button" className="underline" onClick={() => void leads.reload()}>
          Try again
        </button>
      </p>
    );
  }

  return (
    <div className="@container/lead-table flex min-w-0 grow flex-col overflow-hidden rounded-xl border bg-card">
      {initialLoading ? (
        <span role="status" aria-label="Loading leads…" className="sr-only">
          Loading leads…
        </span>
      ) : null}
      {selectionBar && selecting && tickedCount > 0 ? (
        <div
          role="status"
          aria-label="Selected leads"
          className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b bg-primary/5 px-3 py-2 text-[13px]"
        >
          <span className="font-medium tabular-nums">
            {selection.allMatching
              ? `All ${countFormat.format(page.total)} leads matching are selected`
              : `${countFormat.format(tickedCount)} selected`}
          </span>
          {!selection.allMatching && pageTicked && page.total > tickedCount ? (
            <button
              type="button"
              className="text-primary underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
              onClick={() => onSelectionChange({ selected: new Set(), allMatching: true })}
            >
              Select all {countFormat.format(page.total)} leads matching
            </button>
          ) : null}
          <button
            type="button"
            className="text-muted-foreground underline-offset-2 outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring"
            onClick={() => onSelectionChange(NO_LEAD_SELECTION)}
          >
            Clear selection
          </button>
          {selectionActions ? <span className="ml-auto flex gap-2">{selectionActions}</span> : null}
        </div>
      ) : null}
      <div
        role="region"
        aria-label="Lead table"
        tabIndex={0}
        // The rows ask for 16rem and grow into what the window has left, whatever is above
        // and below them. The page scrolls only when a short window has less than that.
        // `relative` keeps each row's screen-reader text ("New") inside: placed from the page,
        // it made the page itself scroll as far as the last such row.
        className="relative min-h-64 grow basis-0 overflow-auto outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        <table
          className="w-full border-separate border-spacing-0 text-[13px] md:min-w-[760px]"
          aria-label="Leads"
          aria-busy={initialLoading || leads.loading}
        >
          <thead className="sticky top-0 z-10 bg-muted text-muted-foreground [&_th]:border-b">
            <tr className="text-left text-[12px]">
              {selecting ? (
                <th scope="col" className="w-10 py-2.5 pr-0 pl-3 text-left">
                  <Checkbox
                    aria-label="Select all leads on this page"
                    checked={pageTicked ? true : tickedOnPage > 0 ? 'indeterminate' : false}
                    disabled={rows.length === 0}
                    onCheckedChange={(checked) => tickPage(checked === true)}
                    className="block"
                  />
                </th>
              ) : null}
              {showCol('created') ? (
                <SortableHeader
                  className={WIDE}
                  label="Submitted"
                  field="createdAt"
                  currentSort={query.sort}
                  canSort={canSort}
                  onSort={onSort}
                />
              ) : null}
              <SortableHeader
                label="Lead"
                field="fullName"
                currentSort={query.sort}
                canSort={canSort}
                onSort={onSort}
              />
              {query.type || !showCol('type') ? null : (
                <th scope="col" className={cn(HEAD_CELL, WIDE)}>
                  Type
                </th>
              )}
              {showCol('stage') ? (
                <th scope="col" className={cn(HEAD_CELL, WIDE)}>
                  Stage
                </th>
              ) : null}
              {showCol('assignee') ? (
                <th scope="col" className={cn(HEAD_CELL, WIDE)}>
                  Assignee
                </th>
              ) : null}
              {showCol('nextTask') ? (
                <th scope="col" className={cn(HEAD_CELL, WIDE)}>
                  Next task
                </th>
              ) : null}
              {countdownField && showCol('countdown') ? (
                <SortableHeader
                  className={WIDE}
                  label={countdownField.label}
                  field={`prop.${countdownField.key}`}
                  currentSort={query.sort}
                  canSort={canSort}
                  onSort={onSort}
                />
              ) : null}
              {showingPlan ? (
                <th scope="col" className={cn(HEAD_CELL, WIDE)}>
                  Plan
                </th>
              ) : null}
              {showingDocuments ? (
                <th scope="col" className={cn(HEAD_CELL, WIDE)}>
                  Documents
                </th>
              ) : null}
              {propertyColumns.map((key) => (
                <SortableHeader
                  className={WIDE}
                  key={key}
                  label={propertyColumnLabel(query.type, key, catalog)}
                  field={`prop.${key}`}
                  currentSort={query.sort}
                  canSort={canSort}
                  onSort={onSort}
                />
              ))}
              {showCol('source') ? (
                <th scope="col" className={cn(HEAD_CELL, WIDE)}>
                  Source
                </th>
              ) : null}
              {showCol('activity') ? (
                query.archived ? (
                  <th scope="col" className={cn(HEAD_CELL, WIDE)}>
                    Archived
                  </th>
                ) : (
                  <SortableHeader
                    className={WIDE}
                    label="Last activity"
                    field="updatedAt"
                    currentSort={query.sort}
                    canSort={canSort}
                    onSort={onSort}
                  />
                )
              ) : null}
              <th scope="col" className="w-9 px-1.5">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {initialLoading ? (
              <TableRowsSkeleton columns={columnCount} />
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={columnCount} className="px-3 py-10">
                  <EmptyState
                    bare
                    icon={<InboxIcon />}
                    title={
                      query.archived
                        ? 'The archive is empty.'
                        : query.due
                          ? 'No follow-ups due today or earlier.'
                          : hasFilters
                            ? 'No leads match these filters.'
                            : 'No leads yet.'
                    }
                    action={
                      !query.archived && !query.due && hasFilters && onClearFilters ? (
                        <Button type="button" variant="outline" size="sm" onClick={onClearFilters}>
                          Clear filters
                        </Button>
                      ) : null
                    }
                  />
                </td>
              </tr>
            ) : (
              rows.map((lead) => {
                const assignee = assigneeName(lead.assignedActorId, members);
                const lastChange = query.archived
                  ? (lead.deletedAt ?? lead.updatedAt)
                  : lead.updatedAt;
                return (
                  <tr
                    key={lead.id}
                    aria-current={panel?.openId === lead.id ? 'true' : undefined}
                    data-selected={isTicked(lead.id) || undefined}
                    className="group/row cursor-pointer transition-colors hover:bg-muted/40 data-[selected=true]:bg-primary/5 aria-[current=true]:bg-primary/10 [&:not(:last-child)>td]:border-b"
                    {...press.rowProps(lead.id)}
                    onClick={(event) => {
                      // Let a real link or a text selection behave natively. The checkbox
                      // cell and the row's own menus open nothing; the space around a menu
                      // is part of the row.
                      if (
                        event.target instanceof Element &&
                        event.target.closest('a, button, [data-row-select]')
                      ) {
                        return;
                      }
                      if (press.selectedText(event)) return;
                      openLead(lead);
                    }}
                  >
                    {selecting ? (
                      <td
                        data-row-select
                        className={cn('w-10 cursor-default pr-0 pl-3', CELL_Y[density])}
                      >
                        <Checkbox
                          aria-label={`Select ${leadDisplayName(lead.contact)}`}
                          checked={isTicked(lead.id)}
                          onCheckedChange={(checked) => tickRow(lead.id, checked === true)}
                          className="block"
                        />
                      </td>
                    ) : null}
                    {showCol('created') ? (
                      <td
                        className={cn(cell, WIDE, 'whitespace-nowrap text-muted-foreground')}
                        title={dateTimeLabel(lead.createdAt)}
                      >
                        {recentOrDate(lead.createdAt)}
                      </td>
                    ) : null}
                    <td className={cn(cell, 'w-full max-w-0 md:w-auto md:max-w-[210px]')}>
                      <span className="flex min-w-0 items-center gap-1.5">
                        <Link
                          href={leadHref(lead)}
                          data-lead-id={lead.id}
                          data-opens-in-place={panel ? true : undefined}
                          title={leadDisplayName(lead.contact)}
                          // A link is dragged by a pointer that moves while pressed, and a
                          // drag is no click: the name must open its lead all the same.
                          draggable={false}
                          // The panel opens in the browser: a page read ahead per row is wasted.
                          prefetch={panel ? false : undefined}
                          className={cn(
                            'min-w-0 truncate text-foreground hover:underline',
                            leadNameWeight(lead.isNew),
                          )}
                          onClick={(event) => {
                            // A plain click opens the panel; a modifier-click opens a tab.
                            if (!panel || event.button !== 0) return;
                            if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
                              return;
                            }
                            event.preventDefault();
                            if (press.selectedText(event)) return;
                            panel.onOpen(lead.id);
                          }}
                        >
                          {leadDisplayName(lead.contact)}
                        </Link>
                        {lead.isNew ? <NewBadge /> : null}
                        {canTagRows && (lead.tags?.length ?? 0) === 0 ? rowTags(lead) : null}
                        {showCol('stage') ? (
                          <span className="ml-auto shrink-0 pl-2 md:hidden">
                            <StageBadge leadType={lead.leadType} stage={lead.stage} />
                          </span>
                        ) : null}
                      </span>
                      <span
                        data-slot="lead-row-phone-meta"
                        className="mt-0.5 block truncate text-xs text-muted-foreground md:hidden"
                      >
                        {[
                          query.type ? undefined : leadTypeLabel(lead.leadType),
                          assignee ?? 'Unassigned',
                          readableSource(lead.source),
                          recentOrDate(lastChange),
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                      {canTagRows && (lead.tags?.length ?? 0) > 0 ? (
                        rowTags(lead)
                      ) : (
                        <TagSummary tags={lead.tags} className="mt-1" />
                      )}
                    </td>
                    {query.type || !showCol('type') ? null : (
                      <td
                        className={cn(
                          cell,
                          WIDE,
                          'min-w-[120px] whitespace-nowrap text-muted-foreground',
                        )}
                      >
                        {leadTypeLabel(lead.leadType)}
                      </td>
                    )}
                    {showCol('stage') ? (
                      <td className={cn(cell, WIDE)}>
                        {canQuickEdit && allowedStageMoves(lead.leadType, lead.stage).length > 0 ? (
                          <DropdownMenu>
                            <DropdownMenuTrigger
                              disabled={quickBusy === lead.id}
                              aria-label={`Change stage of ${leadDisplayName(lead.contact)}, now ${leadStageLabel(lead.leadType, lead.stage)}`}
                              className={QUICK_TRIGGER}
                            >
                              <StageBadge
                                leadType={lead.leadType}
                                stage={lead.stage}
                                className={STAGE_CAP}
                              />
                              <ChevronDownIcon aria-hidden="true" className={QUICK_CHEVRON} />
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="start" onClick={stopRowClick}>
                              {allowedStageMoves(lead.leadType, lead.stage).map((to) => (
                                <DropdownMenuItem key={to} onSelect={() => quickStage(lead, to)}>
                                  {leadStageLabel(lead.leadType, to)}
                                  {stageGates(lead.leadType, to).length > 0 ? (
                                    <span className="ml-auto pl-3 text-xs text-muted-foreground">
                                      asks for details
                                    </span>
                                  ) : null}
                                </DropdownMenuItem>
                              ))}
                            </DropdownMenuContent>
                          </DropdownMenu>
                        ) : (
                          <StageBadge
                            leadType={lead.leadType}
                            stage={lead.stage}
                            className={STAGE_CAP}
                          />
                        )}
                      </td>
                    ) : null}
                    {showCol('assignee') ? (
                      <td className={cn(cell, WIDE, 'max-w-[180px]')}>
                        {canQuickEdit ? (
                          <LeadAssigneeMenu
                            lead={lead}
                            members={members}
                            disabled={quickBusy === lead.id}
                            onAssign={(assignedActorId) =>
                              void quickUpdate(lead, { assignedActorId })
                            }
                          />
                        ) : assignee ? (
                          <PersonChip name={assignee} actorId={lead.assignedActorId} size="xs" />
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </td>
                    ) : null}
                    {showCol('nextTask') ? (
                      <td className={cn(cell, WIDE, 'whitespace-nowrap')}>
                        {lead.nextTaskDueAt ? (
                          <span className={DUE_TONE_CLASS[dueTone(lead.nextTaskDueAt)]}>
                            {dueLabel(lead.nextTaskDueAt)}
                            {lead.openTaskCount > 1 ? ` · ${lead.openTaskCount} open` : ''}
                          </span>
                        ) : lead.openTaskCount > 0 ? (
                          <span className="text-muted-foreground">{lead.openTaskCount} open</span>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </td>
                    ) : null}
                    {countdownField && showCol('countdown') ? (
                      <td className={cn(cell, WIDE, 'whitespace-nowrap')}>
                        {lead.countdownDate ? (
                          <>
                            <span className="block">{dayLabel(lead.countdownDate)}</span>
                            <CountdownLabel day={lead.countdownDate} className="block" />
                          </>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </td>
                    ) : null}
                    {showingPlan ? (
                      <td className={cn(cell, WIDE, 'max-w-[220px] truncate')}>
                        {lead.planName ? (
                          <span title={lead.planName}>{lead.planName}</span>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </td>
                    ) : null}
                    {showingDocuments ? (
                      <td className={cn(cell, WIDE)}>
                        {lead.leadType === 'sim_order' ? (
                          <DocumentDots documents={lead.documents} />
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </td>
                    ) : null}
                    {propertyColumns.map((key) => {
                      const property = propertyColumnProperty(lead.leadType, key, catalog);
                      return (
                        <td key={key} className={cn(cell, WIDE, 'max-w-[200px] truncate')}>
                          <PropertyValueText
                            property={property ?? { kind: 'text' }}
                            value={lead.properties?.[key]}
                          />
                        </td>
                      );
                    })}
                    {showCol('source') ? (
                      <td className={cn(cell, WIDE, 'max-w-[180px] truncate')}>
                        <span className="text-muted-foreground" title={lead.source}>
                          {readableSource(lead.source)}
                        </span>
                      </td>
                    ) : null}
                    {showCol('activity') ? (
                      <td
                        className={cn(cell, WIDE, 'whitespace-nowrap text-muted-foreground')}
                        title={dateTimeLabel(lastChange)}
                      >
                        {recentOrDate(lastChange)}
                      </td>
                    ) : null}
                    <td className={cn('w-9 px-1.5 text-right', CELL_Y[density])}>
                      <RowActions
                        name={leadDisplayName(lead.contact)}
                        pageHref={`/w/${workspaceSlug}/leads/${lead.id}`}
                        email={lead.contact.email ?? undefined}
                        canAssignToMe={
                          canQuickEdit &&
                          self !== undefined &&
                          lead.assignedActorId !== self.actorId &&
                          quickBusy !== lead.id
                        }
                        onOpen={() => openLead(lead)}
                        onAssignToMe={() =>
                          self
                            ? void quickUpdate(lead, { assignedActorId: self.actorId })
                            : undefined
                        }
                        onCopyEmail={(email) => void copyEmail(email)}
                      />
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      <div
        data-slot="lead-list-footer"
        className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 border-t bg-muted/25 px-3 py-2 text-[13px] text-muted-foreground @[50rem]/lead-table:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]"
      >
        <label className="flex items-center gap-2 justify-self-start">
          <select
            value={pageSizeChoice}
            onChange={(event) => {
              const next = LEAD_PAGE_SIZES.find((size) => size === event.target.value);
              if (next) setPageSizeChoice(next);
              if (page.page > 1) onPage(1);
            }}
            className="h-8 rounded-md border bg-background px-2 text-[13px] text-foreground"
          >
            {LEAD_PAGE_SIZES.map((size) => (
              <option key={size} value={size}>
                {size}
              </option>
            ))}
          </select>
          <span>Leads per page</span>
        </label>
        <p className={cn('text-center tabular-nums', initialLoading && 'invisible')}>
          {tickedCount > 0
            ? `${countFormat.format(tickedCount)} of ${countFormat.format(page.total)} selected`
            : `${countFormat.format(page.total)} lead${page.total === 1 ? '' : 's'}`}
        </p>
        {pages > 1 || page.page > 1 ? (
          <nav
            aria-label="Lead pages"
            className="col-span-full flex flex-wrap items-center justify-center gap-1.5 @[50rem]/lead-table:col-span-1 @[50rem]/lead-table:justify-self-end"
          >
            <Button
              type="button"
              variant="outline"
              size="icon"
              className="size-8"
              aria-label="First page"
              title="First page"
              disabled={pagerBusy || page.page <= 1}
              onClick={() => onPage(1)}
            >
              <ChevronsLeftIcon aria-hidden="true" />
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={pagerBusy || page.page <= 1}
              onClick={() => onPage(Math.max(1, Math.min(page.page - 1, pages)))}
            >
              Previous
            </Button>
            <span className="px-1.5 whitespace-nowrap tabular-nums">
              Page {page.page} of {pages}
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={pagerBusy || page.page >= pages}
              onClick={() => onPage(page.page + 1)}
            >
              Next
            </Button>
            <Button
              type="button"
              variant="outline"
              size="icon"
              className="size-8"
              aria-label="Last page"
              title="Last page"
              disabled={pagerBusy || page.page >= pages}
              onClick={() => onPage(pages)}
            >
              <ChevronsRightIcon aria-hidden="true" />
            </Button>
          </nav>
        ) : null}
      </div>
    </div>
  );
}

function LeadAssigneeMenu({
  lead,
  members,
  disabled,
  onAssign,
}: {
  lead: LeadListItem;
  members: readonly AssignableMember[];
  disabled: boolean;
  onAssign(actorId: string | null): void;
}) {
  const currentId = lead.assignedActorId;
  const current = assigneeName(currentId, members);
  const options = members.map((member) => ({
    id: member.actorId,
    name: memberName(member),
    isSelf: member.isSelf,
  }));
  if (currentId && current && !options.some((option) => option.id === currentId)) {
    options.unshift({ id: currentId, name: current, isSelf: false });
  }

  function option(id: string | null, name: string, isSelf = false) {
    const selected = id === currentId;
    return (
      <DropdownMenuItem
        key={id ?? 'unassigned'}
        textValue={name}
        title={name}
        aria-label={isSelf ? `${name} (you)` : name}
        aria-current={selected || undefined}
        className={cn('min-h-9 gap-2.5 px-2 py-1.5', selected && 'bg-accent/55')}
        onSelect={() => {
          if (!selected) onAssign(id);
        }}
      >
        {id ? (
          <PersonChip name={name} actorId={id} className="min-w-0 flex-1" />
        ) : (
          <>
            <span className="grid size-6 shrink-0 place-items-center rounded-full bg-muted text-muted-foreground">
              <UserRoundIcon aria-hidden="true" className="size-3.5" />
            </span>
            <span className="flex-1">Unassigned</span>
          </>
        )}
        {isSelf ? (
          <span className="shrink-0 rounded-md bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
            You
          </span>
        ) : null}
        <span className="grid size-4 shrink-0 place-items-center text-primary" aria-hidden="true">
          {selected ? <CheckIcon className="size-4" /> : null}
        </span>
      </DropdownMenuItem>
    );
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={disabled}
        aria-label={`Change assignee of ${leadDisplayName(lead.contact)}, now ${current ?? 'unassigned'}`}
        className={QUICK_TRIGGER}
      >
        {current ? (
          <PersonChip name={current} actorId={currentId} size="xs" />
        ) : (
          <span className="text-muted-foreground">Unassigned</span>
        )}
        <ChevronDownIcon aria-hidden="true" className={QUICK_CHEVRON} />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        onClick={stopRowClick}
        className="w-64 max-w-[calc(100vw-1rem)] rounded-xl p-1.5 shadow-lg"
      >
        <DropdownMenuLabel className="px-2.5 py-1.5 text-xs font-medium text-muted-foreground">
          Assign to
        </DropdownMenuLabel>
        {option(null, 'Unassigned')}
        {options.length ? <DropdownMenuSeparator className="mx-1" /> : null}
        {options.map(({ id, name, isSelf }) => option(id, name, isSelf))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Passport (blue) and visa (green) dots: lit when a current file is on the lead. */
function DocumentDots({ documents }: { documents?: { passport: boolean; visa: boolean } }) {
  const passport = documents?.passport === true;
  const visa = documents?.visa === true;
  const words = `Passport ${passport ? 'uploaded' : 'missing'}, visa ${visa ? 'uploaded' : 'missing'}`;
  return (
    <span className="flex items-center gap-1.5" title={words}>
      <span
        aria-hidden="true"
        className={cn('size-2.5 rounded-full', passport ? 'bg-blue-500' : 'bg-muted-foreground/25')}
      />
      <span
        aria-hidden="true"
        className={cn('size-2.5 rounded-full', visa ? 'bg-emerald-500' : 'bg-muted-foreground/25')}
      />
      <span className="sr-only">{words}</span>
    </span>
  );
}

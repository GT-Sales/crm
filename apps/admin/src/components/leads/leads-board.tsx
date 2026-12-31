'use client';

import Link from 'next/link';
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
} from 'react';
import {
  allowedStageMoves,
  leadStageLabel,
  leadTypeEntry,
  stageGates,
  type AssignableMember,
  type LeadBoardColumn,
  type LeadBoardResponse,
  type LeadListItem,
  type UpdateWorkspaceLeadResponse,
} from '@gt-sales/contracts';
import {
  Button,
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@gt-sales/ui';
import {
  ArrowLeftIcon,
  ArrowLeftToLineIcon,
  ArrowRightIcon,
  ArrowRightLeftIcon,
  ArrowRightToLineIcon,
  EllipsisIcon,
  EyeIcon,
  EyeOffIcon,
  TagIcon,
} from 'lucide-react';

import { getLeadBoard, updateStaffLead } from '../../lib/api';
import { dueLabel, dueTone, relativeTime } from '../../lib/dates';
import { assigneeName } from '../../lib/people';
import { describeError } from '../../lib/error-text';
import { keptKey, keptLeadBoards } from '../../lib/kept-screens';
import { errorReason, useResource } from '../../lib/use-resource';
import type { InboxQuery } from './inbox-query';
import {
  CountdownDay,
  leadDisplayName,
  leadNameWeight,
  NewBadge,
  PersonChip,
  stageDotClass,
} from './lead-display';
import { TagSummary } from './lead-tags';
import { useRowPress } from './use-row-press';
import { DUE_TONE_CLASS } from './leads-table';
import { emailSkippedText, stageMoveRefusal } from './stage-move-dialog';
import { useStoredList } from './view-preferences';
import { LoadingSkeleton } from '../crm/loading-skeleton';
import { Count } from './inbox-controls';

const PER_STAGE = 50;
const DRAG_TYPE = 'application/x-gt-lead';
const COLUMN_DRAG_TYPE = 'application/x-gt-board-column';

/**
 * What a move did about customer mail, one line each: that its rule queued
 * an email, and each one its rules skipped and why (as the lead page says it).
 */
function customerMailNotes(result: UpdateWorkspaceLeadResponse): string[] {
  const queued = result.activities.some(
    (entry) =>
      entry.kind === 'system' &&
      entry.event === 'customer_emailed' &&
      entry.automation !== undefined,
  );
  return [
    ...(queued ? ['Customer email queued.'] : []),
    ...(result.emailSkipped ?? []).map(emailSkippedText),
  ];
}

/** Animates board columns and lead cards smoothly between positions using FLIP. */
function animateElementMove(element: HTMLElement, dx: number, dy: number) {
  if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
  if (typeof element.animate === 'function') {
    element.animate(
      [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'translate(0, 0)' }],
      { duration: 420, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
    );
    return;
  }
  element.style.transition = 'none';
  element.style.transform = `translate(${dx}px, ${dy}px)`;
  element.getBoundingClientRect();
  element.style.transition = 'transform 420ms cubic-bezier(0.22, 1, 0.36, 1)';
  element.style.transform = '';
}

/** Applies a saved column order; stages missing from it keep their place at the end. */
function orderColumns(columns: LeadBoardColumn[], order: readonly string[]) {
  if (order.length === 0) return columns;
  const rank = (stage: string) => {
    const index = order.indexOf(stage);
    return index === -1 ? order.length : index;
  };
  return [...columns].sort((a, b) => rank(a.stage) - rank(b.stage));
}

/** Moves `stage` to index `to` (clamped) in the list of stage keys. */
function reorderStages(stages: readonly string[], stage: string, to: number) {
  const rest = stages.filter((entry) => entry !== stage);
  rest.splice(Math.max(0, Math.min(rest.length, to)), 0, stage);
  return rest;
}

interface Move {
  leadId: string;
  from: string;
  to: string;
}

interface ActiveDragLead {
  id: string;
  fromStage: string;
  height: number;
  width: number;
  offsetX: number;
  offsetY: number;
  x: number;
  y: number;
  lead: LeadListItem;
}

/** Creates a 1x1 transparent image so the browser's translucent drag ghost is hidden. */
function setTransparentDragImage(dataTransfer: DataTransfer) {
  if (typeof dataTransfer.setDragImage !== 'function' || typeof document === 'undefined') return;
  const pixel = document.createElement('canvas');
  pixel.width = 1;
  pixel.height = 1;
  dataTransfer.setDragImage(pixel, 0, 0);
}

/** Moves one card between columns in place; totals follow the card. */
function moveCard(columns: LeadBoardColumn[], move: Move, replacement?: LeadListItem) {
  const card = columns
    .find((column) => column.stage === move.from)
    ?.leads.find((lead) => lead.id === move.leadId);
  if (!card) return columns;
  const moved = replacement ?? { ...card, stage: move.to };
  return columns.map((column) => {
    if (column.stage === move.from && column.stage !== move.to) {
      return {
        ...column,
        total: Math.max(0, column.total - 1),
        leads: column.leads.filter((lead) => lead.id !== move.leadId),
      };
    }
    if (column.stage === move.to && column.stage !== move.from) {
      return { ...column, total: column.total + 1, leads: [moved, ...column.leads] };
    }
    if (column.stage === move.to) {
      return {
        ...column,
        leads: column.leads.map((lead) => (lead.id === move.leadId ? moved : lead)),
      };
    }
    return column;
  });
}

/**
 * The inbox as a board for one lead type: a column per stage, newest first.
 * Staff who manage leads drag a card to another column, or use its "Move to"
 * menu (the keyboard and touch path), which offers the moves the type allows
 * from the card's stage; the move shows at once and is undone if the backend
 * refuses it. A stage that asks for details first (dispatch, activation,
 * approved documents) is moved to from the lead page, never from here. Column order, collapsed and hidden columns and
 * the card fields shown are personal view preferences kept in this browser.
 */
export function LeadsBoard({
  workspaceSlug,
  workspaceId,
  accessToken,
  members,
  query,
  waiting,
  reloadToken,
  openedLead,
  panel,
  onReady,
  onLoaded,
  stageTable,
}: {
  workspaceSlug: string;
  workspaceId: string;
  accessToken: string;
  members: readonly AssignableMember[];
  query: InboxQuery & { type: string };
  /** Hold the load while the site's catalogue is still needed to read the filters. */
  waiting?: boolean;
  /** Refresh the current columns in place after a save elsewhere in the inbox. */
  reloadToken?: number;
  /** A lead just opened for the first time: its "New" badge goes, nothing is read again. */
  openedLead?: string | undefined;
  /** A freshly loaded board can restore focus to the card that opened a panel. */
  onReady?(): void;
  /** Told which leads the board shows, column by column, whenever that changes. */
  onLoaded?(leadIds: readonly string[], board: LeadBoardResponse): void;
  stageTable?: {
    href(stage: string): string;
    onOpen(stage: string): void;
  };
  panel?: {
    openId?: string;
    href(leadId: string): string;
    onOpen(leadId: string): void;
    /** The pointer rests on a lead: likely the next one opened. */
    onHover?(leadId: string): void;
  };
}) {
  const press = useRowPress(panel?.onHover);
  const load = useMemo(
    () =>
      waiting
        ? undefined
        : () =>
            getLeadBoard(accessToken, workspaceId, {
              type: query.type,
              ...(query.importBatchId ? { importBatchId: query.importBatchId } : {}),
              assignee: query.assignee,
              q: query.q,
              ...(query.where && query.where.length > 0 ? { where: query.where } : {}),
              perStage: PER_STAGE,
            }),
    [
      waiting,
      accessToken,
      workspaceId,
      query.type,
      query.assignee,
      query.importBatchId,
      query.q,
      query.where,
    ],
  );
  // A board seen before is back at once, and read again behind it.
  const board = useResource(load, undefined, {
    store: keptLeadBoards,
    key: keptKey(
      workspaceId,
      query.type,
      query.assignee,
      query.importBatchId,
      query.q,
      query.where,
    ),
  });
  const { mutate: mutateBoard } = board;
  // Only a lead opened while this is on screen: a fresh list already knows.
  const seenOpened = useRef(openedLead);
  useEffect(() => {
    if (openedLead === undefined || seenOpened.current === openedLead) return;
    seenOpened.current = openedLead;
    mutateBoard((current) => ({
      ...current,
      columns: current.columns.map((column) => ({
        ...column,
        leads: column.leads.map((lead) =>
          lead.id === openedLead ? { ...lead, isNew: false } : lead,
        ),
      })),
    }));
  }, [openedLead, mutateBoard]);
  const seenToken = useRef(reloadToken);
  const { reload } = board;
  useEffect(() => {
    if (seenToken.current === reloadToken) return;
    seenToken.current = reloadToken;
    void reload();
  }, [reloadToken, reload]);
  useEffect(() => {
    if (board.data) onReady?.();
  }, [board.data, onReady]);
  const reportLoaded = useRef(onLoaded);
  useEffect(() => {
    reportLoaded.current = onLoaded;
  }, [onLoaded]);
  const [dropTarget, setDropTarget] = useState<string>();
  const [columnDropTarget, setColumnDropTarget] = useState<string>();
  const [activeDragLead, setActiveDragLead] = useState<ActiveDragLead>();
  const [order, setOrder] = useStoredList(`gt-board-order:${workspaceId}:${query.type}`);
  const [collapsed, setCollapsed] = useStoredList(
    `gt-board-collapsed:${workspaceId}:${query.type}`,
  );
  const [hidden, setHidden] = useStoredList(`gt-board-hidden:${workspaceId}:${query.type}`);
  const [hiddenFields] = useStoredList(`gt-board-fields:${workspaceId}:${query.type}`);
  const [message, setMessage] = useState<string>();
  // What the last move did about customer mail.
  const [mailNotes, setMailNotes] = useState<readonly string[]>([]);
  const boardRef = useRef<HTMLDivElement>(null);
  // A collapsed or hidden column shows no cards, so its leads are not in the order.
  const shownIds = orderColumns(board.data?.columns ?? [], order)
    .filter((column) => !hidden.includes(column.stage) && !collapsed.includes(column.stage))
    .flatMap((column) => column.leads.map((lead) => lead.id))
    .join(',');
  const loadedBoard = board.data;
  useEffect(() => {
    if (loadedBoard)
      reportLoaded.current?.(shownIds === '' ? [] : shownIds.split(','), loadedBoard);
  }, [loadedBoard, shownIds]);
  const boardId = useId();
  const [scrollPosition, setScrollPosition] = useState({
    left: 0,
    width: 0,
    value: 0,
    max: 0,
    visible: false,
  });
  const previousRectsRef = useRef<Map<string, DOMRect>>(new Map());

  useEffect(() => {
    const element = boardRef.current;
    if (!element) return;
    function measure() {
      const element = boardRef.current;
      if (!element) return;
      const rect = element.getBoundingClientRect();
      const left = Math.max(16, rect.left + 24);
      const right = Math.min(window.innerWidth - 16, rect.right - 24);
      const next = {
        left,
        width: Math.max(0, right - left),
        value: element.scrollLeft,
        max: Math.max(0, element.scrollWidth - element.clientWidth),
        visible: rect.bottom > 0 && rect.top < window.innerHeight - 80,
      };
      setScrollPosition((current) =>
        current.left === next.left &&
        current.width === next.width &&
        current.value === next.value &&
        current.max === next.max &&
        current.visible === next.visible
          ? current
          : next,
      );
    }
    measure();
    const observer =
      typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure);
    observer?.observe(element);
    for (const child of element.children) observer?.observe(child);
    element.addEventListener('scroll', measure, { passive: true });
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, { passive: true });
    return () => {
      observer?.disconnect();
      element.removeEventListener('scroll', measure);
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure);
    };
  }, [board.data, order, collapsed, hidden]);

  function scrollBoard(direction: number) {
    const element = boardRef.current;
    if (!element) return;
    element.scrollBy({
      left: direction * Math.max(332, element.clientWidth * 0.8),
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
    });
  }

  function snapshotBoardPositions() {
    const container = boardRef.current;
    if (!container) return;
    const rects = new Map<string, DOMRect>();
    container.querySelectorAll<HTMLElement>('[data-flip-id]').forEach((element) => {
      const id = element.dataset['flipId'];
      if (id) rects.set(id, element.getBoundingClientRect());
    });
    previousRectsRef.current = rects;
  }

  useLayoutEffect(() => {
    const previous = previousRectsRef.current;
    if (previous.size === 0) return;
    previousRectsRef.current = new Map();
    const container = boardRef.current;
    if (!container) return;
    container.querySelectorAll<HTMLElement>('[data-flip-id]').forEach((element) => {
      const id = element.dataset['flipId'];
      const before = id ? previous.get(id) : undefined;
      if (!before) return;
      const after = element.getBoundingClientRect();
      animateElementMove(element, before.left - after.left, before.top - after.top);
    });
  }, [order, collapsed, hidden, board.data]);

  function moveColumn(stage: string, to: number) {
    snapshotBoardPositions();
    const visible = orderColumns(board.data?.columns ?? [], order)
      .filter((column) => !hidden.includes(column.stage))
      .map((column) => column.stage);
    const nextVisible = reorderStages(visible, stage, to);
    const hiddenStages = orderColumns(board.data?.columns ?? [], order)
      .filter((column) => hidden.includes(column.stage))
      .map((column) => column.stage);
    setOrder([...nextVisible, ...hiddenStages]);
  }

  function toggleCollapsed(stage: string) {
    snapshotBoardPositions();
    setCollapsed(
      collapsed.includes(stage)
        ? collapsed.filter((entry) => entry !== stage)
        : [...collapsed, stage],
    );
  }

  function toggleHidden(stage: string) {
    snapshotBoardPositions();
    setHidden(
      hidden.includes(stage) ? hidden.filter((entry) => entry !== stage) : [...hidden, stage],
    );
  }
  const canMove = board.data?.access.manage ?? false;
  const stages = leadTypeEntry(query.type)?.stages ?? [];

  async function move(next: Move) {
    if (next.from === next.to) return;
    setMailNotes([]);
    if (stageGates(query.type, next.to).length > 0) {
      setMessage(
        `Open the lead to move it to ${leadStageLabel(query.type, next.to)}: it needs details.`,
      );
      return;
    }
    setMessage(undefined);
    snapshotBoardPositions();
    board.mutate((current) => ({ ...current, columns: moveCard(current.columns, next) }));
    try {
      const result = await updateStaffLead(accessToken, workspaceId, next.leadId, {
        stage: next.to,
      });
      const { form: _form, ...card } = result.lead;
      board.mutate((current) => ({
        ...current,
        columns: moveCard(current.columns, { ...next, from: next.to }, card),
      }));
      setMailNotes(customerMailNotes(result));
    } catch (error) {
      snapshotBoardPositions();
      board.mutate((current) => ({
        ...current,
        columns: moveCard(current.columns, { leadId: next.leadId, from: next.to, to: next.from }),
      }));
      const code = errorReason(error);
      setMessage(
        stageMoveRefusal(code, query.type, next.from) ?? describeError(error, 'move the lead'),
      );
    }
  }

  function onDrop(event: DragEvent<HTMLElement>, stage: string, index: number) {
    event.preventDefault();
    setDropTarget(undefined);
    setColumnDropTarget(undefined);
    setActiveDragLead(undefined);
    const dragged = event.dataTransfer.getData(COLUMN_DRAG_TYPE);
    if (dragged) {
      if (dragged !== stage) moveColumn(dragged, index);
      return;
    }
    const raw = event.dataTransfer.getData(DRAG_TYPE);
    const [leadId, from] = raw.split(' ');
    if (leadId && from) void move({ leadId, from, to: stage });
  }

  if (board.error) {
    return (
      <p role="alert" className="py-10 text-center text-sm text-muted-foreground">
        {describeError(board.failure, 'load the board')}{' '}
        <button type="button" className="underline" onClick={() => void board.reload()}>
          Try again
        </button>
      </p>
    );
  }
  if (!board.data) {
    return <LoadingSkeleton label="Loading the board…" variant="board" />;
  }

  const orderedColumns = orderColumns(board.data.columns, order);
  const visibleColumns = orderedColumns.filter((column) => !hidden.includes(column.stage));
  const hiddenColumns = orderedColumns.filter((column) => hidden.includes(column.stage));

  return (
    <div className="flex flex-col gap-3 pb-20">
      {message ? (
        <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">
          {message}
        </p>
      ) : null}
      {mailNotes.length > 0 ? (
        <div role="status">
          <ul
            aria-label="Customer emails"
            className="flex flex-col gap-1 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm"
          >
            {mailNotes.map((note, index) => (
              <li key={index}>{note}</li>
            ))}
          </ul>
        </div>
      ) : null}
      <div
        ref={boardRef}
        id={boardId}
        // Columns reach down to the scroll bar pinned at the bottom of the window, so a
        // whole column is a drop target however few cards it holds.
        className="relative flex min-h-[max(22rem,calc(100dvh-19rem-var(--crm-preview-height,0px)))] snap-x gap-3 overflow-x-auto pb-3 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        tabIndex={0}
        aria-label={`${query.type} board`}
        role="region"
      >
        {visibleColumns.map((column, index, shown) => {
          const label = leadStageLabel(query.type, column.stage);
          const isCollapsed = collapsed.includes(column.stage);
          return (
            <section
              key={column.stage}
              data-flip-id={`col:${column.stage}`}
              aria-label={`${leadStageLabel(query.type, column.stage)}, ${column.total} leads`}
              className={cn(
                'flex shrink-0 snap-start flex-col gap-2 rounded-xl border bg-muted/35 p-2.5 transition-[width,background-color,border-color] duration-300 ease-out dark:bg-sidebar',
                isCollapsed ? 'w-11 items-center self-start' : 'w-[min(18rem,83vw)]',
                'group/col',
                dropTarget === column.stage && 'border-primary/40 bg-muted/30 dark:bg-muted/30',
                columnDropTarget === column.stage && 'border-primary/60 border-dashed',
              )}
              onDragOver={(event) => {
                const types = event.dataTransfer.types;
                if (types.includes(COLUMN_DRAG_TYPE)) {
                  event.preventDefault();
                  event.dataTransfer.dropEffect = 'move';
                  setColumnDropTarget(column.stage);
                  return;
                }
                if (!canMove || !types.includes(DRAG_TYPE)) return;
                event.preventDefault();
                event.dataTransfer.dropEffect = 'move';
                if (dropTarget !== column.stage) {
                  snapshotBoardPositions();
                  setDropTarget(column.stage);
                }
                if (event.clientX > 0 || event.clientY > 0) {
                  setActiveDragLead((current) =>
                    current ? { ...current, x: event.clientX, y: event.clientY } : current,
                  );
                }
              }}
              onDragLeave={(event) => {
                const next = event.relatedTarget instanceof Node ? event.relatedTarget : null;
                if (!event.currentTarget.contains(next)) {
                  setDropTarget(undefined);
                  setColumnDropTarget(undefined);
                }
              }}
              onDrop={(event) => onDrop(event, column.stage, index)}
            >
              {isCollapsed ? (
                <button
                  type="button"
                  onClick={() => toggleCollapsed(column.stage)}
                  aria-expanded={false}
                  aria-label={`Expand ${label} column`}
                  className="flex flex-col items-center gap-2 rounded-md px-1 py-1 text-sm font-medium hover:bg-muted/40"
                >
                  <span
                    aria-hidden="true"
                    className={cn('size-2 rounded-full', stageDotClass(column.stage))}
                  />
                  <span className="rotate-180 [writing-mode:vertical-rl]">{label}</span>
                  <span className="text-xs text-muted-foreground">{column.total}</span>
                </button>
              ) : (
                <>
                  <header
                    draggable
                    onDragStart={(event) => {
                      event.dataTransfer.setData(COLUMN_DRAG_TYPE, column.stage);
                      event.dataTransfer.effectAllowed = 'move';
                    }}
                    onDragEnd={() => setColumnDropTarget(undefined)}
                    className="flex cursor-grab items-center gap-2 px-1 pb-2 text-[13px] font-medium active:cursor-grabbing"
                  >
                    <span
                      aria-hidden="true"
                      className={cn('size-2 shrink-0 rounded-full', stageDotClass(column.stage))}
                    />
                    <h2 className="min-w-0" title={label}>
                      <span className="block truncate">{label}</span>
                    </h2>
                    <Count value={column.total} />
                    <div className="ml-auto flex shrink-0 items-center gap-0.5">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="size-6 text-muted-foreground"
                        onClick={() => toggleCollapsed(column.stage)}
                        aria-expanded
                        aria-label={`Collapse ${label} column`}
                      >
                        <ArrowLeftToLineIcon className="size-3.5" />
                      </Button>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="size-6 text-muted-foreground"
                            aria-label={`${leadStageLabel(query.type, column.stage)} column options`}
                          >
                            <EllipsisIcon className="size-3.5" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuLabel>Move column</DropdownMenuLabel>
                          <DropdownMenuItem
                            disabled={index === 0}
                            onSelect={() => moveColumn(column.stage, index - 1)}
                          >
                            <ArrowLeftIcon className="size-3.5" />
                            Move left
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            disabled={index === shown.length - 1}
                            onSelect={() => moveColumn(column.stage, index + 1)}
                          >
                            <ArrowRightIcon className="size-3.5" />
                            Move right
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            disabled={index === shown.length - 1}
                            onSelect={() => moveColumn(column.stage, shown.length - 1)}
                          >
                            <ArrowRightToLineIcon className="size-3.5" />
                            Move to the end
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            disabled={shown.length <= 1}
                            onSelect={() => toggleHidden(column.stage)}
                          >
                            <EyeOffIcon className="size-3.5" />
                            Hide column
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  </header>
                  <ol className="flex flex-col gap-2">
                    {activeDragLead &&
                    dropTarget === column.stage &&
                    activeDragLead.fromStage !== column.stage ? (
                      <li
                        aria-hidden="true"
                        style={{ minHeight: `${activeDragLead.height}px` }}
                        className="rounded-md border border-dashed border-border/60 bg-muted/40 transition-all duration-300"
                      />
                    ) : null}
                    {column.leads.map((lead) => {
                      const assignee = assigneeName(lead.assignedActorId, members);
                      const isDraggingThis = activeDragLead?.id === lead.id;
                      return (
                        <li
                          key={lead.id}
                          data-flip-id={`lead:${lead.id}`}
                          {...press.rowProps(lead.id)}
                          aria-current={panel?.openId === lead.id ? 'true' : undefined}
                          onClick={(event) => {
                            if (!panel || activeDragLead || event.defaultPrevented) return;
                            if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
                              return;
                            if (
                              event.target instanceof Element &&
                              event.target.closest('a, button, [role="menuitem"]')
                            )
                              return;
                            if (press.selectedText(event)) return;
                            panel.onOpen(lead.id);
                          }}
                          draggable={canMove}
                          onDragStart={(event) => {
                            event.dataTransfer.setData(DRAG_TYPE, `${lead.id} ${lead.stage}`);
                            event.dataTransfer.effectAllowed = 'move';
                            setTransparentDragImage(event.dataTransfer);
                            const rect = event.currentTarget.getBoundingClientRect();
                            setActiveDragLead({
                              id: lead.id,
                              fromStage: lead.stage,
                              height: rect.height || 84,
                              width: rect.width || 270,
                              offsetX:
                                event.clientX > 0
                                  ? event.clientX - rect.left
                                  : (rect.width || 270) / 2,
                              offsetY:
                                event.clientY > 0
                                  ? event.clientY - rect.top
                                  : (rect.height || 84) / 2,
                              x: event.clientX || rect.left,
                              y: event.clientY || rect.top,
                              lead,
                            });
                          }}
                          onDrag={(event) => {
                            if (event.clientX <= 0 && event.clientY <= 0) return;
                            setActiveDragLead((current) =>
                              current && current.id === lead.id
                                ? { ...current, x: event.clientX, y: event.clientY }
                                : current,
                            );
                          }}
                          onDragEnd={(event) => {
                            setActiveDragLead(undefined);
                            setDropTarget(undefined);
                            // The browser takes a click whose pointer slips for a drag.
                            if (panel && press.slipped(event)) panel.onOpen(lead.id);
                          }}
                          style={
                            isDraggingThis ? { minHeight: `${activeDragLead.height}px` } : undefined
                          }
                          className={cn(
                            'group rounded-lg border bg-card px-3 py-2.5 text-[13px] shadow-xs transition-colors focus-within:border-ring hover:border-primary/40 aria-[current=true]:border-primary/50 aria-[current=true]:bg-primary/5 dark:aria-[current=true]:bg-primary/15',
                            panel && 'cursor-pointer',
                            canMove && 'cursor-grab active:cursor-grabbing',
                            isDraggingThis &&
                              'border-dashed border-border/60 bg-muted/40 shadow-none *:invisible',
                          )}
                        >
                          <div className="flex items-start gap-2">
                            {/* The card is what drags, not its link: a link grabbed by the name
                                would be the drag source, and onDragStart hiding the card's
                                contents would make Chromium cancel that drag at once. */}
                            <Link
                              href={panel?.href(lead.id) ?? `/w/${workspaceSlug}/leads/${lead.id}`}
                              data-lead-id={lead.id}
                              data-opens-in-place={panel ? true : undefined}
                              prefetch={panel ? false : undefined}
                              draggable={false}
                              onClick={(event) => {
                                if (!panel || event.button !== 0) return;
                                if (
                                  event.metaKey ||
                                  event.ctrlKey ||
                                  event.shiftKey ||
                                  event.altKey
                                )
                                  return;
                                event.preventDefault();
                                panel.onOpen(lead.id);
                              }}
                              className={cn(
                                'min-w-0 flex-1 truncate hover:underline',
                                leadNameWeight(lead.isNew),
                              )}
                            >
                              {leadDisplayName(lead.contact)}
                            </Link>
                            {lead.isNew ? <NewBadge /> : null}
                            {canMove ? (
                              <DropdownMenu>
                                <DropdownMenuTrigger asChild>
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon"
                                    className="-mt-1 -mr-1 size-7 shrink-0 text-muted-foreground"
                                    aria-label={`Move ${leadDisplayName(lead.contact)} to another stage`}
                                  >
                                    <ArrowRightLeftIcon className="size-3.5" />
                                  </Button>
                                </DropdownMenuTrigger>
                                <DropdownMenuContent align="end">
                                  {stages
                                    .filter((entry) =>
                                      allowedStageMoves(lead.leadType, lead.stage).includes(
                                        entry.key,
                                      ),
                                    )
                                    .map((entry) => (
                                      <DropdownMenuItem
                                        key={entry.key}
                                        onSelect={() =>
                                          void move({
                                            leadId: lead.id,
                                            from: lead.stage,
                                            to: entry.key,
                                          })
                                        }
                                      >
                                        <span
                                          aria-hidden="true"
                                          className={cn(
                                            'size-2 rounded-full',
                                            stageDotClass(entry.key),
                                          )}
                                        />
                                        {entry.label}
                                      </DropdownMenuItem>
                                    ))}
                                </DropdownMenuContent>
                              </DropdownMenu>
                            ) : null}
                          </div>
                          <TagSummary tags={lead.tags} className="mt-1" />
                          {!hiddenFields.includes('contact') &&
                          (lead.contact.phone ?? lead.contact.email) ? (
                            <p className="mt-0.5 truncate text-xs text-muted-foreground">
                              {lead.contact.phone ?? lead.contact.email}
                            </p>
                          ) : null}
                          {!hiddenFields.includes('plan') && lead.planName ? (
                            <p
                              data-slot="board-card-plan"
                              title={lead.planName}
                              className="mt-1.5 flex min-w-0 items-center gap-1.5 text-xs"
                            >
                              <TagIcon
                                aria-hidden="true"
                                className="size-3 shrink-0 text-muted-foreground"
                              />
                              <span className="truncate">{lead.planName}</span>
                            </p>
                          ) : null}
                          {!hiddenFields.includes('countdown') ? (
                            <CountdownDay
                              leadType={lead.leadType}
                              day={lead.countdownDate}
                              className="mt-0.5"
                            />
                          ) : null}
                          {!hiddenFields.includes('assignee') ||
                          !hiddenFields.includes('timestamp') ? (
                            <div className="mt-2 flex items-center gap-2 border-t pt-2 text-xs text-muted-foreground">
                              {!hiddenFields.includes('assignee') ? (
                                assignee ? (
                                  <PersonChip
                                    name={assignee}
                                    actorId={lead.assignedActorId}
                                    size="xs"
                                    className="max-w-[9rem]"
                                  />
                                ) : (
                                  <span>Unassigned</span>
                                )
                              ) : null}
                              {!hiddenFields.includes('timestamp') ? (
                                <span className="ml-auto whitespace-nowrap">
                                  {lead.nextTaskDueAt ? (
                                    <span className={DUE_TONE_CLASS[dueTone(lead.nextTaskDueAt)]}>
                                      {dueLabel(lead.nextTaskDueAt)}
                                    </span>
                                  ) : (
                                    relativeTime(lead.createdAt)
                                  )}
                                </span>
                              ) : null}
                            </div>
                          ) : null}
                        </li>
                      );
                    })}
                  </ol>
                  {column.total > column.leads.length ? (
                    <Link
                      href={
                        stageTable?.href(column.stage) ??
                        `/w/${workspaceSlug}/leads?type=${query.type}&stage=${column.stage}`
                      }
                      onClick={(event) => {
                        if (
                          !stageTable ||
                          event.button !== 0 ||
                          event.metaKey ||
                          event.ctrlKey ||
                          event.shiftKey ||
                          event.altKey
                        )
                          return;
                        event.preventDefault();
                        stageTable.onOpen(column.stage);
                      }}
                      className="rounded-md px-2 py-1.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
                    >
                      {column.total - column.leads.length} more in the table
                    </Link>
                  ) : column.leads.length === 0 ? (
                    <p className="rounded-lg border border-dashed px-2 py-5 text-center text-xs text-muted-foreground">
                      No leads
                    </p>
                  ) : null}
                </>
              )}
            </section>
          );
        })}
        {hiddenColumns.length > 0 ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-9 shrink-0 self-start border-dashed text-xs text-muted-foreground"
              >
                <EyeIcon className="size-3.5" />
                Hidden columns ({hiddenColumns.length})
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuLabel>Hidden columns</DropdownMenuLabel>
              {hiddenColumns.map((column) => (
                <DropdownMenuItem key={column.stage} onSelect={() => toggleHidden(column.stage)}>
                  <span
                    aria-hidden="true"
                    className={cn('size-2 rounded-full', stageDotClass(column.stage))}
                  />
                  {leadStageLabel(query.type, column.stage)} ({column.total})
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>
      {scrollPosition.visible && scrollPosition.max > 1 && scrollPosition.width > 0 ? (
        <div
          role="group"
          aria-label="Board horizontal navigation"
          className="fixed bottom-[max(1rem,env(safe-area-inset-bottom))] z-20 flex items-center gap-2 rounded-lg border bg-card/95 p-1 shadow-sm backdrop-blur-sm"
          style={{ left: scrollPosition.left, width: scrollPosition.width }}
        >
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Scroll board left"
            aria-controls={boardId}
            disabled={scrollPosition.value <= 1}
            onClick={() => scrollBoard(-1)}
          >
            <ArrowLeftIcon aria-hidden="true" className="size-4" />
          </Button>
          <input
            type="range"
            aria-label="Scroll board horizontally"
            aria-controls={boardId}
            min={0}
            max={scrollPosition.max}
            value={scrollPosition.value}
            step="any"
            onChange={(event) =>
              boardRef.current?.scrollTo({ left: Number(event.target.value), behavior: 'auto' })
            }
            className="h-6 min-w-0 flex-1 cursor-pointer accent-primary focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Scroll board right"
            aria-controls={boardId}
            disabled={scrollPosition.value >= scrollPosition.max - 1}
            onClick={() => scrollBoard(1)}
          >
            <ArrowRightIcon aria-hidden="true" className="size-4" />
          </Button>
        </div>
      ) : null}
      {activeDragLead ? (
        <div
          aria-hidden="true"
          style={{
            left: `${activeDragLead.x - activeDragLead.offsetX}px`,
            top: `${activeDragLead.y - activeDragLead.offsetY}px`,
            width: `${activeDragLead.width}px`,
          }}
          className="pointer-events-none fixed z-50 rounded-md border border-primary/80 bg-card p-3 text-sm shadow-2xl ring-2 ring-primary/30"
        >
          <div className="flex items-start gap-2">
            <span
              className={cn('min-w-0 flex-1 truncate', leadNameWeight(activeDragLead.lead.isNew))}
            >
              {leadDisplayName(activeDragLead.lead.contact)}
            </span>
            {activeDragLead.lead.isNew ? <NewBadge /> : null}
          </div>
          {(activeDragLead.lead.contact.phone ?? activeDragLead.lead.contact.email) ? (
            <p className="mt-0.5 truncate text-xs text-muted-foreground">
              {activeDragLead.lead.contact.phone ?? activeDragLead.lead.contact.email}
            </p>
          ) : null}
          <CountdownDay
            leadType={activeDragLead.lead.leadType}
            day={activeDragLead.lead.countdownDate}
            className="mt-0.5"
          />
          <div className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
            {assigneeName(activeDragLead.lead.assignedActorId, members) ? (
              <PersonChip
                actorId={activeDragLead.lead.assignedActorId}
                name={assigneeName(activeDragLead.lead.assignedActorId, members) ?? ''}
                size="xs"
                className="max-w-[9rem]"
              />
            ) : (
              <span>Unassigned</span>
            )}
            <span className="ml-auto whitespace-nowrap">
              {activeDragLead.lead.nextTaskDueAt ? (
                <span className={DUE_TONE_CLASS[dueTone(activeDragLead.lead.nextTaskDueAt)]}>
                  {dueLabel(activeDragLead.lead.nextTaskDueAt)}
                </span>
              ) : (
                relativeTime(activeDragLead.lead.createdAt)
              )}
            </span>
          </div>
        </div>
      ) : null}
    </div>
  );
}

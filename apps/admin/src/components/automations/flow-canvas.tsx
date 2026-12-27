'use client';

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type JSX,
  type PointerEvent,
} from 'react';
import {
  AUTOMATION_MAX_STEPS,
  flowStepKindSchema,
  type FlowDefinition,
  type FlowDraft,
  type FlowStatsResponse,
  type FlowStepKind,
} from '@gt-sales/contracts';
import { Button, cn } from '@gt-sales/ui';
import { MinusIcon, PlusIcon, ScanIcon, XIcon, ZapIcon, type LucideIcon } from 'lucide-react';

import { CampaignRulesForm } from './campaign-rules-form';
import { findStepById, insertStepAt, updateStepById, withTrigger } from './draft-mutations';
import {
  NODE_HEIGHT,
  NODE_WIDTH,
  layoutFlow,
  linePath,
  slotAfter,
  type FlowNode,
  type FlowSlot,
} from './flow-layout';
import { STEP_CHOICES, StepFooter, StepPicker, branchOf, type FlowStepsEditor } from './flow-steps';
import {
  campaignRulesText,
  describeCondition,
  describeStep,
  describeTrigger,
  stepKindLabel,
  type FlowNames,
} from './flow-words';
import { triggerLeadTypes } from './lead-type-choices';
import { StepForm, TriggerForm } from './step-forms';
import { STEP_ICONS } from './step-icons';
import {
  canSplitAt,
  cardProblems,
  countSteps,
  issuesForStep,
  issuesForTrigger,
  stepGap,
  triggerGap,
  type CardIssue,
} from './step-status';

type Tone = 'start' | 'email' | 'timing' | 'lead' | 'team';

const TONES: Readonly<Record<FlowStepKind, Tone>> = {
  write_email: 'email',
  send_email: 'email',
  notify_staff: 'team',
  create_task: 'team',
  assign_lead: 'lead',
  update_lead: 'lead',
  move_campaign: 'lead',
  send_data: 'team',
  wait: 'timing',
  wait_until: 'timing',
  wait_for: 'timing',
  if_else: 'timing',
};
const TONE_LABELS: Readonly<Record<Tone, string>> = {
  start: 'Start',
  email: 'Email',
  timing: 'Timing',
  lead: 'Lead',
  team: 'Team',
};
const GROUPS: readonly { title: string; tones: readonly Tone[] }[] = [
  { title: 'Customer', tones: ['email'] },
  { title: 'Timing and checks', tones: ['timing'] },
  { title: 'Lead and team', tones: ['lead', 'team'] },
];

const ZOOMS = [0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1, 1.15, 1.3] as const;
const MIN_ZOOM = ZOOMS[0];
const DRAG_TYPE = 'application/x-crm-step';

/** What happened at a step so far, in a few words; empty when nobody got there. */
function countsText(step: FlowNode['step'], stats: FlowStatsResponse | undefined): string {
  if (!stats) return '';
  if (step === null) return stats.started === 0 ? 'No leads yet' : `${stats.started} started`;
  const count = stats.steps.find((entry) => entry.stepId === step.id);
  if (!count) return 'No leads yet';
  const tone = TONES[step.kind];
  const parts = [
    ...(count.waiting > 0 ? [`${count.waiting} waiting now`] : []),
    ...(count.done > 0
      ? [`${count.done} ${tone === 'email' ? 'sent' : tone === 'timing' ? 'passed' : 'done'}`]
      : []),
    ...(count.missed > 0 ? [`${count.missed} skipped`] : []),
  ];
  return parts.length > 0 ? parts.join(' · ') : 'No leads yet';
}

function NodeCard({
  node,
  tone,
  label,
  icon: Icon,
  title,
  detail,
  problem,
  counts,
  selected,
  onSelect,
}: {
  node: FlowNode;
  tone: Tone;
  label: string;
  icon: LucideIcon;
  title: string;
  detail: string;
  problem: string | undefined;
  counts: string;
  selected: boolean;
  onSelect: (() => void) | undefined;
}): JSX.Element {
  const side = branchOf(node.path.slice(0, node.path.lastIndexOf('.')));
  const inside = (
    <>
      <span className="flex min-w-0 items-start gap-2.5">
        <span
          aria-hidden="true"
          className="crm-canvas-icon grid size-8 shrink-0 place-items-center rounded-lg"
        >
          <Icon className="size-4" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="line-clamp-2 text-[13px] leading-snug font-semibold break-words">
            {side ? <span className="sr-only">{`${side}: `}</span> : null}
            {title}
          </span>
          {detail ? (
            <span className="block truncate text-xs text-muted-foreground">{detail}</span>
          ) : null}
        </span>
      </span>
      <span
        className={cn(
          'mt-auto block truncate rounded-md px-2 py-1 text-xs',
          problem
            ? 'bg-(--crm-warning)/10 font-medium text-(--crm-warning)'
            : 'bg-muted/60 text-muted-foreground',
        )}
      >
        {problem ?? (counts || label)}
      </span>
    </>
  );
  const className = cn(
    'crm-canvas-node absolute flex flex-col rounded-xl border bg-card p-3 text-left',
    selected && 'border-primary ring-2 ring-primary/25',
    !selected && problem && 'border-(--crm-warning)/60',
  );
  const place = { left: node.x, top: node.y, width: NODE_WIDTH, height: NODE_HEIGHT };
  return (
    <div role="listitem" data-tone={tone}>
      <span
        aria-hidden="true"
        className="crm-canvas-tag absolute rounded-t-md px-2 py-0.5 text-[10px] font-semibold tracking-wide uppercase"
        style={{ left: node.x + 12, top: node.y - 19 }}
      >
        {label}
      </span>
      {onSelect ? (
        <button
          type="button"
          data-canvas-node={node.id}
          aria-pressed={selected}
          className={cn(
            className,
            'cursor-pointer transition-shadow outline-none hover:shadow-md focus-visible:ring-[3px] focus-visible:ring-ring/50',
          )}
          style={place}
          onClick={onSelect}
        >
          {inside}
        </button>
      ) : (
        <div data-canvas-node={node.id} className={className} style={place}>
          {inside}
        </div>
      )}
    </div>
  );
}

/** The steps to pick from: a click adds one after the chosen box, a drag puts it on any "+". */
function StepPalette({
  slot,
  full,
  onAdd,
}: {
  slot: FlowSlot | undefined;
  full: boolean;
  onAdd(kind: FlowStepKind): void;
}): JSX.Element {
  return (
    <aside
      aria-label="Steps to add"
      className="flex w-52 shrink-0 flex-col gap-4 overflow-y-auto border-r bg-card p-3"
    >
      <div>
        <h2 className="text-sm font-semibold">Steps</h2>
        <p className="text-xs text-muted-foreground">
          {full
            ? `An automation has ${AUTOMATION_MAX_STEPS} steps at most.`
            : 'Click to add, or drag onto a +'}
        </p>
      </div>
      {GROUPS.map((group) => (
        <div key={group.title}>
          <h3 className="mb-1.5 text-xs font-medium text-muted-foreground">{group.title}</h3>
          <ul className="flex flex-col gap-1.5">
            {STEP_CHOICES.filter(({ kind }) => group.tones.includes(TONES[kind])).map(
              ({ kind, hint }) => {
                const Icon = STEP_ICONS[kind];
                const fits =
                  slot !== undefined &&
                  (kind !== 'if_else' || canSplitAt(slot.sequence, slot.index, slot.depth));
                return (
                  <li key={kind} data-tone={TONES[kind]}>
                    <button
                      type="button"
                      title={hint}
                      disabled={full || !fits}
                      draggable={!full}
                      className="flex w-full items-center gap-2 rounded-lg border bg-card p-1.5 text-left text-xs font-medium transition-colors outline-none hover:border-primary/50 hover:bg-muted/50 focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50"
                      onClick={() => onAdd(kind)}
                      onDragStart={(event) => {
                        event.dataTransfer.setData(DRAG_TYPE, kind);
                        event.dataTransfer.effectAllowed = 'copy';
                      }}
                    >
                      <span
                        aria-hidden="true"
                        className="crm-canvas-icon grid size-6 shrink-0 place-items-center rounded-md"
                      >
                        <Icon className="size-3.5" />
                      </span>
                      {stepKindLabel(kind)}
                    </button>
                  </li>
                );
              },
            )}
          </ul>
        </div>
      ))}
    </aside>
  );
}

/** A "+" on a line or at a free end; a step dragged from the list can be dropped on it. */
function AddPoint({
  x,
  y,
  slot,
  editor,
  end,
  onDropStep,
}: {
  x: number;
  y: number;
  slot: FlowSlot;
  editor: FlowStepsEditor;
  end: boolean;
  onDropStep(kind: FlowStepKind): void;
}): JSX.Element {
  const [over, setOver] = useState(false);
  return (
    <div
      className={cn(
        'crm-canvas-add absolute -translate-x-1/2 -translate-y-1/2 rounded-full',
        over && 'ring-4 ring-primary/30',
      )}
      {...(end ? { 'data-end': '' } : {})}
      style={{ left: x, top: y }}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes(DRAG_TYPE)) return;
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        setOver(false);
        const kind = flowStepKindSchema.safeParse(event.dataTransfer.getData(DRAG_TYPE));
        if (!kind.success) return;
        event.preventDefault();
        if (kind.data === 'if_else' && !canSplitAt(slot.sequence, slot.index, slot.depth)) return;
        onDropStep(kind.data);
      }}
    >
      <StepPicker
        editor={editor}
        path={slot.path}
        index={slot.index}
        depth={slot.depth}
        sequence={slot.sequence}
        compact
      />
    </div>
  );
}

/** The chosen box's settings, beside the picture. */
function SettingsPanel({
  editor,
  leadTypes,
}: {
  editor: FlowStepsEditor;
  leadTypes: readonly string[];
}): JSX.Element | null {
  const { draft, openId, site } = editor;
  const node = layoutFlow(draft).nodes.find((entry) => entry.id === openId);
  const panelRef = useRef<HTMLElement>(null);
  useEffect(() => {
    panelRef.current
      ?.querySelector<HTMLElement>('[data-step-form] :is(input, select, textarea, button)')
      ?.focus({ preventScroll: true });
  }, [openId]);
  if (!node) return null;
  const { step } = node;
  const draftStep = step === null ? null : (findStepById(draft.steps, step.id)?.step ?? null);
  const title = draftStep ? stepKindLabel(draftStep.kind) : 'Start';
  return (
    <aside
      ref={panelRef}
      aria-label={`${title}: settings`}
      className="flex w-88 shrink-0 flex-col border-l bg-card"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented) return;
        event.stopPropagation();
        editor.onOpen(undefined);
        document.querySelector<HTMLElement>(`[data-canvas-node="${node.id}"]`)?.focus();
      }}
    >
      <div className="flex items-center gap-2 border-b px-4 py-3">
        <h2 className="mr-auto text-sm font-semibold">{title}</h2>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="size-8"
          aria-label="Close settings"
          onClick={() => editor.onOpen(undefined)}
        >
          <XIcon aria-hidden="true" />
        </Button>
      </div>
      <div data-step-form className="@container flex flex-1 flex-col gap-4 overflow-y-auto p-4">
        {draftStep ? (
          <StepForm
            key={draftStep.id}
            step={draftStep}
            site={site}
            leadTypes={leadTypes}
            onChange={(next) => editor.onChange(updateStepById(draft, draftStep.id, () => next))}
          />
        ) : (
          <>
            <TriggerForm
              trigger={draft.trigger}
              site={site}
              onChange={(next) => editor.onChange(withTrigger(draft, next))}
            />
            <CampaignRulesForm editor={editor} />
          </>
        )}
      </div>
      {draftStep ? (
        <div className="flex flex-wrap items-center gap-1 border-t px-3 py-2">
          <StepFooter key={draftStep.id} step={draftStep} editor={editor} />
        </div>
      ) : null}
    </aside>
  );
}

/**
 * An automation as a picture, for wide screens: the steps to add on the left,
 * the boxes and lines in the middle, the chosen box's settings on the right.
 * Phones and narrow windows show the same automation as a list (`FlowSteps`).
 */
export function FlowCanvas({
  definition,
  names,
  issues = [],
  stats,
  editor,
}: {
  definition: FlowDefinition | FlowDraft;
  names: FlowNames;
  issues?: readonly CardIssue[];
  /** How many leads got where; absent while it is not known. */
  stats?: FlowStatsResponse | undefined;
  editor?: FlowStepsEditor | undefined;
}): JSX.Element {
  const layout = useMemo(() => layoutFlow(definition), [definition]);
  const viewRef = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  const { trigger } = definition;
  const leadTypes = triggerLeadTypes(trigger);
  const openId = editor?.openId;
  const full = countSteps(definition.steps) >= AUTOMATION_MAX_STEPS;

  const fit = useCallback(() => {
    const view = viewRef.current;
    if (!view || view.clientWidth === 0) return;
    const room = Math.min(view.clientWidth / layout.width, view.clientHeight / layout.height, 1);
    setZoom(ZOOMS.findLast((step) => step <= room) ?? MIN_ZOOM);
  }, [layout.width, layout.height]);

  // Starts readable, not tiny: as wide as fits, with the start in view.
  const placed = useRef(false);
  useLayoutEffect(() => {
    const view = viewRef.current;
    if (!view || placed.current || view.clientWidth === 0) return;
    placed.current = true;
    const room = Math.max(Math.min(view.clientWidth / layout.width, 1), 0.7);
    setZoom(ZOOMS.findLast((step) => step <= room) ?? MIN_ZOOM);
  }, [layout.width]);
  useLayoutEffect(() => {
    const view = viewRef.current;
    if (view) view.scrollLeft = (view.scrollWidth - view.clientWidth) / 2;
  }, [zoom]);

  // A chosen box (a new step, "Show what's missing") is brought into view.
  useEffect(() => {
    if (!openId) return;
    viewRef.current
      ?.querySelector(`[data-canvas-node="${openId}"]`)
      ?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [openId]);

  const drag = useRef<{ x: number; y: number; left: number; top: number }>(undefined);
  function startPan(event: PointerEvent<HTMLDivElement>) {
    const view = viewRef.current;
    if (!view || event.button !== 0 || !(event.target instanceof Element)) return;
    if (event.target.closest('button, a, input, [data-canvas-node]')) return;
    drag.current = {
      x: event.clientX,
      y: event.clientY,
      left: view.scrollLeft,
      top: view.scrollTop,
    };
    view.setPointerCapture(event.pointerId);
  }
  function pan(event: PointerEvent<HTMLDivElement>) {
    const view = viewRef.current;
    if (!view || !drag.current) return;
    view.scrollLeft = drag.current.left - (event.clientX - drag.current.x);
    view.scrollTop = drag.current.top - (event.clientY - drag.current.y);
  }

  function add(kind: FlowStepKind, slot: FlowSlot | undefined) {
    if (!editor || !slot || full) return;
    const inserted = insertStepAt(editor.draft, slot.path, slot.index, kind);
    editor.onChange(inserted.draft);
    editor.onOpen(inserted.stepId);
  }
  const step = (by: 1 | -1) =>
    setZoom((current) => ZOOMS[ZOOMS.findIndex((entry) => entry === current) + by] ?? current);

  return (
    <div className="crm-canvas flex h-[max(34rem,calc(100dvh-20rem))] overflow-hidden rounded-xl border">
      {editor ? (
        <StepPalette
          slot={slotAfter(layout, openId)}
          full={full}
          onAdd={(kind) => add(kind, slotAfter(layout, openId))}
        />
      ) : null}
      <div className="relative min-w-0 flex-1">
        <div
          ref={viewRef}
          className="crm-flow-canvas size-full cursor-grab overflow-auto active:cursor-grabbing"
          onPointerDown={startPan}
          onPointerMove={pan}
          onPointerUp={() => {
            drag.current = undefined;
          }}
          onPointerCancel={() => {
            drag.current = undefined;
          }}
        >
          <div
            className="mx-auto"
            style={{ width: layout.width * zoom, height: layout.height * zoom }}
          >
            <div
              role="list"
              aria-label="What this automation does"
              className="relative origin-top-left"
              style={{
                width: layout.width,
                height: layout.height,
                transform: `scale(${zoom})`,
              }}
            >
              <svg
                aria-hidden="true"
                className="crm-canvas-lines pointer-events-none absolute inset-0"
                width={layout.width}
                height={layout.height}
              >
                {layout.lines.map((line) =>
                  !editor && line.id.endsWith('.end') && !line.answer ? null : (
                    <g key={line.id}>
                      <path d={linePath(line)} />
                      <circle cx={line.from.x} cy={line.from.y} r={4} />
                    </g>
                  ),
                )}
              </svg>
              {layout.nodes.map((node) => {
                const own = node.step;
                const problems = own
                  ? cardProblems(stepGap(own), issuesForStep(issues, node.path))
                  : cardProblems(triggerGap(trigger), issuesForTrigger(issues));
                return (
                  <NodeCard
                    key={node.id}
                    node={node}
                    tone={own ? TONES[own.kind] : 'start'}
                    label={
                      own?.kind === 'if_else'
                        ? 'Check'
                        : TONE_LABELS[own ? TONES[own.kind] : 'start']
                    }
                    icon={own ? STEP_ICONS[own.kind] : ZapIcon}
                    title={
                      own
                        ? describeStep(own, names)
                        : trigger
                          ? describeTrigger(trigger, names)
                          : 'Nothing chosen yet'
                    }
                    detail={
                      own !== null
                        ? ''
                        : trigger?.when
                          ? `Only when ${describeCondition(trigger.when, names)}`
                          : definition.campaign
                            ? campaignRulesText(definition.campaign, names, leadTypes[0])
                            : ''
                    }
                    problem={problems[0]}
                    counts={countsText(own, stats)}
                    selected={openId === node.id}
                    onSelect={editor ? () => editor.onOpen(node.id) : undefined}
                  />
                );
              })}
              {layout.lines.map((line) =>
                line.answer ? (
                  <span
                    key={line.id}
                    className="absolute -translate-x-1/2 rounded-full border bg-card px-2 py-0.5 text-[11px] font-semibold"
                    style={{ left: (line.from.x + line.to.x) / 2, top: line.from.y + 22 }}
                  >
                    {line.answer}
                  </span>
                ) : null,
              )}
              {editor && !full
                ? layout.lines.map(({ id, to, slot }) =>
                    slot ? (
                      <AddPoint
                        key={id}
                        x={to.x}
                        y={to.y - 34}
                        slot={slot}
                        editor={editor}
                        end={false}
                        onDropStep={(kind) => add(kind, slot)}
                      />
                    ) : null,
                  )
                : null}
              {editor && !full
                ? layout.ends.map((end) => (
                    <AddPoint
                      key={end.id}
                      x={end.x}
                      y={end.y + 14}
                      slot={end.slot}
                      editor={editor}
                      end
                      onDropStep={(kind) => add(kind, end.slot)}
                    />
                  ))
                : null}
            </div>
          </div>
        </div>
        <div
          role="toolbar"
          aria-label="Zoom"
          className="absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-0.5 rounded-lg border bg-card p-1 shadow-md"
        >
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="size-8"
            aria-label="Zoom out"
            disabled={zoom === MIN_ZOOM}
            onClick={() => step(-1)}
          >
            <MinusIcon aria-hidden="true" />
          </Button>
          <span className="w-11 text-center text-xs tabular-nums">{Math.round(zoom * 100)}%</span>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="size-8"
            aria-label="Zoom in"
            disabled={zoom === ZOOMS.at(-1)}
            onClick={() => step(1)}
          >
            <PlusIcon aria-hidden="true" />
          </Button>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="size-8"
            aria-label="Show everything"
            title="Show everything"
            onClick={fit}
          >
            <ScanIcon aria-hidden="true" />
          </Button>
        </div>
      </div>
      {editor ? <SettingsPanel editor={editor} leadTypes={leadTypes} /> : null}
    </div>
  );
}

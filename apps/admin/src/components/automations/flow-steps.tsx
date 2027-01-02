'use client';

import { useEffect, useRef, useState, type JSX, type ReactNode } from 'react';
import {
  AUTOMATION_MAX_STEPS,
  type FlowDefinition,
  type FlowDraft,
  type FlowDraftStep,
  type FlowStatsResponse,
  type FlowStep,
  type FlowStepKind,
} from '@gt-sales/contracts';
import { Button, Popover, PopoverTrigger, cn } from '@gt-sales/ui';
import {
  ArrowDownIcon,
  ArrowUpIcon,
  ChevronDownIcon,
  PlusIcon,
  Trash2Icon,
  ZapIcon,
  type LucideIcon,
} from 'lucide-react';

import { MenuLabel, MenuPanel } from '../crm/menu';
import {
  countNestedSteps,
  insertStepAt,
  moveStepById,
  removeStepById,
  stepMoveAvailability,
  updateStepById,
  withTrigger,
} from './draft-mutations';
import { CampaignRulesForm } from './campaign-rules-form';
import {
  campaignRulesText,
  describeCondition,
  describeStep,
  describeTrigger,
  stepKindLabel,
  type FlowNames,
} from './flow-words';
import { triggerLeadTypes } from './lead-type-choices';
import { StepForm, TriggerForm, type FormSite } from './step-forms';
import { STEP_ICONS } from './step-icons';
import {
  canSplitAt,
  cardProblems,
  countSteps,
  issuesForStep,
  issuesForTrigger,
  stepCountsText,
  stepGap,
  triggerGap,
  type CardIssue,
} from './step-status';

/** The step picker's order (what teams use most first) and one line on each. */
export const STEP_CHOICES: readonly { kind: FlowStepKind; hint: string }[] = [
  { kind: 'write_email', hint: 'Written here, for this automation only' },
  { kind: 'send_email', hint: 'One of your saved emails' },
  { kind: 'notify_staff', hint: 'Let teammates know, with a link to the lead' },
  { kind: 'create_task', hint: 'Something for a teammate to do' },
  { kind: 'assign_lead', hint: 'Make someone its owner' },
  { kind: 'update_lead', hint: 'Change its status or a detail' },
  { kind: 'send_data', hint: 'Claude, or any app with an API' },
  { kind: 'wait', hint: 'Hours or days, before the next step' },
  { kind: 'wait_until', hint: 'Days before, on or after a date on the lead' },
  { kind: 'wait_for', hint: 'Until your team fills something in' },
  { kind: 'move_campaign', hint: 'Leave this one and start another sequence' },
  { kind: 'if_else', hint: 'Do different things for different leads' },
];

/** Everything a card needs to be edited; absent when the automation is only shown. */
export interface FlowStepsEditor {
  readonly draft: FlowDraft;
  readonly site: FormSite;
  readonly openId: string | undefined;
  onOpen(id: string | undefined): void;
  onChange(next: FlowDraft): void;
}

/** Which side of a check a list of steps is on, as people read it. */
export function branchOf(path: string): 'If yes' | 'If no' | undefined {
  if (path.endsWith('.then')) return 'If yes';
  return path.endsWith('.else') ? 'If no' : undefined;
}

export function StepPicker({
  editor,
  path,
  index,
  depth,
  sequence,
  compact,
  first = false,
}: {
  editor: FlowStepsEditor;
  path: string;
  index: number;
  depth: number;
  sequence: readonly (FlowStep | FlowDraftStep)[];
  /** The small "+" between two steps; the last one is a full button. */
  compact: boolean;
  /** Nothing is done yet, so adding the first step is the next thing to do. */
  first?: boolean;
}): JSX.Element | null {
  const [open, setOpen] = useState(false);
  const side = branchOf(path);
  if (countSteps(editor.draft.steps) >= AUTOMATION_MAX_STEPS) {
    return compact ? null : (
      <p className="text-sm text-muted-foreground">
        An automation has {AUTOMATION_MAX_STEPS} steps at most.
      </p>
    );
  }
  const following = sequence.length - index;

  function add(kind: FlowStepKind) {
    setOpen(false);
    const inserted = insertStepAt(editor.draft, path, index, kind);
    editor.onChange(inserted.draft);
    editor.onOpen(inserted.stepId);
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        {compact ? (
          <button
            type="button"
            aria-label={side ? `Add a step under “${side}”` : 'Add a step here'}
            className="flex size-7 items-center justify-center rounded-full border bg-card text-muted-foreground transition-colors outline-none hover:border-primary hover:text-primary focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-expanded:border-primary aria-expanded:text-primary"
          >
            <PlusIcon aria-hidden="true" className="size-3.5" />
          </button>
        ) : (
          <Button
            type="button"
            variant={first ? 'default' : 'outline'}
            size="sm"
            className={first ? undefined : 'border-dashed'}
            {...(first ? { 'data-first-step': '' } : {})}
          >
            <PlusIcon aria-hidden="true" />
            Add a step
          </Button>
        )}
      </PopoverTrigger>
      <MenuPanel
        aria-label="What should happen?"
        className="w-80 max-w-[calc(100vw-2rem)]"
        collisionPadding={16}
      >
        <MenuLabel>What should happen?</MenuLabel>
        {STEP_CHOICES.map(({ kind, hint }) => {
          if (kind === 'if_else' && !canSplitAt(sequence, index, depth)) return null;
          const Icon = STEP_ICONS[kind];
          return (
            <button
              key={kind}
              type="button"
              className="flex w-full items-start gap-3 rounded-sm px-2 py-2 text-left outline-none hover:bg-accent focus-visible:bg-accent"
              onClick={() => add(kind)}
            >
              <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0">
                <span className="block text-sm font-medium">{stepKindLabel(kind)}</span>
                <span className="block text-xs text-muted-foreground">
                  {kind === 'if_else' && following > 0
                    ? `The ${following === 1 ? 'step' : `${following} steps`} below will move under “If yes”`
                    : hint}
                </span>
              </span>
            </button>
          );
        })}
      </MenuPanel>
    </Popover>
  );
}

/** One box of the automation: a sentence, and its settings when it is open. */
function StepCard({
  id,
  kind,
  icon: Icon,
  kicker,
  sentence,
  details,
  problems,
  counts,
  editor,
  children,
  footer,
}: {
  id: string;
  kind?: (FlowStep | FlowDraftStep)['kind'];
  icon: LucideIcon;
  kicker: string;
  sentence: string;
  details: readonly string[];
  problems: readonly string[];
  /** How many leads got here, when somebody did. */
  counts: string;
  editor: FlowStepsEditor | undefined;
  children: ReactNode;
  footer?: ReactNode;
}): JSX.Element {
  const open = editor?.openId === id;
  const cardRef = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);

  // Opening a card (a new step, "Show what's missing") brings it into view and
  // puts the cursor on its first question.
  useEffect(() => {
    if (open && !wasOpen.current) {
      cardRef.current?.scrollIntoView?.({ block: 'nearest' });
      cardRef.current
        ?.querySelector<HTMLElement>('[data-step-form] :is(input, select, textarea, button)')
        ?.focus({ preventScroll: true });
    }
    wasOpen.current = open;
  }, [open]);

  function close() {
    editor?.onOpen(undefined);
    headerRef.current?.focus();
  }

  const summary = (
    <>
      <span
        aria-hidden="true"
        className="crm-flow-node-icon grid size-9 shrink-0 place-items-center rounded-lg border bg-muted text-muted-foreground"
      >
        <Icon className="size-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-xs font-medium text-muted-foreground">{kicker}</span>
        <span className="block text-sm font-semibold break-words">{sentence}</span>
        {open
          ? null
          : details.map((detail) => (
              <span key={detail} className="block text-[13px] break-words text-muted-foreground">
                {detail}
              </span>
            ))}
        {problems.map((problem) => (
          <span
            key={problem}
            className="mt-0.5 block text-sm font-medium break-words text-(--crm-warning)"
          >
            {problem}
          </span>
        ))}
        {counts ? (
          <span className="mt-1.5 block w-fit rounded-md bg-muted px-2 py-0.5 text-xs text-muted-foreground">
            {counts}
          </span>
        ) : null}
      </span>
    </>
  );

  return (
    <div
      ref={cardRef}
      data-step-card={id}
      data-kind={kind}
      className={cn(
        'crm-flow-card @container rounded-xl border transition-shadow',
        open && 'border-primary/50 ring-1 ring-primary/15',
        !open && problems.length > 0 && 'border-(--crm-warning)/50',
      )}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open && !event.defaultPrevented) {
          event.stopPropagation();
          close();
        }
      }}
    >
      {editor ? (
        <button
          ref={headerRef}
          type="button"
          aria-expanded={open}
          className="flex w-full items-start gap-3 rounded-xl p-4 text-left outline-none hover:bg-muted/40 focus-visible:ring-[3px] focus-visible:ring-ring/50"
          onClick={() => editor.onOpen(open ? undefined : id)}
        >
          {summary}
          <ChevronDownIcon
            aria-hidden="true"
            className={cn(
              'mt-2 size-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none',
              open && 'rotate-180',
            )}
          />
        </button>
      ) : (
        <div className="flex items-start gap-3 p-4">{summary}</div>
      )}
      {open ? (
        <div className="rounded-b-[inherit] border-t bg-muted/20">
          <div data-step-form className="flex flex-col gap-4 p-4">
            {children}
          </div>
          <div className="flex flex-wrap items-center gap-1 border-t px-3 py-2">
            {footer}
            <Button type="button" size="sm" variant="secondary" className="ml-auto" onClick={close}>
              Done
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function StepFooter({
  step,
  editor,
}: {
  step: FlowDraftStep;
  editor: FlowStepsEditor;
}): JSX.Element {
  const [confirming, setConfirming] = useState(false);
  const nested = countNestedSteps(step);
  const can = stepMoveAvailability(editor.draft.steps, step.id);

  function remove() {
    editor.onChange(removeStepById(editor.draft, step.id));
    editor.onOpen(undefined);
  }

  if (confirming) {
    return (
      <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
        <span>Also delete the {nested === 1 ? 'step' : `${nested} steps`} under it?</span>
        <Button type="button" size="sm" variant="destructive" onClick={remove}>
          Delete all
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => setConfirming(false)}>
          Keep
        </Button>
      </div>
    );
  }
  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        className="text-muted-foreground"
        onClick={() => (nested > 0 ? setConfirming(true) : remove())}
      >
        <Trash2Icon aria-hidden="true" />
        Delete step
      </Button>
      {can.up || can.down ? (
        <>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="size-8 text-muted-foreground"
            aria-label="Move this step up"
            disabled={!can.up}
            onClick={() => editor.onChange(moveStepById(editor.draft, step.id, 'up'))}
          >
            <ArrowUpIcon aria-hidden="true" />
          </Button>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="size-8 text-muted-foreground"
            aria-label="Move this step down"
            disabled={!can.down}
            onClick={() => editor.onChange(moveStepById(editor.draft, step.id, 'down'))}
          >
            <ArrowDownIcon aria-hidden="true" />
          </Button>
        </>
      ) : null}
    </>
  );
}

/** The line between two boxes, with the small "+" on it while editing. */
function Connector({ children }: { children?: ReactNode }): JSX.Element {
  return (
    <div className="ml-[2.125rem] flex w-px flex-col items-center">
      <span aria-hidden="true" className="crm-flow-connector h-4 w-px" />
      {children}
      <span aria-hidden="true" className="crm-flow-connector h-4 w-px" />
    </div>
  );
}

function Sequence({
  steps,
  path,
  depth,
  names,
  issues,
  stats,
  leadTypes,
  editor,
}: {
  steps: readonly (FlowStep | FlowDraftStep)[];
  path: string;
  depth: number;
  names: FlowNames;
  issues: readonly CardIssue[];
  stats: FlowStatsResponse | undefined;
  leadTypes: readonly string[];
  editor: FlowStepsEditor | undefined;
}): JSX.Element {
  const picker = (index: number, compact: boolean) =>
    editor ? (
      <StepPicker
        editor={editor}
        path={path}
        index={index}
        depth={depth}
        sequence={steps}
        compact={compact}
        first={depth === 0 && steps.length === 0 && editor.draft.trigger !== null}
      />
    ) : null;
  const endsInCheck = steps.at(-1)?.kind === 'if_else';

  return (
    <>
      {steps.map((step, index) => {
        const stepPath = `${path}.${index}`;
        const gap = stepGap(step);
        return (
          <div key={step.id} role="listitem">
            {index === 0 && depth > 0 ? null : <Connector>{picker(index, true)}</Connector>}
            <StepCard
              id={step.id}
              kind={step.kind}
              icon={STEP_ICONS[step.kind]}
              kicker={stepKindLabel(step.kind)}
              sentence={describeStep(step, names)}
              details={
                (step.kind === 'notify_staff' || step.kind === 'send_data') && step.note
                  ? [`“${step.note}”`]
                  : []
              }
              problems={cardProblems(gap, issuesForStep(issues, stepPath))}
              counts={stepCountsText(step, stats)}
              editor={editor}
              footer={editor ? <StepFooter key={step.id} step={step} editor={editor} /> : null}
            >
              {editor ? (
                <StepForm
                  step={step}
                  site={editor.site}
                  leadTypes={leadTypes}
                  onChange={(next) =>
                    editor.onChange(updateStepById(editor.draft, step.id, () => next))
                  }
                />
              ) : null}
            </StepCard>
            {step.kind === 'if_else' ? (
              <div className={cn('mt-3 grid gap-3', depth === 0 && '@2xl:grid-cols-2')}>
                {(
                  [
                    ['If yes', step.then, `${stepPath}.then`],
                    ['If no', step.else, `${stepPath}.else`],
                  ] as const
                ).map(([label, branch, branchPath]) => (
                  <section
                    key={label}
                    aria-label={label}
                    className="crm-flow-branch min-w-0 rounded-xl border border-dashed p-3"
                  >
                    <h3 className="mb-2 text-sm font-semibold">{label}</h3>
                    {branch.length === 0 ? (
                      <p className="mb-2 text-sm text-muted-foreground">Nothing happens.</p>
                    ) : null}
                    <div role="list">
                      <Sequence
                        steps={branch}
                        path={branchPath}
                        depth={depth + 1}
                        names={names}
                        issues={issues}
                        stats={stats}
                        leadTypes={leadTypes}
                        editor={editor}
                      />
                    </div>
                  </section>
                ))}
              </div>
            ) : null}
          </div>
        );
      })}
      {editor && !endsInCheck ? (
        <div role="listitem">
          {steps.length === 0 && depth > 0 ? null : <Connector />}
          {picker(steps.length, false)}
        </div>
      ) : null}
    </>
  );
}

/**
 * An automation read from top to bottom: when it starts, then each step, as
 * sentences. With `editor` every box opens in place for its settings, and "+"
 * adds a step exactly where it stands; without, it is only shown.
 */
export function FlowSteps({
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
  const { trigger, steps } = definition;
  const onlyWhen = trigger?.when ? [`Only when ${describeCondition(trigger.when, names)}`] : [];
  const leadType = triggerLeadTypes(trigger)[0];
  return (
    <div className="@container">
      <div role="list" aria-label="What this automation does">
        <div role="listitem">
          <StepCard
            id="trigger"
            icon={ZapIcon}
            kicker="Starts"
            sentence={trigger ? describeTrigger(trigger, names) : 'Nothing chosen yet'}
            details={[
              ...onlyWhen,
              ...(definition.campaign
                ? [campaignRulesText(definition.campaign, names, leadType)]
                : []),
            ]}
            problems={cardProblems(triggerGap(trigger), issuesForTrigger(issues))}
            counts={stepCountsText(null, stats)}
            editor={editor}
          >
            {editor ? (
              <TriggerForm
                trigger={editor.draft.trigger}
                site={editor.site}
                onChange={(next) => editor.onChange(withTrigger(editor.draft, next))}
              />
            ) : null}
            {editor ? <CampaignRulesForm editor={editor} /> : null}
          </StepCard>
        </div>
        <Sequence
          steps={steps}
          path="steps"
          depth={0}
          names={names}
          issues={issues}
          stats={stats}
          leadTypes={triggerLeadTypes(trigger)}
          editor={editor}
        />
      </div>
    </div>
  );
}

'use client';

import type { JSX, ReactNode } from 'react';
import { Button, cn } from '@gt-sales/ui';

/**
 * How the automation stands. `-changed`: there is something to make live
 * first (never live yet, edits since, or a version nobody stands behind).
 */
export type FlowState = 'archived' | 'version' | 'on' | 'on-changed' | 'off' | 'off-changed';

const thingsMissing = (count: number) =>
  count === 1 ? 'One thing still needs you.' : `${count} things still need you.`;

/**
 * The one place that says whether it runs, in words, with the next thing to do
 * beside it. It replaces the version badges, the switch and the separate
 * Save, Activate and Discard buttons.
 */
export function FlowStatusBar({
  state,
  neverLive,
  version,
  problemCount,
  needsStep,
  ready,
  busy,
  blockedReason,
  canManage,
  attention,
  canDiscard,
  canUseVersion,
  onShowMissing,
  onTurnOn,
  onTurnOff,
  onPublish,
  onDiscard,
  onUseVersion,
  onLeaveVersion,
  onRestore,
}: {
  state: FlowState;
  neverLive: boolean;
  version: number | undefined;
  problemCount: number;
  /** Nothing is wrong, but it does nothing yet. */
  needsStep: boolean;
  ready: boolean;
  busy: boolean;
  /** Why the main button cannot be used, when it cannot. */
  blockedReason: string | undefined;
  canManage: boolean;
  /** What went wrong with the live version, when making it live again fixes it. */
  attention: string | undefined;
  canDiscard: boolean;
  canUseVersion: boolean;
  onShowMissing(): void;
  onTurnOn(): void;
  onTurnOff(): void;
  onPublish(): void;
  onDiscard(): void;
  onUseVersion(): void;
  onLeaveVersion(): void;
  onRestore(): void;
}): JSX.Element {
  const on = state === 'on' || state === 'on-changed';
  const changed = state === 'on-changed' || state === 'off-changed';
  const unfinished = changed && !ready;

  const missing = needsStep
    ? 'Now add a step: what should it do?'
    : thingsMissing(Math.max(1, problemCount));

  const words: Record<FlowState, { title: string; text: string }> = {
    archived: { title: 'Archived', text: 'It does nothing until you restore it.' },
    version: {
      title: `Version ${version ?? ''}`.trim(),
      text: 'You are looking at an earlier version. Nothing here changes it.',
    },
    on: { title: 'On', text: 'It runs by itself.' },
    'on-changed': {
      title: 'On',
      text: unfinished
        ? `It keeps running as before. ${missing}`
        : (attention ?? 'It keeps running as before until you make your changes live.'),
    },
    off: { title: 'Off', text: 'It does nothing until you turn it on.' },
    'off-changed': {
      title: neverLive ? 'Not on yet' : 'Off',
      text: unfinished
        ? missing
        : (attention ??
          (neverLive ? 'Everything is filled in.' : 'Turning it on also makes your changes live.')),
    },
  };
  const { title, text } = words[state];

  const button = (
    label: string,
    onClick: () => void,
    variant: 'default' | 'outline' | 'ghost',
    disabled = false,
  ): ReactNode => (
    <Button
      key={label}
      type="button"
      size="sm"
      variant={variant}
      disabled={busy || disabled}
      onClick={onClick}
    >
      {label}
    </Button>
  );

  const actions: ReactNode[] = [];
  if (state === 'version') {
    actions.push(button('Back', onLeaveVersion, 'ghost'));
    if (canManage && canUseVersion) {
      actions.push(button('Use this version', onUseVersion, 'default'));
    }
  } else if (canManage && state === 'archived') {
    actions.push(button('Restore', onRestore, 'default'));
  } else if (canManage) {
    const blocked = blockedReason !== undefined;
    if (changed && canDiscard) actions.push(button('Discard changes', onDiscard, 'ghost'));
    if (on) actions.push(button('Turn off', onTurnOff, 'outline'));
    if (unfinished)
      actions.push(button(needsStep ? 'Add a step' : 'Show me', onShowMissing, 'default'));
    else if (state === 'on-changed') {
      actions.push(
        button(
          attention ? 'Make it live again' : 'Make changes live',
          onPublish,
          'default',
          blocked,
        ),
      );
    } else if (!on) actions.push(button('Turn on', onTurnOn, 'default', blocked));
  }

  return (
    <section
      aria-label="Status"
      className={cn(
        'flex flex-wrap items-center gap-x-4 gap-y-3 rounded-xl border bg-card p-4 shadow-xs',
        on && 'border-(--crm-success)/30 bg-(--crm-success-surface)',
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          'size-2.5 shrink-0 rounded-full',
          on ? 'bg-(--crm-success)' : unfinished ? 'bg-(--crm-warning)' : 'bg-muted-foreground/40',
        )}
      />
      <div className="min-w-0 flex-1 basis-60 text-sm">
        <p className="font-semibold">{title}</p>
        <p className="text-muted-foreground">{text}</p>
        {blockedReason && state !== 'archived' && state !== 'version' ? (
          <p className="text-muted-foreground">{blockedReason}</p>
        ) : null}
      </div>
      {actions.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2">{actions}</div>
      ) : null}
    </section>
  );
}

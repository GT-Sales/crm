'use client';

import { useId } from 'react';
import type { AiEffort } from '@gt-sales/contracts';
import { SegmentedControl } from '../affect/segmented-control-clean';

import { useAssistant } from './assistant-provider';

/** What High means, said once: beside the control for screen readers, under it on screen. */
export const HIGH_EFFORT_HINT = 'Takes longer. For harder questions.';

/**
 * The effort level of the next message, beside Send: a two-option radio group
 * in the segmented style of the AI usage page's period switch. Shown only
 * where the site offers High (capabilities list it), so against an older
 * backend, or with High off, the composer is exactly as it was. Arrow keys
 * move the choice and Tab enters on the chosen option, as a radio group
 * does. The choice is the provider's and lasts for the tab.
 */
export function EffortControl({ disabled = false }: { disabled?: boolean }) {
  const { effort } = useAssistant();
  const hintId = useId();
  if (!effort.offered) return null;
  return (
    <>
      <SegmentedControl<AiEffort>
        aria-label="Effort"
        variant="tray"
        size="sm"
        className="shrink-0"
        disabled={disabled}
        value={effort.value}
        onChange={effort.set}
        options={[
          { value: 'normal', label: 'Normal' },
          { value: 'high', label: 'High', descriptionId: hintId, title: HIGH_EFFORT_HINT },
        ]}
      />
      <span id={hintId} className="sr-only">
        {HIGH_EFFORT_HINT}
      </span>
    </>
  );
}

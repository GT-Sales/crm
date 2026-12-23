'use client';

import type { JSX } from 'react';
import { CheckIcon } from 'lucide-react';
import { NativeSelect, cn } from '@gt-sales/ui';

export interface Choice {
  readonly value: string;
  readonly label: string;
}

/** Past this many choices a wall of chips is harder to read than a list. */
const MAX_VISIBLE = 14;

/**
 * Pick one or more: checkboxes drawn as chips, so every choice is visible and
 * one tap away. A long list shows the chosen ones as chips and offers the rest
 * in a select. With `min` 1 the last chosen one stays chosen, for the settings
 * that must name something.
 */
export function ChoiceChips({
  label,
  hideLabel = false,
  choices,
  value,
  min = 0,
  max,
  disabled = false,
  onChange,
}: {
  label: string;
  hideLabel?: boolean;
  choices: readonly Choice[];
  value: readonly string[];
  min?: 0 | 1;
  max?: number;
  disabled?: boolean;
  onChange(next: string[]): void;
}): JSX.Element {
  const long = choices.length > MAX_VISIBLE;
  const visible = long ? choices.filter((choice) => value.includes(choice.value)) : choices;
  const full = max !== undefined && value.length >= max;

  return (
    <fieldset disabled={disabled} className="min-w-0">
      <legend className={hideLabel ? 'sr-only' : 'mb-2 text-sm font-medium'}>{label}</legend>
      <div className="flex flex-wrap items-center gap-1.5">
        {visible.map((choice) => {
          const checked = value.includes(choice.value);
          const blocked = !checked && full;
          return (
            <label
              key={choice.value}
              className={cn(
                'inline-flex min-h-8 max-w-full cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-sm transition-colors has-[:focus-visible]:ring-[3px] has-[:focus-visible]:ring-ring/50',
                checked
                  ? 'border-crm-chip-border bg-crm-chip font-medium text-crm-chip-foreground'
                  : 'bg-card text-muted-foreground hover:bg-muted hover:text-foreground',
                (disabled || blocked) && 'cursor-not-allowed opacity-60',
              )}
            >
              <input
                type="checkbox"
                className="sr-only"
                checked={checked}
                disabled={blocked}
                onChange={(event) => {
                  const next = event.target.checked
                    ? [...value, choice.value]
                    : value.filter((entry) => entry !== choice.value);
                  if (next.length >= min) onChange(next);
                }}
              />
              {checked ? <CheckIcon className="size-3.5 shrink-0" aria-hidden="true" /> : null}
              <span className="min-w-0 break-words">{choice.label}</span>
            </label>
          );
        })}
        {long && !full ? (
          <NativeSelect
            aria-label={`Add to ${label.toLowerCase()}`}
            className="h-8 w-auto max-w-full"
            value=""
            onChange={(event) => {
              if (event.target.value) onChange([...value, event.target.value]);
            }}
          >
            <option value="">Add…</option>
            {choices
              .filter((choice) => !value.includes(choice.value))
              .map((choice) => (
                <option key={choice.value} value={choice.value}>
                  {choice.label}
                </option>
              ))}
          </NativeSelect>
        ) : null}
      </div>
    </fieldset>
  );
}

'use client';

import { useState, type ComponentProps, type JSX } from 'react';
import { Input } from '@gt-sales/ui';

/**
 * A number field that lets you clear it and type: what is typed stays as typed
 * until you leave the field, and only a number in range is passed on. With
 * `cents` the field shows dollars and passes on cents.
 */
export function NumberInput({
  value,
  min,
  max,
  allowEmpty = false,
  cents = false,
  whole = false,
  onChange,
  onBlur,
  ...props
}: Omit<ComponentProps<typeof Input>, 'value' | 'onChange' | 'min' | 'max' | 'type'> & {
  value: number | null;
  min?: number;
  max?: number;
  allowEmpty?: boolean;
  cents?: boolean;
  /** Rounds to a whole number: days and hours. */
  whole?: boolean;
  onChange(value: number | null): void;
}): JSX.Element {
  const [typed, setTyped] = useState<string>();
  const scale = cents ? 100 : 1;
  const shown = value === null ? '' : String(value / scale);

  return (
    <Input
      {...props}
      type="number"
      inputMode={cents ? 'decimal' : 'numeric'}
      step={cents ? '0.01' : 'any'}
      min={min}
      max={max}
      value={typed ?? shown}
      onChange={(event) => {
        const raw = event.target.value;
        setTyped(raw);
        if (raw.trim() === '') {
          if (allowEmpty) onChange(null);
          return;
        }
        const parsed = Number(raw);
        if (!Number.isFinite(parsed)) return;
        const next = cents ? Math.round(parsed * 100) : whole ? Math.round(parsed) : parsed;
        onChange(Math.min(max ?? next, Math.max(min ?? next, next)));
      }}
      onBlur={(event) => {
        setTyped(undefined);
        onBlur?.(event);
      }}
    />
  );
}

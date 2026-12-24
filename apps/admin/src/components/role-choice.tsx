import { useId } from 'react';
import { assignableStaffRoleNames, type AssignableStaffRoleName } from '@gt-sales/types';

import { ROLE_LABELS, ROLE_SUMMARIES } from '../lib/people';

/** One role out of those in use, each with what it can do. */
export function RoleChoice({
  legend,
  value,
  disabled,
  onChange,
}: {
  legend: string;
  /** Absent for someone who holds only a retired role. */
  value: AssignableStaffRoleName | undefined;
  disabled: boolean;
  onChange: (role: AssignableStaffRoleName) => void;
}) {
  const id = useId();
  return (
    <fieldset disabled={disabled} className="flex flex-col gap-2.5">
      <legend className="mb-2 text-sm font-medium">{legend}</legend>
      {assignableStaffRoleNames.map((role) => (
        <label key={role} className="flex cursor-pointer items-start gap-2.5 text-sm">
          <input
            type="radio"
            name={id}
            aria-label={ROLE_LABELS[role]}
            aria-describedby={`${id}-${role}`}
            className="mt-0.5 size-4 shrink-0 accent-primary"
            checked={value === role}
            onChange={() => onChange(role)}
          />
          <span className="flex flex-col gap-0.5">
            <span className="font-medium">{ROLE_LABELS[role]}</span>
            <span id={`${id}-${role}`} className="text-xs text-muted-foreground">
              {ROLE_SUMMARIES[role]}
            </span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

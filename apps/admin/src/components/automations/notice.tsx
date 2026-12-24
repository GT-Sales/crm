import type { JSX, ReactNode } from 'react';
import { TriangleAlertIcon } from 'lucide-react';

/** Something to know before relying on an automation: amber, with a sign, one sentence. */
export function Notice({ children }: { children: ReactNode }): JSX.Element {
  return (
    <div
      role="status"
      className="flex items-start gap-2.5 rounded-lg border border-(--crm-warning)/30 bg-(--crm-warning-surface) p-3 text-sm"
    >
      <TriangleAlertIcon
        aria-hidden="true"
        className="mt-0.5 size-4 shrink-0 text-(--crm-warning)"
      />
      <div className="min-w-0">{children}</div>
    </div>
  );
}

import type { ReactNode } from 'react';

import { cn } from '@gt-sales/ui';

type PageHeaderProps = {
  title: ReactNode;
  description?: ReactNode;
  /** Buttons and controls shown at the right; they wrap under the title on phones. */
  actions?: ReactNode;
  className?: string;
};

/**
 * The one page header: the page's only `<h1>`, a muted line under it and the
 * page's main actions at the right. Use it instead of writing the heading by hand.
 */
export function PageHeader({ title, description, actions, className }: PageHeaderProps) {
  return (
    <div
      data-slot="page-header"
      className={cn('flex flex-wrap items-end justify-between gap-x-5 gap-y-3', className)}
    >
      <div className="min-w-0">
        <h1 className="text-[1.5rem] leading-8 font-semibold tracking-tight">{title}</h1>
        {description ? (
          <p className="mt-1 text-[13px] leading-5 text-muted-foreground">{description}</p>
        ) : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

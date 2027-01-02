import type { JSX, ReactNode } from 'react';
import { cn } from '@gt-sales/ui';
import Link from 'next/link';

/** The pages of the Automations module, in the order of its tabs. */
const PAGES = [
  { id: 'automations', label: 'Automations', path: '' },
  { id: 'templates', label: 'Templates', path: '/templates' },
  { id: 'history', label: 'History', path: '/history' },
  { id: 'settings', label: 'Settings', path: '/settings' },
] as const;
export type AutomationPage = (typeof PAGES)[number]['id'];

/**
 * The top of every page of the module: its tabs, with the page's buttons at the
 * right of the same row (above them on narrow screens). The tab says where the
 * person is, so there is no title above; the heading is for screen readers.
 */
export function ModuleTabs({
  workspaceSlug,
  current,
  actions,
}: {
  workspaceSlug: string;
  current: AutomationPage;
  actions?: ReactNode;
}): JSX.Element {
  return (
    <div className="-mb-1 flex flex-wrap-reverse items-end justify-between gap-x-4 gap-y-2 border-b">
      <h1 className="sr-only">{PAGES.find((page) => page.id === current)?.label}</h1>
      <nav aria-label="Automation pages" className="max-w-full overflow-x-auto">
        <ul className="flex min-w-max gap-1">
          {PAGES.map(({ id, label, path }) => (
            <li key={id}>
              <Link
                href={`/w/${workspaceSlug}/automations${path}`}
                aria-current={id === current ? 'page' : undefined}
                className={cn(
                  'inline-flex h-10 items-center rounded-t-md border-b-2 border-transparent px-3 text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50',
                  id === current && 'border-primary font-medium text-foreground',
                )}
              >
                {label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      {actions ? (
        <div className="ml-auto flex flex-wrap items-center justify-end gap-2 pb-1.5">
          {actions}
        </div>
      ) : null}
    </div>
  );
}

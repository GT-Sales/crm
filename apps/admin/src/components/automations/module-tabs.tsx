import type { JSX } from 'react';
import { cn } from '@gt-sales/ui';
import Link from 'next/link';

/** The pages of the Automations module, in the order of its tabs. */
const PAGES = [
  { id: 'campaigns', label: 'Campaigns', path: '/campaigns' },
  { id: 'automations', label: 'Automations', path: '' },
  { id: 'templates', label: 'Templates', path: '/templates' },
  { id: 'history', label: 'History', path: '/history' },
  { id: 'settings', label: 'Settings', path: '/settings' },
] as const;
export type AutomationPage = (typeof PAGES)[number]['id'];

export function ModuleTabs({
  workspaceSlug,
  current,
}: {
  workspaceSlug: string;
  current: AutomationPage;
}): JSX.Element {
  return (
    <nav aria-label="Automation pages" className="-mb-1 overflow-x-auto border-b">
      <ul className="flex min-w-max gap-1">
        {PAGES.map(({ id, label, path }) => (
          <li key={id}>
            <Link
              href={`/w/${workspaceSlug}/automations${path}`}
              aria-current={id === current ? 'page' : undefined}
              className={cn(
                '-mb-px inline-flex h-10 items-center rounded-t-md border-b-2 border-transparent px-3 text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50',
                id === current && 'border-primary font-medium text-foreground',
              )}
            >
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

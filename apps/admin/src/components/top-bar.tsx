'use client';

import { usePathname } from 'next/navigation';
import type { StaffWorkspace } from '@gt-sales/contracts';
import { SidebarTrigger } from '@gt-sales/ui';

import { NAV_ITEMS } from './nav-items';
import { ThemeToggle } from './theme-toggle';
import { QuickNavigation } from './quick-navigation';
import { AssistantTrigger } from './ai/assistant-trigger';
import { worksSales } from './nav-items';
import { ASK_AI_NAV_ITEM } from './ai/chat-nav';

export function TopBar({ workspace }: { workspace: StaffWorkspace }) {
  const pathname = usePathname();
  const section = pathname.split('/')[3] ?? 'leads';
  const page =
    section === ASK_AI_NAV_ITEM.section
      ? ASK_AI_NAV_ITEM
      : NAV_ITEMS.find((item) => item.section === section);
  const isLeadsInbox = section === 'leads' && pathname.split('/').length === 4;

  return (
    <header className="crm-topbar flex h-14 shrink-0 items-center gap-2 border-b bg-background px-3">
      <SidebarTrigger />
      <div className="h-6 w-px bg-border" aria-hidden="true" />
      {section === 'dashboard' || isLeadsInbox ? (
        <h1
          className={
            isLeadsInbox
              ? 'sr-only text-base font-medium md:not-sr-only'
              : 'min-w-0 truncate text-base font-medium'
          }
        >
          {isLeadsInbox ? 'Leads' : 'Dashboard'}
        </h1>
      ) : (
        <span className="hidden text-base font-medium text-foreground md:inline">
          {page?.label ?? 'Workspace'}
        </span>
      )}
      <div className="ml-auto flex min-w-0 items-center gap-2">
        {/* Ask AI reads leads and orders: not for a Hiring-only member. */}
        {worksSales(workspace.roles) ? <AssistantTrigger /> : null}
        <QuickNavigation workspaceSlug={workspace.slug} workspaceId={workspace.id} />
        <ThemeToggle />
      </div>
    </header>
  );
}

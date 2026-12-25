'use client';

import { usePathname } from 'next/navigation';
import type { StaffWorkspace } from '@gt-sales/contracts';
import { SidebarTrigger, useSidebar } from '@gt-sales/ui';
import { ChevronRightIcon } from 'lucide-react';

import { NAV_ITEMS, worksSales } from './nav-items';
import { ThemeToggle } from './theme-toggle';
import { QuickNavigation } from './quick-navigation';
import { AssistantTrigger } from './ai/assistant-trigger';
import { ASK_AI_NAV_ITEM } from './ai/chat-nav';

export function TopBar({ workspace }: { workspace: StaffWorkspace }) {
  const pathname = usePathname();
  const { open, openMobile, isMobile } = useSidebar();
  const section = pathname.split('/')[3] ?? 'leads';
  const page =
    section === ASK_AI_NAV_ITEM.section
      ? ASK_AI_NAV_ITEM
      : NAV_ITEMS.find((item) => item.section === section);
  const isLeadsInbox = section === 'leads' && pathname.split('/').length === 4;

  return (
    <header className="crm-topbar">
      <SidebarTrigger
        aria-expanded={isMobile ? openMobile : open}
        title={isMobile ? 'Open navigation' : open ? 'Collapse sidebar' : 'Expand sidebar'}
      />
      <div className="crm-topbar-path hidden min-w-0 items-center gap-1.5 md:flex">
        <span className="truncate">{workspace.name}</span>
        <ChevronRightIcon className="size-3.5 shrink-0" aria-hidden="true" />
      </div>
      {section === 'dashboard' || isLeadsInbox ? (
        <h1 className="crm-topbar-current min-w-0 truncate">
          {isLeadsInbox ? 'Leads' : 'Dashboard'}
        </h1>
      ) : (
        <span className="crm-topbar-current min-w-0 truncate">{page?.label ?? 'Workspace'}</span>
      )}
      <div className="ml-auto flex shrink-0 items-center gap-1 sm:gap-2">
        {/* Ask AI reads leads and orders: not for a Hiring-only member. */}
        {worksSales(workspace.roles) ? <AssistantTrigger /> : null}
        <QuickNavigation workspaceSlug={workspace.slug} workspaceId={workspace.id} />
        <ThemeToggle />
      </div>
    </header>
  );
}

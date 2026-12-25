'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { LogOutIcon, UserRoundIcon, XIcon } from 'lucide-react';
import {
  Button,
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarFooter,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from '@gt-sales/ui';

import { getLeadsSummary } from '../lib/api';
import { STAFF_DISPLAY_NAME_CHANGED } from '../lib/people';
import { useLeadWorkspace } from './leads/use-lead-workspace';
import { useAskAiPageAvailable } from './ai/chat-nav';
import { mainNavGroups, navAccess } from './nav-items';
import { StaffAvatar, useStaffPhotos } from './staff-photos';
import { useStaffSession } from './staff-session-provider';
import { WorkspaceSwitcher } from './workspace-switcher';

/**
 * Leads no one who works leads has opened yet, across the site's types,
 * refreshed on every navigation. Undefined until known or when it fails: the
 * menu then shows no count rather than a wrong one.
 */
function useUnopenedLeads(workspace: string, pathname: string): number | undefined {
  const { accessToken, workspaces } = useStaffSession();
  const workspaceId = workspaces.find((entry) => entry.slug === workspace)?.id;
  const [count, setCount] = useState<number>();
  useEffect(() => {
    if (!accessToken || !workspaceId) return;
    let live = true;
    getLeadsSummary(accessToken, workspaceId)
      .then((summary) => {
        if (live) setCount(summary.types.reduce((sum, entry) => sum + (entry.unopened ?? 0), 0));
      })
      .catch(() => {
        if (live) setCount(undefined);
      });
    return () => {
      live = false;
    };
  }, [accessToken, workspaceId, pathname]);
  return count;
}

export function AppSidebar({ workspace }: { workspace: string }) {
  const pathname = usePathname();
  const { workspaces, email, signOut, accessToken } = useStaffSession();
  const currentWorkspace = workspaces.find((site) => site.slug === workspace);
  const { members, reloadMembers } = useLeadWorkspace(workspace);
  const displayName = members.find((member) => member.isSelf)?.displayName;
  const name = displayName || 'Staff account';
  const { own: ownPhoto } = useStaffPhotos();
  useEffect(() => {
    const refresh = () => void reloadMembers();
    window.addEventListener(STAFF_DISPLAY_NAME_CHANGED, refresh);
    return () => window.removeEventListener(STAFF_DISPLAY_NAME_CHANGED, refresh);
  }, [reloadMembers]);
  const { isMobile, setOpenMobile } = useSidebar();
  const askAi = useAskAiPageAvailable();
  // Ask AI sits under Dashboard, outside the headed groups, once it is available.
  const groups = mainNavGroups(navAccess(currentWorkspace?.slug, currentWorkspace?.roles, askAi));
  const unopened = useUnopenedLeads(workspace, pathname);
  // What a menu entry is waiting on, said beside it and to screen readers.
  const badgeOf = (section: string) =>
    section === 'leads' && unopened
      ? {
          count: unopened,
          words: `${unopened} new`,
          title: `${unopened} new ${unopened === 1 ? 'lead' : 'leads'} not opened yet`,
        }
      : undefined;

  return (
    <Sidebar variant="inset" collapsible="icon" className="crm-sidebar">
      <SidebarHeader className="crm-side-header">
        <div className="flex min-w-0 items-center gap-2">
          {currentWorkspace ? (
            <WorkspaceSwitcher
              accessToken={accessToken}
              currentWorkspace={currentWorkspace}
              currentSection={pathname.split('/')[3] ?? 'leads'}
              workspaces={workspaces}
              onSelect={() => {
                if (isMobile) setOpenMobile(false);
              }}
            />
          ) : null}
          {isMobile ? (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-8 shrink-0"
              aria-label="Close navigation"
              onClick={() => setOpenMobile(false)}
            >
              <XIcon aria-hidden="true" />
            </Button>
          ) : null}
        </div>
      </SidebarHeader>
      <SidebarContent className="crm-side-content">
        <nav aria-label="Site navigation" className="crm-side-nav">
          {groups.map((group) => {
            const headingId = `sidebar-group-${group.id}`;
            return (
              <SidebarGroup
                key={group.id}
                role="group"
                aria-labelledby={group.label ? headingId : undefined}
                className={group.label ? undefined : 'pb-0'}
              >
                {group.label ? (
                  <SidebarGroupLabel id={headingId}>{group.label}</SidebarGroupLabel>
                ) : null}
                <SidebarGroupContent>
                  <SidebarMenu>
                    {group.items.map(({ section, label, icon: Icon }) => {
                      const href = `/w/${workspace}/${section}`;
                      const isActive = pathname === href || pathname.startsWith(`${href}/`);
                      const badge = badgeOf(section);

                      return (
                        <SidebarMenuItem key={section}>
                          <SidebarMenuButton
                            className="crm-side-link"
                            asChild
                            isActive={isActive}
                            tooltip={label}
                          >
                            <Link
                              href={href}
                              aria-label={badge ? `${label}, ${badge.words}` : label}
                              aria-current={isActive ? 'page' : undefined}
                              onClick={() => {
                                if (isMobile) setOpenMobile(false);
                              }}
                            >
                              <Icon />
                              <span>{label}</span>
                              {badge ? (
                                <span
                                  className="ml-auto rounded-full bg-primary px-1.5 text-[10px] font-semibold leading-4 text-primary-foreground group-data-[collapsible=icon]:hidden"
                                  aria-hidden="true"
                                  title={badge.title}
                                >
                                  {badge.count}
                                </span>
                              ) : null}
                            </Link>
                          </SidebarMenuButton>
                        </SidebarMenuItem>
                      );
                    })}
                  </SidebarMenu>
                </SidebarGroupContent>
              </SidebarGroup>
            );
          })}
        </nav>
      </SidebarContent>
      <SidebarFooter className="crm-side-footer">
        <div className="flex min-w-0 items-center gap-2 rounded-lg px-1 py-1 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0">
          <StaffAvatar
            name={name}
            photo={ownPhoto}
            className="size-8 shrink-0 group-data-[collapsible=icon]:hidden"
            {...(displayName ? {} : { fallback: <UserRoundIcon className="size-4" /> })}
          />
          <div className="min-w-0 flex-1 group-data-[collapsible=icon]:hidden">
            <p title={name} className="truncate text-[13px] font-medium">
              {name}
            </p>
            {email ? (
              <p title={email} className="truncate text-xs text-muted-foreground">
                {email}
              </p>
            ) : null}
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-8 shrink-0 text-muted-foreground"
            aria-label="Sign out"
            title="Sign out"
            onClick={() => void signOut()}
          >
            <LogOutIcon aria-hidden="true" />
          </Button>
        </div>
      </SidebarFooter>
    </Sidebar>
  );
}

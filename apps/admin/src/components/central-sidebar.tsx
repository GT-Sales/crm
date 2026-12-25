'use client';

import Link from 'next/link';
import {
  ChevronRightIcon,
  ChevronsUpDownIcon,
  LogOutIcon,
  ShieldIcon,
  UserRoundIcon,
  XIcon,
} from 'lucide-react';
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarTrigger,
  useSidebar,
} from '@gt-sales/ui';

import { firstWorkspacePath } from '../lib/auth-navigation';
import { CENTRAL_NAV, centralItemActive } from './central-nav';
import { useCentralSites } from './central-sites';
import { SiteMark } from './site-mark';
import { StaffAvatar, useStaffPhotos } from './staff-photos';
import { useStaffSession } from './staff-session-provider';
import { ThemeToggle } from './theme-toggle';

/** The site sidebar's shape (`AppSidebar`), with the central pages in it. */
export function CentralSidebar({ path }: { path: string }) {
  const { email, signOut } = useStaffSession();
  const { own: ownPhoto } = useStaffPhotos();
  const { isMobile, setOpenMobile } = useSidebar();
  const close = () => {
    if (isMobile) setOpenMobile(false);
  };
  return (
    <Sidebar variant="inset" collapsible="icon" className="crm-sidebar">
      <SidebarHeader className="crm-side-header">
        <div className="flex min-w-0 items-center gap-2">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                aria-label="Switch site"
                className="crm-switcher h-11 w-full min-w-0 justify-start gap-2 px-1.5 group-data-[collapsible=icon]:size-8 group-data-[collapsible=icon]:p-0"
              >
                <span
                  aria-hidden="true"
                  className="crm-central-mark inline-flex size-8 shrink-0 items-center justify-center rounded-md"
                >
                  <ShieldIcon className="size-4" />
                </span>
                <span className="min-w-0 flex-1 text-left group-data-[collapsible=icon]:hidden">
                  <span className="block truncate text-[13px] font-semibold">Central admin</span>
                  <span className="block text-xs font-normal text-muted-foreground">All sites</span>
                </span>
                <ChevronsUpDownIcon
                  className="size-4 shrink-0 text-muted-foreground group-data-[collapsible=icon]:hidden"
                  aria-hidden="true"
                />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="max-w-[85vw] min-w-56">
              <AssignedSites />
            </DropdownMenuContent>
          </DropdownMenu>
          {isMobile ? (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-8 shrink-0"
              aria-label="Close navigation"
              onClick={close}
            >
              <XIcon aria-hidden="true" />
            </Button>
          ) : null}
        </div>
      </SidebarHeader>
      <SidebarContent className="crm-side-content">
        <nav aria-label="Central navigation" className="crm-side-nav">
          {CENTRAL_NAV.map((group) => {
            const headingId = `central-group-${group.id}`;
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
                    {group.items.map((item) => {
                      const active = centralItemActive(path, item);
                      const Icon = item.icon;
                      return (
                        <SidebarMenuItem key={item.href}>
                          <SidebarMenuButton
                            className="crm-side-link"
                            asChild
                            isActive={active}
                            tooltip={item.label}
                          >
                            <Link
                              href={item.href}
                              aria-current={active ? 'page' : undefined}
                              aria-label={item.label}
                              onClick={close}
                            >
                              <Icon />
                              <span>{item.label}</span>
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
            name=""
            photo={ownPhoto}
            fallback={<UserRoundIcon className="size-4" />}
            className="size-8 shrink-0 group-data-[collapsible=icon]:hidden"
          />
          <p
            title={email}
            className="min-w-0 flex-1 truncate text-xs text-muted-foreground group-data-[collapsible=icon]:hidden"
          >
            {email ?? 'Staff account'}
          </p>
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

export function CentralTopBar({ path }: { path: string }) {
  const { open, openMobile, isMobile } = useSidebar();
  const page = CENTRAL_NAV.flatMap((group) => group.items).find((item) =>
    centralItemActive(path, item),
  );
  return (
    <header className="crm-topbar">
      <SidebarTrigger
        aria-expanded={isMobile ? openMobile : open}
        title={isMobile ? 'Open navigation' : open ? 'Collapse sidebar' : 'Expand sidebar'}
      />
      <div className="crm-topbar-path hidden min-w-0 items-center gap-1.5 md:flex">
        <span>Central admin</span>
        <ChevronRightIcon className="size-3.5 shrink-0" aria-hidden="true" />
      </div>
      <span className="crm-topbar-current min-w-0 truncate">{page?.label ?? 'Central admin'}</span>
      <div className="ml-auto">
        <ThemeToggle />
      </div>
    </header>
  );
}

// The session's workspace list can predate an assignment change. List the
// sites of the latest access check, using cached branding only for live IDs.
function AssignedSites() {
  const { workspaces } = useStaffSession();
  const { data, error } = useCentralSites();
  if (error) return <DropdownMenuItem disabled>Unable to load sites</DropdownMenuItem>;
  if (!data) return <DropdownMenuItem disabled>Loading sites…</DropdownMenuItem>;
  if (!data.workspaces.length)
    return <DropdownMenuItem disabled>No sites assigned</DropdownMenuItem>;
  return data.workspaces.map((site) => (
    <DropdownMenuItem key={site.id} asChild>
      <Link href={firstWorkspacePath([site])}>
        <SiteMark
          name={site.name}
          branding={workspaces.find((entry) => entry.id === site.id)?.branding ?? null}
          size="sm"
        />
        <span className="truncate">{site.name}</span>
      </Link>
    </DropdownMenuItem>
  ));
}

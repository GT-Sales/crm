'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, type ReactNode } from 'react';
import { Button, SidebarInset, SidebarProvider } from '@gt-sales/ui';

import { describeError, isRetryable } from '../lib/error-text';
import { secondStepPath } from '../lib/second-step';
import { useSiteTheme } from '../lib/site-theme';

import { AppSidebar } from './app-sidebar';
import { homeSection, navAccess, sectionAllowed } from './nav-items';
import { ProfileGate } from './profile-gate';
import { useStaffSession } from './staff-session-provider';
import { TopBar } from './top-bar';
import { AssistantPanel } from './ai/assistant-panel';
import { AssistantProvider } from './ai/assistant-provider';
import { LoadingSkeleton } from './crm/loading-skeleton';

/** The loading shape of the page a path opens: the shell's skeleton draws the same one. */
function pageShape(pathname: string | null) {
  const [, , , section, subpage] = pathname?.split('/') ?? [];
  switch (section) {
    case 'dashboard':
      return 'dashboard';
    case 'analytics':
      return 'analytics';
    case 'leads':
    case 'hiring':
      return subpage ? 'record' : 'table';
    case 'tasks':
      return 'tasks';
    case 'mail':
      return 'mail';
    // The chat is a list beside a thread, as Mail is.
    case 'chat':
      return 'mail';
    case 'automations':
      return subpage ? 'flow' : 'list';
    case 'settings':
      return subpage === undefined || subpage === 'email' || subpage === 'branding'
        ? 'form'
        : 'list';
    default:
      return 'list';
  }
}

const LEAD_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The lead the URL has open — `?lead=` beside the list, or the full lead page.
 * It is the "which lead is this about" chip's only source; a malformed value is
 * ignored rather than sent as request context.
 */
function activeLeadId(
  pathname: string,
  search: { get(name: string): string | null },
): string | undefined {
  const queried = search.get('lead');
  if (queried !== null && LEAD_ID_PATTERN.test(queried)) return queried;
  const parts = pathname.split('/');
  const routed =
    parts.length === 5 && parts[1] === 'w' && parts[3] === 'leads' ? parts[4] : undefined;
  return routed !== undefined && LEAD_ID_PATTERN.test(routed) ? routed : undefined;
}

export function ProtectedWorkspaceShell({
  children,
  workspaceSlug,
}: {
  children: ReactNode;
  workspaceSlug: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const staff = useStaffSession();
  const workspace = staff.workspaces.find((item) => item.slug === workspaceSlug);
  // The open site's accent colour (Settings → Branding) across the whole admin.
  useSiteTheme(workspace?.branding);
  // The CRM did not answer the access check (offline, a timeout, an outage):
  // that says nothing about the person's access, so it is shown here with a
  // retry instead of the "Access denied" page.
  const unreachable =
    staff.status === 'error' && isRetryable(staff.failure ?? staff.reason ?? 'internal_error');
  // A page outside this member's roles (a Hiring-only member opening Leads from
  // an old link) goes to their own first page instead of an empty screen. Ask
  // AI's own switch is left to its page.
  const access = workspace ? navAccess(workspace.slug, workspace.roles, true) : undefined;
  const section = pathname?.split('/')[3];
  const outOfReach =
    access !== undefined && section !== undefined && !sectionAllowed(section, access);
  const home = access ? homeSection(access) : undefined;

  useEffect(() => {
    if (staff.status === 'signed_out') router.replace('/login');
    if (staff.status === 'error' && !unreachable) {
      router.replace(
        staff.reason === 'mfa_required'
          ? secondStepPath
          : `/denied?reason=${staff.reason ?? 'internal_error'}`,
      );
    }
    if (staff.status === 'signed_in' && !workspace) {
      router.replace('/denied?reason=workspace_not_found');
    }
    if (outOfReach && home !== undefined) {
      router.replace(`/w/${encodeURIComponent(workspaceSlug)}/${home}`);
    }
  }, [home, outOfReach, router, staff.reason, staff.status, unreachable, workspace, workspaceSlug]);

  if (unreachable) {
    return (
      <main
        id="main-content"
        tabIndex={-1}
        className="flex flex-col items-start gap-3 p-6 outline-none"
      >
        <h1 className="text-2xl font-semibold">The CRM is not responding</h1>
        <p role="alert" className="max-w-prose text-muted-foreground">
          {describeError(staff.failure ?? staff.reason, 'check your access to this site')}
        </p>
        <div className="flex gap-2">
          <Button type="button" onClick={() => void staff.retry()}>
            Try again
          </Button>
          <Button type="button" variant="outline" onClick={() => void staff.signOut()}>
            Sign out
          </Button>
        </div>
      </main>
    );
  }

  if (staff.status === 'configuration_missing') {
    return (
      <main id="main-content" tabIndex={-1} className="p-6 outline-none">
        <h1 className="text-2xl font-semibold">Staff authentication unavailable</h1>
        <p className="mt-2 text-muted-foreground">
          This environment is missing the public Supabase Auth configuration.
        </p>
      </main>
    );
  }
  if (staff.status !== 'signed_in' || !workspace || outOfReach) {
    return (
      <main id="main-content" tabIndex={-1} className="outline-none" aria-busy="true">
        <LoadingSkeleton
          label="Checking workspace access"
          variant="workspace"
          content={pageShape(pathname)}
        />
      </main>
    );
  }

  return (
    <ProfileGate>
      <SidebarProvider>
        <AssistantProvider
          key={`${workspace.id}:${workspace.membershipId}`}
          actorIdentity={workspace.membershipId}
          workspace={workspace}
          accessToken={staff.accessToken ?? ''}
          activeLeadId={activeLeadId(pathname, searchParams)}
        >
          <AppSidebar workspace={workspace.slug} />
          <div className="crm-workspace flex min-w-0 flex-1 flex-col bg-background">
            <TopBar workspace={workspace} />
            <SidebarInset
              id="main-content"
              tabIndex={-1}
              className="crm-content flex-1 p-4 outline-none md:p-6"
            >
              {children}
            </SidebarInset>
          </div>
          <AssistantPanel />
        </AssistantProvider>
      </SidebarProvider>
    </ProfileGate>
  );
}

'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { Button, SidebarInset, SidebarProvider } from '@gt-sales/ui';
import { useStaffSession } from '../../components/staff-session-provider';
import { CentralSidebar, CentralTopBar } from '../../components/central-sidebar';
import { CentralProvider, useCentral } from '../../components/central-context';
import { ProfileGate } from '../../components/profile-gate';
import { firstWorkspacePath } from '../../lib/auth-navigation';
import { secondStepPath } from '../../lib/second-step';

export default function CentralLayout({ children }: { children: ReactNode }) {
  const staff = useStaffSession();
  const path = usePathname();
  return (
    <CentralProvider
      token={staff.status === 'signed_in' ? staff.accessToken : undefined}
      route={path}
    >
      <CentralShell path={path}>{children}</CentralShell>
    </CentralProvider>
  );
}

function CentralShell({ path, children }: { path: string; children: ReactNode }) {
  const staff = useStaffSession();
  const { result, retry } = useCentral();
  const signedOut = staff.status === 'signed_out' || staff.status === 'configuration_missing';
  const failed = staff.status === 'error' || result === 'error';
  if (result !== 'allowed') {
    return (
      <main
        id="main-content"
        tabIndex={-1}
        className="mx-auto flex min-h-[60vh] max-w-md flex-col items-start justify-center gap-4 p-6"
      >
        <h1 className="text-2xl font-semibold">Central admin</h1>
        {signedOut ? (
          <Link className="underline" href="/login">
            Sign in to continue
          </Link>
        ) : staff.status === 'error' && staff.reason === 'mfa_required' ? (
          <Link className="underline" href={secondStepPath}>
            Enter your authenticator code to continue
          </Link>
        ) : failed ? (
          <>
            <p role="alert">We couldn’t check your access. Try again.</p>
            <Button onClick={() => (staff.status === 'error' ? void staff.retry() : retry())}>
              Try again
            </Button>
          </>
        ) : result === 'denied' ? (
          <>
            <p role="alert">Your account doesn’t have central admin access.</p>
            {staff.workspaces.length > 0 && (
              <Link href={firstWorkspacePath(staff.workspaces)} className="underline">
                Return to your site
              </Link>
            )}
            <Button variant="outline" onClick={() => void staff.signOut()}>
              Sign out
            </Button>
          </>
        ) : (
          <p role="status">Checking access…</p>
        )}
      </main>
    );
  }
  return (
    <ProfileGate>
      <SidebarProvider>
        <CentralSidebar path={path} />
        <div className="crm-workspace flex min-w-0 flex-1 flex-col bg-background">
          <CentralTopBar path={path} />
          <SidebarInset
            id="main-content"
            tabIndex={-1}
            className="crm-content flex-1 p-4 outline-none md:p-6"
          >
            <div>{children}</div>
          </SidebarInset>
        </div>
      </SidebarProvider>
    </ProfileGate>
  );
}

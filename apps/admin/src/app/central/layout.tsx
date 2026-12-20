'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { Building2Icon, ChevronsUpDownIcon, LogOutIcon } from 'lucide-react';
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
  DropdownMenuItem,
} from '@gt-sales/ui';
import { useStaffSession } from '../../components/staff-session-provider';
import { useCentralAccess } from '../../components/central-access';
import { firstWorkspacePath } from '../../lib/auth-navigation';
import { SiteMark } from '../../components/site-mark';

export default function CentralLayout({ children }: { children: ReactNode }) {
  const staff = useStaffSession();
  const path = usePathname();
  const { result, retry } = useCentralAccess(
    staff.status === 'signed_in' ? staff.accessToken : undefined,
    path,
  );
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
    <div className="min-h-dvh bg-muted/25 text-foreground">
      <header className="border-b bg-background">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-3 px-4 py-4 sm:px-8">
          <Link href="/central" className="mr-auto inline-flex items-center gap-2 font-semibold">
            <Building2Icon aria-hidden className="size-5 text-primary" />
            Central admin
          </Link>
          {staff.workspaces.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline">
                  Switch site
                  <ChevronsUpDownIcon aria-hidden />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="max-w-[85vw] min-w-56">
                {staff.workspaces.map((site) => (
                  <DropdownMenuItem key={site.id} asChild>
                    <Link href={firstWorkspacePath([site])}>
                      <SiteMark name={site.name} branding={site.branding} size="sm" />
                      <span className="truncate">{site.name}</span>
                    </Link>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          <Button
            variant="ghost"
            aria-label="Sign out"
            title="Sign out"
            size="icon"
            onClick={() => void staff.signOut()}
          >
            <LogOutIcon aria-hidden />
          </Button>
        </div>
        <nav
          aria-label="Central navigation"
          className="mx-auto flex max-w-6xl gap-6 overflow-x-auto px-4 sm:px-8"
        >
          <Link
            href="/central"
            aria-current={
              path === '/central' || path.startsWith('/central/sites/') ? 'page' : undefined
            }
            className="border-b-2 border-transparent py-3 text-sm font-medium aria-[current=page]:border-primary"
          >
            Sites
          </Link>
          <Link
            href="/central/staff"
            aria-current={path === '/central/staff' ? 'page' : undefined}
            className="border-b-2 border-transparent py-3 text-sm font-medium aria-[current=page]:border-primary"
          >
            Staff
          </Link>
          <Link
            href="/central/sales"
            aria-current={path === '/central/sales' ? 'page' : undefined}
            className="border-b-2 border-transparent py-3 text-sm font-medium aria-[current=page]:border-primary"
          >
            Sales
          </Link>
          <Link
            href="/central/settings"
            aria-current={path === '/central/settings' ? 'page' : undefined}
            className="border-b-2 border-transparent py-3 text-sm font-medium aria-[current=page]:border-primary"
          >
            Settings
          </Link>
        </nav>
      </header>
      <main id="main-content" tabIndex={-1} className="mx-auto max-w-6xl px-4 py-8 sm:px-8">
        {children}
      </main>
    </div>
  );
}

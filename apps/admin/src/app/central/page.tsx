'use client';

import Link from 'next/link';
import { ArrowUpRightIcon } from 'lucide-react';
import { SiteMark } from '../../components/site-mark';
import { useStaffSession } from '../../components/staff-session-provider';
import { firstWorkspacePath } from '../../lib/auth-navigation';

export default function CentralHome() {
  const { workspaces } = useStaffSession();
  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">Your sites</h1>
      <p className="mb-6 mt-1 text-sm text-muted-foreground">
        {workspaces.length
          ? 'Choose a site to open its workspace.'
          : 'No sites are assigned to your account.'}
      </p>
      <ul className="divide-y rounded-xl border bg-background empty:hidden">
        {workspaces.map((site) => (
          <li key={site.id}>
            <Link
              href={firstWorkspacePath([site])}
              className="flex items-center gap-3 rounded-lg p-4 hover:bg-muted focus-visible:outline-2"
            >
              <SiteMark name={site.name} branding={site.branding} />
              <div className="min-w-0 grow">
                <div className="truncate font-medium">{site.name}</div>
                <div className="text-sm text-muted-foreground">{site.roles.join(', ')}</div>
              </div>
              <ArrowUpRightIcon className="size-4 text-muted-foreground" aria-hidden />
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}

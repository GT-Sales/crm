'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Leaderboard } from './performance';
import { Goals } from './goals';
import { useMemo } from 'react';

import { dailyReportsClient } from '../../lib/api';
import { useStaffSession } from '../staff-session-provider';
import { MyReports } from './my-reports';
import { TeamReports } from './team-reports';

export function ReportingScreen({ workspaceSlug }: { workspaceSlug: string }) {
  const tab = useSearchParams().get('tab');
  const staff = useStaffSession();
  const token = staff.accessToken;
  const workspace = staff.workspaces.find(({ slug }) => slug === workspaceSlug);
  const api = useMemo(() => (token ? dailyReportsClient(token) : null), [token]);
  if (!api || !workspace) return null;

  const props = { api, workspaceId: workspace.id, workspaceSlug };

  const owner = workspace.roles.includes('owner');
  const manage = owner || workspace.roles.includes('manager');
  if (!manage && !workspace.roles.includes('leads')) return null;
  const tabs = [
    ['daily', owner ? 'Team reports' : 'My reports'],
    ...(manage ? [['goals', 'Goals']] : []),
    ['leaderboard', 'Leaderboard'],
    ...(owner ? [['settings', 'Commission settings']] : []),
  ] as const;
  const active = tabs.some(([key]) => key === tab) ? tab : 'daily';
  return (
    <>
      <nav
        aria-label="Reporting"
        className="flex shrink-0 gap-1 overflow-x-auto border-b px-4 py-2"
      >
        {tabs.map(([key, label]) => (
          <Link
            key={key}
            href={'/w/' + encodeURIComponent(workspaceSlug) + '/reporting?tab=' + key}
            aria-current={active === key ? 'page' : undefined}
            className="whitespace-nowrap rounded-md px-3 py-1.5 text-sm font-medium text-muted-foreground hover:bg-muted aria-[current=page]:bg-muted aria-[current=page]:text-foreground"
          >
            {label}
          </Link>
        ))}
      </nav>
      <div key={workspace.id + String(active) + String(owner)}>
        {active === 'leaderboard' ? (
          <Leaderboard {...props} />
        ) : manage && (active === 'goals' || active === 'settings') ? (
          <Goals {...props} owner={owner} settings={active === 'settings'} />
        ) : owner ? (
          <TeamReports {...props} />
        ) : (
          <MyReports {...props} />
        )}
      </div>
    </>
  );
}

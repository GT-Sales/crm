'use client';

import { useMemo } from 'react';

import { dailyReportsClient } from '../../lib/api';
import { useStaffSession } from '../staff-session-provider';
import { MyReports } from './my-reports';
import { TeamReports } from './team-reports';

export function ReportingScreen({ workspaceSlug }: { workspaceSlug: string }) {
  const staff = useStaffSession();
  const token = staff.accessToken;
  const workspace = staff.workspaces.find(({ slug }) => slug === workspaceSlug);
  const api = useMemo(() => (token ? dailyReportsClient(token) : null), [token]);
  if (!api || !workspace) return null;

  const props = { api, workspaceId: workspace.id, workspaceSlug };
  if (workspace.roles.includes('owner')) return <TeamReports key={workspace.id} {...props} />;
  if (workspace.roles.includes('manager') || workspace.roles.includes('leads')) {
    return <MyReports key={workspace.id} {...props} />;
  }
  return (
    <main className="p-6 text-sm text-muted-foreground">
      Your role does not have access to reporting.
    </main>
  );
}

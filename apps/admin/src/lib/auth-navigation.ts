'use client';

import type { StaffWorkspace } from '@gt-sales/contracts';

import { homeSection, navAccess } from '../components/nav-items';

import { getStaffAuth } from './supabase-auth';
import { getStaffWorkspaces } from './api';

export function firstWorkspacePath(workspaces: readonly StaffWorkspace[]): string {
  const first = workspaces[0];
  if (!first) return '/denied?reason=membership_missing';
  // A Hiring-only member starts on Hiring, everyone else on the dashboard.
  return `/w/${first.slug}/${homeSection(navAccess(first.slug, first.roles, true))}`;
}

/**
 * Where a staff member lands after signing in: the dashboard of their first
 * site (its follow-ups due first, as in Get Canada Sim's admin), or the
 * denial page when no active membership exists. Owner decision
 * (25 Oct 2026): no authenticator-code step, so sign-in is the only gate.
 */
export async function destinationAfterPrimarySignIn(session: {
  access_token: string;
  refresh_token: string;
}): Promise<string> {
  const { workspaces } = await getStaffWorkspaces(session.access_token);
  // The backend claims valid invitations for the verified email in this lookup.
  // Never publish a session to other tabs before the lookup succeeds.
  if (workspaces.length) {
    const { data, error } = await getStaffAuth().setSession({
      access_token: session.access_token,
      refresh_token: session.refresh_token,
    });
    if (error || !data.session) throw new Error('Unable to start staff session.');
  }
  return firstWorkspacePath(workspaces);
}

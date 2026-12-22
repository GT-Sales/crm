'use client';

import type { StaffWorkspace } from '@gt-sales/contracts';

import { homeSection, navAccess } from '../components/nav-items';

import { secondStepPath, secondStepRequired } from './second-step';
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
 * denial page when no active membership exists. When the CRM asks for the
 * authenticator code first (owner decision, 22 Dec 2026), the session is kept,
 * useless to the CRM until then, and the code page comes next.
 */
export async function destinationAfterPrimarySignIn(session: {
  access_token: string;
  refresh_token: string;
}): Promise<string> {
  let workspaces: readonly StaffWorkspace[];
  try {
    ({ workspaces } = await getStaffWorkspaces(session.access_token));
  } catch (error) {
    if (!secondStepRequired(error)) throw error;
    await adoptSession(session);
    return secondStepPath;
  }
  // The backend claims valid invitations for the verified email in this lookup.
  // Never publish a session to other tabs before the lookup succeeds.
  if (workspaces.length) await adoptSession(session);
  return firstWorkspacePath(workspaces);
}

async function adoptSession(session: {
  access_token: string;
  refresh_token: string;
}): Promise<void> {
  const { data, error } = await getStaffAuth().setSession({
    access_token: session.access_token,
    refresh_token: session.refresh_token,
  });
  if (error || !data.session) throw new Error('Unable to start staff session.');
}

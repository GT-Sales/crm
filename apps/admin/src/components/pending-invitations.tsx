'use client';

import { useEffect, useMemo, useState } from 'react';
import type { PendingInvitation } from '@gt-sales/contracts';
import { Badge, Button } from '@gt-sales/ui';
import { Mail, RotateCw, X } from 'lucide-react';

import { listInvitations, resendInvitation, revokeStaff } from '../lib/api';
import { describeError } from '../lib/error-text';
import { mayManagePerson, ROLE_LABELS, rolesToGive } from '../lib/people';
import { toastPromise } from '../lib/toast';
import { useResource } from '../lib/use-resource';
import { useStaffSession } from './staff-session-provider';
import { Badge as CleanBadge } from './affect/badge-clean';

/** Fired by the invite form after sending, so the list shows the new invitations. */
export const INVITATIONS_CHANGED_EVENT = 'gt-sales:staff-invitations-changed';

const dateFormat = new Intl.DateTimeFormat('en-CA', { dateStyle: 'medium' });

/**
 * Invitations sent but not yet accepted, for owners and managers (it shows
 * email addresses; a manager can change only agents' invitations): when each
 * was sent and when it expires, with Resend (a new email, same expiry) and
 * Revoke.
 */
export function PendingInvitations({ workspaceSlug }: { workspaceSlug: string }) {
  const staff = useStaffSession();
  const workspace = staff.workspaces.find((item) => item.slug === workspaceSlug);
  const canInvite = rolesToGive(workspace?.roles).length > 0;
  const { accessToken } = staff;
  const workspaceId = workspace?.id;
  const load = useMemo(
    () =>
      canInvite && accessToken && workspaceId
        ? () => listInvitations(accessToken, workspaceId)
        : undefined,
    [canInvite, accessToken, workspaceId],
  );
  const pending = useResource(load);
  const { reload } = pending;
  const [busyId, setBusyId] = useState<string>();

  useEffect(() => {
    const refresh = () => void reload();
    window.addEventListener(INVITATIONS_CHANGED_EVENT, refresh);
    return () => window.removeEventListener(INVITATIONS_CHANGED_EVENT, refresh);
  }, [reload]);

  if (!canInvite) return null;
  const invitations = pending.data?.invitations ?? [];

  async function resend(invitation: PendingInvitation) {
    if (!accessToken || !workspaceId) return;
    setBusyId(invitation.membershipId);
    try {
      await toastPromise(resendInvitation(accessToken, workspaceId, invitation.membershipId), {
        loading: `Sending the invitation to ${invitation.email} again…`,
        success: `Invitation sent again to ${invitation.email}.`,
        error: (error) => describeError(error, 'send the invitation again'),
      });
    } catch {
      // The toast says why.
    } finally {
      setBusyId(undefined);
    }
  }

  async function revoke(invitation: PendingInvitation) {
    if (!accessToken || !workspaceId) return;
    setBusyId(invitation.membershipId);
    try {
      await toastPromise(revokeStaff(accessToken, workspaceId, invitation.membershipId), {
        loading: `Revoking the invitation for ${invitation.email}…`,
        success: `The invitation for ${invitation.email} no longer works.`,
        error: (error) => describeError(error, 'revoke the invitation'),
      });
      pending.mutate((current) => ({
        ...current,
        invitations: current.invitations.filter(
          (entry) => entry.membershipId !== invitation.membershipId,
        ),
      }));
    } catch {
      // The toast says why.
    } finally {
      setBusyId(undefined);
    }
  }

  return (
    <section
      aria-labelledby="pending-invitations-heading"
      className="crm-settings-surface overflow-hidden rounded-xl border"
    >
      <div className="crm-settings-section-header flex items-center justify-between gap-3 border-b px-4 py-3">
        <h2 id="pending-invitations-heading" className="text-sm font-semibold">
          Pending invitations
        </h2>
        {pending.data ? <CleanBadge count={invitations.length} /> : null}
      </div>
      {pending.error ? (
        <p role="status" className="px-4 py-3 text-sm text-destructive">
          {describeError(pending.failure, 'load the pending invitations')}
        </p>
      ) : invitations.length === 0 ? (
        <p className="px-4 py-3 text-sm text-muted-foreground">
          {pending.loading ? 'Loading…' : 'No invitations waiting.'}
        </p>
      ) : (
        <ul className="flex flex-col divide-y">
          {invitations.map((invitation) => (
            <li
              key={invitation.membershipId}
              className="flex flex-wrap items-center justify-between gap-3 p-3"
            >
              <div className="flex min-w-0 flex-col gap-1">
                <span className="inline-flex items-center gap-1.5 truncate font-medium">
                  <Mail className="size-4 shrink-0" aria-hidden />
                  {invitation.email}
                </span>
                <span className="text-xs text-muted-foreground">
                  Sent {dateFormat.format(new Date(invitation.invitedAt))} · Expires{' '}
                  {dateFormat.format(new Date(invitation.expiresAt))}
                </span>
                <span className="flex flex-wrap gap-1">
                  {invitation.roles.map((role) => (
                    <Badge key={role} variant="secondary">
                      {ROLE_LABELS[role]}
                    </Badge>
                  ))}
                </span>
              </div>
              {mayManagePerson(workspace?.roles, invitation.roles) ? (
                <div className="flex gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={busyId !== undefined}
                    onClick={() => void resend(invitation)}
                    aria-label={`Resend invitation to ${invitation.email}`}
                  >
                    <RotateCw className="size-4" aria-hidden />
                    Resend
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={busyId !== undefined}
                    onClick={() => void revoke(invitation)}
                    aria-label={`Revoke invitation to ${invitation.email}`}
                  >
                    <X className="size-4" aria-hidden />
                    Revoke
                  </Button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

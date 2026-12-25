'use client';

import { useMemo, useState } from 'react';
import type { AssignableMember } from '@gt-sales/contracts';
import { assignableStaffRoleNames, type AssignableStaffRoleName } from '@gt-sales/types';
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
} from '@gt-sales/ui';
import { Search, ShieldCheck } from 'lucide-react';

import { listWorkspaceMembers, revokeStaff, setMemberRoles } from '../lib/api';
import { currentRole, mayManagePerson, memberName, ROLE_LABELS } from '../lib/people';
import { describeError } from '../lib/error-text';
import { useResource } from '../lib/use-resource';
import { RoleChoice } from './role-choice';
import { useStaffSession } from './staff-session-provider';
import { LoadingSkeleton } from './crm/loading-skeleton';
import { toastPromise } from '../lib/toast';

function memberInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'TM';
  if (parts.length === 1) return (parts[0]?.slice(0, 2) ?? 'TM').toUpperCase();
  return `${parts[0]?.[0] ?? ''}${parts[parts.length - 1]?.[0] ?? ''}`.toUpperCase();
}

/**
 * Who works on this site: each active member under the name they chose, with
 * their roles, so the owner can see who has not set a name yet. Names only,
 * never emails: every role can read this list. The owner can also remove
 * someone's access or change their role ("Edit access"), and a manager can
 * remove agents; the backend refuses both on yourself, so neither is offered
 * there, and past work stays on the leads.
 */
export function TeamList({ workspaceSlug }: { workspaceSlug: string }) {
  const staff = useStaffSession();
  const workspace = staff.workspaces.find((item) => item.slug === workspaceSlug);
  const isOwner = workspace?.roles.includes('owner') ?? false;
  const { accessToken } = staff;
  const workspaceId = workspace?.id;
  const load = useMemo(
    () =>
      accessToken && workspaceId ? () => listWorkspaceMembers(accessToken, workspaceId) : undefined,
    [accessToken, workspaceId],
  );
  const team = useResource(load);
  const [removeTarget, setRemoveTarget] = useState<AssignableMember>();
  const [editTarget, setEditTarget] = useState<AssignableMember>();
  const [editRole, setEditRole] = useState<AssignableStaffRoleName>();
  const [busy, setBusy] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState<'all' | AssignableStaffRoleName>('all');

  async function remove(member: AssignableMember) {
    if (!accessToken || !workspaceId) return;
    setBusy(true);
    try {
      await toastPromise(revokeStaff(accessToken, workspaceId, member.membershipId), {
        loading: `Removing ${memberName(member)}…`,
        success: `${memberName(member)} no longer has access to this site.`,
        error: (error) =>
          `${memberName(member)} still has access. ${describeError(error, 'remove them from the site')}`,
      });
      team.mutate((current) => ({
        ...current,
        members: current.members.filter((entry) => entry.membershipId !== member.membershipId),
      }));
    } catch {
      // The toast says why they still have access.
    } finally {
      setBusy(false);
    }
  }

  function openEdit(member: AssignableMember) {
    setEditTarget(member);
    setEditRole(currentRole(member.roles));
  }

  async function saveRole(member: AssignableMember, role: AssignableStaffRoleName) {
    if (!accessToken || !workspaceId) return;
    setBusy(true);
    try {
      await toastPromise(setMemberRoles(accessToken, workspaceId, member.membershipId, [role]), {
        loading: `Saving ${memberName(member)}'s access…`,
        success: `${memberName(member)} now has the ${ROLE_LABELS[role]} role.`,
        error: (error) =>
          `${memberName(member)}'s access did not change. ${describeError(error, 'change their role')}`,
      });
      team.mutate((current) => ({
        ...current,
        members: current.members.map((entry) =>
          entry.membershipId === member.membershipId ? { ...entry, roles: [role] } : entry,
        ),
      }));
    } catch {
      // The toast says why their access did not change.
    } finally {
      setBusy(false);
    }
  }

  const filteredMembers = useMemo(() => {
    const members = team.data?.members ?? [];
    const normalizedSearch = searchQuery.trim().toLowerCase();
    return members.filter((member) => {
      if (roleFilter !== 'all' && !member.roles.includes(roleFilter)) return false;
      if (!normalizedSearch) return true;
      const name = memberName(member).toLowerCase();
      const roleLabels = member.roles
        .map((role) => ROLE_LABELS[role])
        .join(', ')
        .toLowerCase();
      return name.includes(normalizedSearch) || roleLabels.includes(normalizedSearch);
    });
  }, [team.data?.members, searchQuery, roleFilter]);

  return (
    <section aria-labelledby="team-heading" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="team-heading" className="text-sm font-semibold text-foreground">
          Team Members
        </h2>
      </div>

      <div className="flex flex-wrap items-center gap-2.5">
        <div className="relative min-w-[180px] flex-1">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            type="search"
            aria-label="Filter team members"
            placeholder="Search members"
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            className="pl-9"
          />
        </div>
        <select
          aria-label="Filter by role"
          value={roleFilter}
          onChange={(event) => {
            const value = event.target.value;
            const matched = assignableStaffRoleNames.find((role) => role === value);
            setRoleFilter(matched ?? 'all');
          }}
          className="h-9 rounded-md border border-input bg-background px-3 text-xs font-medium text-foreground shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <option value="all">All Team Roles</option>
          {assignableStaffRoleNames.map((role) => (
            <option key={role} value={role}>
              {ROLE_LABELS[role]}
            </option>
          ))}
        </select>
      </div>

      {team.error ? (
        <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">
          {describeError(team.failure, 'load the team')}
        </p>
      ) : !team.data ? (
        <LoadingSkeleton label="Loading the team…" variant="list" />
      ) : (
        <div className="crm-settings-surface overflow-hidden rounded-xl border border-border/80 bg-card/30">
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 border-b border-border/70 bg-muted/20 px-4 py-2.5 text-xs font-medium text-muted-foreground @min-[640px]/settings:grid-cols-[minmax(0,1.4fr)_minmax(85px,1fr)_66px_176px]">
            <span>Members ({filteredMembers.length})</span>
            <span className="hidden @min-[640px]/settings:block">Role</span>
            <span className="hidden @min-[640px]/settings:block">Status</span>
            <span className="text-right">Access</span>
          </div>

          <ul aria-label="Team" className="divide-y divide-border/70">
            {filteredMembers.map((member) => {
              const name = memberName(member);
              return (
                <li
                  key={member.membershipId}
                  className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 px-4 py-3 text-sm transition-colors hover:bg-muted/20 @min-[640px]/settings:gap-y-0 @min-[640px]/settings:grid-cols-[minmax(0,1.4fr)_minmax(85px,1fr)_66px_176px]"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <div
                      aria-hidden="true"
                      className="flex size-9 shrink-0 items-center justify-center rounded-full border border-border/70 bg-muted/50 text-xs font-semibold text-foreground"
                    >
                      {memberInitials(name)}
                    </div>
                    <div className="flex min-w-0 flex-col">
                      <span className="flex flex-wrap items-center gap-2 font-medium text-foreground">
                        <span className="truncate">{name}</span>
                        {member.isSelf ? (
                          <Badge variant="outline" className="px-1.5 py-0 text-[11px] font-normal">
                            You
                          </Badge>
                        ) : null}
                      </span>
                      {member.isSelf && staff.email ? (
                        <span className="truncate text-xs text-muted-foreground">
                          {staff.email}
                        </span>
                      ) : null}
                    </div>
                  </div>

                  <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs text-muted-foreground @max-[640px]/settings:col-start-1 @max-[640px]/settings:pl-12 @min-[640px]/settings:block">
                    {member.roles.map((role, index) => (
                      <span key={role}>
                        {index > 0 ? (
                          <span className="@max-[640px]/settings:hidden">, </span>
                        ) : null}
                        <span className="@max-[640px]/settings:inline-block @max-[640px]/settings:rounded-md @max-[640px]/settings:border @max-[640px]/settings:border-border/70 @max-[640px]/settings:bg-muted/40 @max-[640px]/settings:px-2 @max-[640px]/settings:py-0.5 @max-[640px]/settings:text-foreground">
                          {ROLE_LABELS[role]}
                        </span>
                      </span>
                    ))}
                  </div>

                  <div className="hidden items-center gap-1.5 text-xs text-muted-foreground @min-[640px]/settings:flex">
                    <ShieldCheck className="size-4 text-muted-foreground" aria-hidden="true" />
                    <span>Active</span>
                  </div>

                  <div className="flex items-center justify-end gap-2 @max-[640px]/settings:col-start-2 @max-[640px]/settings:row-span-2 @max-[640px]/settings:row-start-1">
                    {!member.isSelf && mayManagePerson(workspace?.roles, member.roles) ? (
                      <>
                        {isOwner ? (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={busy}
                            aria-label={`Edit access for ${name}`}
                            onClick={() => openEdit(member)}
                          >
                            Edit access
                          </Button>
                        ) : null}
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={busy}
                          aria-label={`Remove ${name}`}
                          onClick={() => setRemoveTarget(member)}
                        >
                          Remove
                        </Button>
                      </>
                    ) : (
                      <span className="text-xs text-muted-foreground">
                        {member.roles.includes('owner') ? 'Full access' : 'Role access'}
                      </span>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <Dialog
        open={editTarget !== undefined}
        onOpenChange={(open) => {
          if (!open) setEditTarget(undefined);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Edit access</DialogTitle>
            <DialogDescription>
              Choose what {editTarget ? memberName(editTarget) : 'this person'} can do on this site.
              The change applies at their next request.
            </DialogDescription>
          </DialogHeader>
          <RoleChoice legend="Role" value={editRole} disabled={busy} onChange={setEditRole} />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setEditTarget(undefined)}>
              Close
            </Button>
            <Button
              type="button"
              disabled={busy || editRole === undefined}
              onClick={async () => {
                if (!editTarget || !editRole) return;
                const target = editTarget;
                setEditTarget(undefined);
                await saveRole(target, editRole);
              }}
            >
              Save access
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={removeTarget !== undefined}
        onOpenChange={(open) => {
          if (!open) setRemoveTarget(undefined);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Remove access</DialogTitle>
            <DialogDescription>
              {removeTarget ? memberName(removeTarget) : 'This person'} will lose access to this
              site at their next request. Their notes, tasks and changes stay on the leads. To give
              access back, invite them again.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setRemoveTarget(undefined)}>
              Close
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={busy}
              onClick={async () => {
                if (!removeTarget) return;
                const target = removeTarget;
                setRemoveTarget(undefined);
                await remove(target);
              }}
            >
              Remove access
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}

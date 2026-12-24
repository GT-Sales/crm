'use client';

import { useState } from 'react';
import type { AssignableMember, StaffWorkspace } from '@gt-sales/contracts';
import type { AssignableStaffRoleName } from '@gt-sales/types';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
} from '@gt-sales/ui';

import { centralInvite, revokeStaff, setMemberRoles } from '../lib/api';
import { describeError } from '../lib/error-text';
import { currentRole } from '../lib/people';
import { toastPromise } from '../lib/toast';
import { RoleChoice } from './role-choice';

/** The answers that mean the site is in the email. */
export const INVITED: ReadonlySet<string> = new Set(['invited', 'resent']);

export interface Person {
  actorId: string;
  name: string;
  isSelf: boolean;
  access: { site: StaffWorkspace; member: AssignableMember }[];
}

/**
 * One address invited to any number of sites with the same role. `name` is set
 * when it is someone already on another site: their address is not shown to
 * anyone, so it is typed here too.
 */
export function InvitePersonDialog({
  sites,
  name,
  token,
  onClose,
  onChanged,
}: {
  sites: readonly StaffWorkspace[];
  name: string | undefined;
  token: string;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [email, setEmail] = useState('');
  const [chosen, setChosen] = useState<string[]>(
    sites.length === 1 ? sites.map((site) => site.id) : [],
  );
  const [role, setRole] = useState<AssignableStaffRoleName>('leads');
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<readonly string[]>([]);

  async function submit() {
    const address = email.trim().toLowerCase();
    setBusy(true);
    setProblems([]);
    try {
      const { sites: results } = await centralInvite(token, {
        email: address,
        roles: [role],
        workspaceIds: chosen,
      });
      onChanged();
      const refused = results.filter(({ outcome }) => !INVITED.has(outcome));
      if (refused.length === 0) {
        onClose();
        return;
      }
      // Sites that went through leave the choice, so a retry repeats only the rest.
      setChosen(refused.map((entry) => entry.workspaceId));
      setProblems(
        refused.map(({ workspaceId, outcome }) => {
          const site = sites.find((entry) => entry.id === workspaceId)?.name ?? 'One site';
          return outcome === 'conflict'
            ? `${site}: this person already has access or an invite with another role.`
            : `${site}: only an owner of this site can invite people.`;
        }),
      );
    } catch (error) {
      setProblems([`Nobody was invited. ${describeError(error, 'send the invite')}`]);
    }
    setBusy(false);
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{name ? `Add ${name} to another site` : 'Invite person'}</DialogTitle>
          <DialogDescription>
            {name ? 'Use the email they sign in with. ' : null}They get one email with one link that
            works for every site you tick. It works for 14 days.
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-5"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="central-invite-email">Email</Label>
            <Input
              id="central-invite-email"
              type="email"
              required
              maxLength={254}
              disabled={busy}
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </div>
          <fieldset disabled={busy} className="flex flex-col gap-2">
            <legend className="mb-2 text-sm font-medium">Sites</legend>
            {sites.map((site) => (
              <label key={site.id} className="flex cursor-pointer items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="size-4 accent-primary"
                  checked={chosen.includes(site.id)}
                  onChange={() =>
                    setChosen((current) =>
                      current.includes(site.id)
                        ? current.filter((id) => id !== site.id)
                        : [...current, site.id],
                    )
                  }
                />
                {site.name}
              </label>
            ))}
          </fieldset>
          <RoleChoice
            legend="Role on these sites"
            value={role}
            disabled={busy}
            onChange={setRole}
          />
          {problems.length ? (
            <ul role="alert" className="flex flex-col gap-1 text-sm text-destructive">
              {problems.map((text) => (
                <li key={text}>{text}</li>
              ))}
            </ul>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
              Close
            </Button>
            <Button type="submit" disabled={busy || !chosen.length}>
              {busy ? 'Sending…' : 'Send invite'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** One person's role on every site, each saved or removed on its own. */
export function ManagePersonDialog({
  person,
  token,
  onClose,
  onChanged,
  onAddSite,
}: {
  person: Person;
  token: string;
  onClose: () => void;
  onChanged: () => void;
  /** Absent when the person is already on every site. */
  onAddSite: (() => void) | undefined;
}) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{person.name}</DialogTitle>
          <DialogDescription>
            Changes apply the next time they do something on the site.
          </DialogDescription>
        </DialogHeader>
        {person.access.map(({ site, member }) => (
          <SiteAccess
            key={member.membershipId}
            person={person.name}
            site={site}
            member={member}
            token={token}
            onChanged={onChanged}
          />
        ))}
        <DialogFooter>
          {onAddSite ? (
            <Button variant="outline" onClick={onAddSite}>
              Add to another site
            </Button>
          ) : null}
          <Button onClick={onClose}>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SiteAccess({
  person,
  site,
  member,
  token,
  onChanged,
}: {
  person: string;
  site: StaffWorkspace;
  member: AssignableMember;
  token: string;
  onChanged: () => void;
}) {
  const [role, setRole] = useState(currentRole(member.roles));
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  async function run(work: Promise<unknown>, success: string, doing: string) {
    setBusy(true);
    try {
      await toastPromise(work, {
        loading: 'Saving…',
        success,
        error: (error) => `Nothing changed. ${describeError(error, doing)}`,
      });
      onChanged();
    } catch {
      // The toast says why.
    } finally {
      setBusy(false);
      setConfirming(false);
    }
  }

  return (
    <section aria-label={site.name} className="flex flex-col gap-3 rounded-lg border p-4">
      <RoleChoice
        legend={site.name}
        value={role}
        disabled={busy || confirming}
        onChange={setRole}
      />
      {confirming ? (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="min-w-40 flex-1">Remove {person} from this site?</span>
          <Button
            variant="destructive"
            size="sm"
            disabled={busy}
            onClick={() =>
              void run(
                revokeStaff(token, site.id, member.membershipId),
                `${person} no longer has access to ${site.name}.`,
                'remove them from the site',
              )
            }
          >
            Remove access
          </Button>
          <Button variant="outline" size="sm" disabled={busy} onClick={() => setConfirming(false)}>
            Keep access
          </Button>
        </div>
      ) : (
        <div className="flex gap-2">
          <Button
            size="sm"
            disabled={busy || !role || (member.roles.length === 1 && member.roles[0] === role)}
            onClick={() =>
              role &&
              void run(
                setMemberRoles(token, site.id, member.membershipId, [role]),
                `${person}’s role on ${site.name} was saved.`,
                'change their role',
              )
            }
          >
            Save role
          </Button>
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => setConfirming(true)}>
            Remove
          </Button>
        </div>
      )}
    </section>
  );
}

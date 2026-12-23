'use client';

import { useState } from 'react';
import type { AssignableMember, StaffWorkspace } from '@gt-sales/contracts';
import { staffRoleNames, type StaffRoleName } from '@gt-sales/types';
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

import { BackendError, centralStaff, revokeStaff, setMemberRoles } from '../lib/api';
import { describeError } from '../lib/error-text';
import { ROLE_LABELS } from '../lib/people';
import { toastPromise } from '../lib/toast';

export interface Person {
  actorId: string;
  name: string;
  isSelf: boolean;
  access: { site: StaffWorkspace; member: AssignableMember }[];
}

function RoleChoices({
  legend,
  roles,
  disabled,
  onChange,
}: {
  legend: string;
  roles: readonly StaffRoleName[];
  disabled: boolean;
  onChange: (roles: StaffRoleName[]) => void;
}) {
  return (
    <fieldset disabled={disabled} className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      <legend className="mb-2 text-sm font-medium">{legend}</legend>
      {staffRoleNames.map((role) => (
        <label key={role} className="flex cursor-pointer items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="size-4 accent-primary"
            checked={roles.includes(role)}
            onChange={() =>
              onChange(
                staffRoleNames.filter((name) =>
                  name === role ? !roles.includes(role) : roles.includes(name),
                ),
              )
            }
          />
          {ROLE_LABELS[role]}
        </label>
      ))}
    </fieldset>
  );
}

const sameRoles = (a: readonly StaffRoleName[], b: readonly StaffRoleName[]) =>
  a.length === b.length && a.every((role) => b.includes(role));

/**
 * One address invited to any number of sites with the same roles. `name` is set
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
  const [chosen, setChosen] = useState<readonly string[]>(
    sites.length === 1 ? sites.map((site) => site.id) : [],
  );
  const [roles, setRoles] = useState<StaffRoleName[]>(['viewer']);
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<readonly string[]>([]);

  async function submit() {
    const address = email.trim().toLowerCase();
    setBusy(true);
    setProblems([]);
    const failed: { id: string; text: string }[] = [];
    // One site at a time: each is its own invitation, and one refusal must not stop the rest.
    for (const site of sites.filter((entry) => chosen.includes(entry.id))) {
      try {
        await centralStaff(token, {
          operation: 'invite',
          workspaceId: site.id,
          email: address,
          roles,
        });
      } catch (error) {
        failed.push({
          id: site.id,
          text:
            error instanceof BackendError && error.status === 409
              ? `${site.name}: this person already has access or an invite with other roles.`
              : `${site.name}: ${describeError(error, 'send the invite')}`,
        });
      }
    }
    onChanged();
    if (failed.length === 0) {
      onClose();
      return;
    }
    // Sites that went through leave the choice, so a retry repeats only the rest.
    setChosen(failed.map((entry) => entry.id));
    setProblems(failed.map((entry) => entry.text));
    setBusy(false);
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{name ? `Add ${name} to another site` : 'Invite person'}</DialogTitle>
          <DialogDescription>
            {name ? 'Use the email they sign in with. ' : null}They get one email per site with a
            link to join. It works for 14 days.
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
          <RoleChoices
            legend="Roles on these sites"
            roles={roles}
            disabled={busy}
            onChange={setRoles}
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
            <Button type="submit" disabled={busy || !chosen.length || !roles.length}>
              {busy ? 'Sending…' : 'Send invite'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** One person's roles on every site, each saved or removed on its own. */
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
  const [roles, setRoles] = useState<StaffRoleName[]>([...member.roles]);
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
      <RoleChoices
        legend={site.name}
        roles={roles}
        disabled={busy || confirming}
        onChange={setRoles}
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
            disabled={busy || !roles.length || sameRoles(roles, member.roles)}
            onClick={() =>
              void run(
                setMemberRoles(token, site.id, member.membershipId, roles),
                `${person}’s roles on ${site.name} were saved.`,
                'change their roles',
              )
            }
          >
            Save roles
          </Button>
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => setConfirming(true)}>
            Remove
          </Button>
        </div>
      )}
    </section>
  );
}

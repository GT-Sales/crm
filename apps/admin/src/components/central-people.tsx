'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { UserPlusIcon } from 'lucide-react';
import type {
  AssignableMember,
  CentralPeopleResponse,
  CentralPeopleSite,
  StaffWorkspace,
} from '@gt-sales/contracts';
import { assignableStaffRoleNames } from '@gt-sales/types';
import {
  Badge,
  Button,
  Input,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@gt-sales/ui';

import { CentralHeading, CentralTable } from './central-ui';
import { centralInvite, centralPeople, resendInvitation, revokeStaff } from '../lib/api';
import { describeError } from '../lib/error-text';
import { currentRole, memberName, ROLE_LABELS } from '../lib/people';
import { toastPromise } from '../lib/toast';
import {
  INVITED,
  InvitePersonDialog,
  ManagePersonDialog,
  type Person,
} from './central-people-dialogs';
import { useCentralResource, type CentralAnswers } from './central-context';
import { useCentralSites } from './central-sites';
import { LoadingSkeleton } from './crm/loading-skeleton';
import { SiteMark } from './site-mark';
import { StaffAvatar } from './staff-photos';
import { useStaffSession } from './staff-session-provider';

/** Says which sites a repeated invite did not reach, in words for the toast. */
class NotSentError extends Error {}

export const peopleAnswers: CentralAnswers<CentralPeopleResponse> = new WeakMap();
const dateFormat = new Intl.DateTimeFormat('en-CA', { dateStyle: 'medium' });

type Invite = CentralPeopleSite['invitations'][number];

/** One address's invitations with the same role and state, on one or more sites. */
interface Invitation {
  key: string;
  email: string;
  roles: Invite['roles'];
  expired: boolean;
  /** The first of them to expire. */
  expiresAt: string;
  sites: { site: StaffWorkspace; membershipId: string }[];
}

/** Invitations as they were sent: one row for each person, not one for each site. */
export function invitationsOf(
  entries: { site: StaffWorkspace; invitations: Invite[] }[],
): Invitation[] {
  const groups = new Map<string, Invitation>();
  const newest = entries
    .flatMap(({ site, invitations }) => invitations.map((invite) => ({ site, invite })))
    .sort((a, b) => b.invite.invitedAt.localeCompare(a.invite.invitedAt));
  for (const { site, invite } of newest) {
    const { email, roles, expired, expiresAt, membershipId } = invite;
    const key = [email, [...roles].sort().join('+'), expired].join(' ');
    const group = groups.get(key) ?? { key, email, roles, expired, expiresAt, sites: [] };
    if (expiresAt < group.expiresAt) group.expiresAt = expiresAt;
    group.sites.push({ site, membershipId });
    groups.set(key, group);
  }
  return [...groups.values()];
}

/** Each person once, by account, with every site they are active on. */
export function peopleOf(
  entries: { site: StaffWorkspace; members: AssignableMember[] }[],
): Person[] {
  const people = new Map<string, Person>();
  for (const { site, members } of entries)
    for (const member of members) {
      const person = people.get(member.actorId) ?? {
        actorId: member.actorId,
        name: memberName(member),
        isSelf: member.isSelf,
        access: [],
      };
      // A name chosen on any site beats "Unnamed viewer" from another.
      if (member.displayName) person.name = member.displayName;
      person.access.push({ site, member });
      people.set(member.actorId, person);
    }
  return [...people.values()].sort((a, b) => a.name.localeCompare(b.name));
}

const TABS = [
  { id: 'people', href: '/central/staff', label: 'People' },
  { id: 'activity', href: '/central/staff/activity', label: 'Staff activity' },
] as const;

/** The two pages of the People section. */
export function PeopleTabs({ current }: { current: (typeof TABS)[number]['id'] }) {
  return (
    <nav aria-label="People pages" className="flex gap-5 border-b text-sm">
      {TABS.map((tab) => (
        <Link
          key={tab.id}
          href={tab.href}
          aria-current={tab.id === current ? 'page' : undefined}
          className={
            tab.id === current
              ? '-mb-px border-b-2 border-primary pb-2 font-medium'
              : '-mb-px border-b-2 border-transparent pb-2 text-muted-foreground hover:text-foreground'
          }
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}

export function CentralPeople() {
  const { accessToken, workspaces } = useStaffSession();
  const sites = useCentralSites().data?.workspaces;
  const load = useMemo(
    () => (accessToken ? () => centralPeople(accessToken) : undefined),
    [accessToken],
  );
  const { data, error, reload } = useCentralResource(peopleAnswers, 'people', load);
  const [search, setSearch] = useState('');
  const [siteId, setSiteId] = useState('');
  const [role, setRole] = useState('');
  const [inviting, setInviting] = useState<{ person?: Person }>();
  const [managedId, setManagedId] = useState<string>();
  const [cancelId, setCancelId] = useState<string>();
  const [busyId, setBusyId] = useState<string>();

  if (error && !data)
    return (
      <div role="alert" className="flex flex-wrap items-center gap-3">
        Couldn’t load the people on your sites.
        <Button variant="outline" onClick={() => void reload()}>
          Try again
        </Button>
      </div>
    );
  if (!data || !sites || !accessToken)
    return <LoadingSkeleton label="Loading people" variant="table" />;

  const token = accessToken;
  // Names come from the live list, so a site lost since the answer is not shown.
  const entries = data.sites.flatMap((entry) => {
    const site = sites.find((item) => item.id === entry.workspaceId);
    return site ? [{ ...entry, site }] : [];
  });
  const managed = entries.map((entry) => entry.site);
  const people = peopleOf(entries);
  const invitations = invitationsOf(entries);
  const branding = (id: string) => workspaces.find((entry) => entry.id === id)?.branding ?? null;

  const term = search.trim().toLowerCase();
  const matches = (site: StaffWorkspace, roles: readonly string[]) =>
    (!siteId || site.id === siteId) && (!role || roles.includes(role));
  const shownPeople = people.filter(
    (person) =>
      person.name.toLowerCase().includes(term) &&
      person.access.some(({ site, member }) => matches(site, member.roles)),
  );
  const shownInvitations = invitations.filter(
    ({ email, roles, sites: invited }) =>
      email.toLowerCase().includes(term) && invited.some(({ site }) => matches(site, roles)),
  );

  async function act(
    id: string,
    work: Promise<unknown>,
    words: Record<'loading' | 'success' | 'doing', string>,
  ) {
    setBusyId(id);
    try {
      await toastPromise(work, {
        loading: words.loading,
        success: words.success,
        error: (failure) =>
          failure instanceof NotSentError ? failure.message : describeError(failure, words.doing),
      });
      setCancelId(undefined);
    } catch {
      // The toast says why.
    } finally {
      setBusyId(undefined);
      void reload();
    }
  }

  /** One email for all of its sites; an expired invitation is replaced by a new one. */
  async function sendInvitation({ email, roles, expired, sites: invited }: Invitation) {
    const current = currentRole(roles);
    if (!expired && (!current || roles.length > 1)) {
      // A role no longer given can't be invited again, only sent again site by site.
      for (const { site, membershipId } of invited)
        await resendInvitation(token, site.id, membershipId);
      return;
    }
    const answer = await centralInvite(token, {
      email,
      // One sent with a retired role goes out again as an agent.
      roles: [current ?? 'leads'],
      workspaceIds: invited.map(({ site }) => site.id),
    });
    const missed = answer.sites.filter(({ outcome }) => !INVITED.has(outcome));
    if (missed.length)
      throw new NotSentError(
        `Not sent for ${missed
          .map(({ workspaceId }) => invited.find(({ site }) => site.id === workspaceId)?.site.name)
          .join(', ')}. Reload the page and check their access.`,
      );
  }

  const sendAgain = (entry: Invitation) =>
    act(entry.key, sendInvitation(entry), {
      loading: `Sending the invite to ${entry.email}…`,
      success: `Invite sent to ${entry.email}.`,
      doing: 'send the invite again',
    });
  const cancel = (entry: Invitation) =>
    act(
      entry.key,
      Promise.all(
        entry.sites.map(({ site, membershipId }) => revokeStaff(token, site.id, membershipId)),
      ),
      {
        loading: `Cancelling the invite for ${entry.email}…`,
        success: `The invite for ${entry.email} no longer works.`,
        doing: 'cancel the invite',
      },
    );

  const selectClass =
    'h-9 rounded-md border border-input bg-card px-3 text-sm max-sm:min-w-0 max-sm:flex-1';
  return (
    <div className="flex flex-col gap-6">
      <CentralHeading
        title="People"
        description="Manage site access, roles and invitations."
        actions={
          <Button disabled={!managed.length} onClick={() => setInviting({})}>
            <UserPlusIcon aria-hidden="true" />
            Invite person
          </Button>
        }
      />
      <PeopleTabs current="people" />
      {managed.length === 0 ? (
        <p role="status" className="text-sm text-muted-foreground">
          You need the owner role on a site to manage its people.
        </p>
      ) : (
        <>
          <div className="crm-insight-surface crm-insight-filter flex flex-wrap gap-2 p-2.5">
            <Input
              type="search"
              aria-label="Search people"
              placeholder="Search names or invited emails"
              className="bg-card max-sm:basis-full sm:max-w-80 sm:flex-1"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
            <select
              aria-label="Filter by site"
              className={selectClass}
              value={siteId}
              onChange={(event) => setSiteId(event.target.value)}
            >
              <option value="">All sites</option>
              {managed.map((site) => (
                <option key={site.id} value={site.id}>
                  {site.name}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter by role"
              className={selectClass}
              value={role}
              onChange={(event) => setRole(event.target.value)}
            >
              <option value="">All roles</option>
              {assignableStaffRoleNames.map((name) => (
                <option key={name} value={name}>
                  {ROLE_LABELS[name]}
                </option>
              ))}
            </select>
          </div>

          <section aria-labelledby="central-active" className="flex flex-col gap-3">
            <h2 id="central-active" className="text-sm font-semibold">
              Active people ({shownPeople.length})
            </h2>
            {shownPeople.length ? (
              <CentralTable aria-label="Active people" className="bg-card">
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-4">Person</TableHead>
                    <TableHead>Sites and roles</TableHead>
                    <TableHead>
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {shownPeople.map((person) => (
                    <TableRow key={person.actorId}>
                      <TableCell className="pl-4 align-top">
                        <span className="flex items-center gap-3 font-medium">
                          <StaffAvatar
                            name={person.name}
                            actorId={person.actorId}
                            className="hidden size-8 shrink-0 sm:flex"
                          />
                          <span className="whitespace-normal break-words">
                            {person.name}
                            {person.isSelf ? ' (you)' : ''}
                          </span>
                        </span>
                      </TableCell>
                      <TableCell className="whitespace-normal align-top">
                        <ul className="flex flex-col gap-1.5">
                          {person.access.map(({ site, member }) => (
                            <li key={member.membershipId} className="flex items-start gap-2">
                              <SiteMark name={site.name} branding={branding(site.id)} size="sm" />
                              <span className="flex min-w-0 flex-wrap gap-x-2 pt-0.5">
                                <span>{site.name}</span>
                                <span className="text-muted-foreground">
                                  {member.roles.map((name) => ROLE_LABELS[name]).join(', ')}
                                </span>
                              </span>
                            </li>
                          ))}
                        </ul>
                      </TableCell>
                      <TableCell className="align-top">
                        <div className="flex justify-end gap-2 max-sm:flex-col max-sm:items-end">
                          <Button asChild variant="ghost" size="sm">
                            <Link
                              href={`/central/staff/activity?person=${person.actorId}`}
                              aria-label={`Activity of ${person.name}`}
                            >
                              Activity
                            </Link>
                          </Button>
                          {person.isSelf ? null : (
                            <Button
                              variant="outline"
                              size="sm"
                              aria-label={`Manage ${person.name}`}
                              onClick={() => setManagedId(person.actorId)}
                            >
                              Manage
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </CentralTable>
            ) : (
              <p role="status" className="text-sm text-muted-foreground">
                No active people match.
              </p>
            )}
          </section>

          <section aria-labelledby="central-invites" className="crm-insight-surface">
            <h2 id="central-invites" className="px-4 py-3 text-sm font-semibold">
              Invites not accepted yet ({shownInvitations.length})
            </h2>
            {shownInvitations.length ? (
              <ul className="divide-y border-t">
                {shownInvitations.map((entry) => {
                  const { key, email, roles, expired, sites: invited } = entry;
                  const names = invited.map(({ site }) => site.name).join(', ');
                  const busy = busyId !== undefined;
                  return (
                    <li
                      key={key}
                      className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 text-sm"
                    >
                      <div className="flex min-w-52 flex-1 flex-col gap-1">
                        <span className="break-all font-medium">{email}</span>
                        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground">
                          {invited.map(({ site }) => (
                            <li key={site.id} className="flex items-start gap-2">
                              <SiteMark name={site.name} branding={branding(site.id)} size="sm" />
                              <span className="min-w-0 pt-0.5">{site.name}</span>
                            </li>
                          ))}
                        </ul>
                        <span className="text-muted-foreground">
                          {roles.map((name) => ROLE_LABELS[name]).join(', ')} ·{' '}
                          {expired ? 'Expired' : 'Expires'}{' '}
                          {dateFormat.format(new Date(entry.expiresAt))}
                        </span>
                      </div>
                      <Badge
                        variant={expired ? 'outline' : 'secondary'}
                        className={
                          expired
                            ? 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-200'
                            : undefined
                        }
                      >
                        {expired ? 'Expired' : 'Pending'}
                      </Badge>
                      {cancelId === key ? (
                        <div className="flex gap-2">
                          <Button
                            variant="destructive"
                            size="sm"
                            disabled={busy}
                            aria-label={`Confirm cancelling the invite for ${email}, ${names}`}
                            onClick={() => void cancel(entry)}
                          >
                            Cancel invite
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={busy}
                            onClick={() => setCancelId(undefined)}
                          >
                            Keep it
                          </Button>
                        </div>
                      ) : (
                        <div className="flex gap-2">
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={busy}
                            aria-label={`Send the invite to ${email} again, ${names}`}
                            onClick={() => void sendAgain(entry)}
                          >
                            Send again
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={busy}
                            aria-label={`Cancel the invite for ${email}, ${names}`}
                            onClick={() => setCancelId(key)}
                          >
                            Cancel
                          </Button>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="border-t px-4 py-3 text-sm text-muted-foreground">
                {invitations.length ? 'No invites match.' : 'Everyone you invited has joined.'}
              </p>
            )}
          </section>
        </>
      )}
      {inviting ? (
        <InvitePersonDialog
          sites={managed.filter(
            (site) => !inviting.person?.access.some((entry) => entry.site.id === site.id),
          )}
          name={inviting.person?.name}
          token={token}
          onClose={() => setInviting(undefined)}
          onChanged={() => void reload()}
        />
      ) : null}
      {people
        .filter((person) => person.actorId === managedId)
        .map((person) => (
          <ManagePersonDialog
            key={person.actorId}
            person={person}
            token={token}
            onClose={() => setManagedId(undefined)}
            onChanged={() => void reload()}
            onAddSite={
              person.access.length < managed.length
                ? () => {
                    setManagedId(undefined);
                    setInviting({ person });
                  }
                : undefined
            }
          />
        ))}
    </div>
  );
}

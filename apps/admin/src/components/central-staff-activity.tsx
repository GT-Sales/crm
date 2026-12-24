'use client';

import { useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import type { CentralActivityKind } from '@gt-sales/contracts';

import { centralPeople } from '../lib/api';
import { ActivityEntries } from './central-activity';
import { useCentralResource } from './central-context';
import { peopleAnswers, peopleOf, PeopleTabs } from './central-people';
import { centralSelectClass } from './central-settings';
import { useCentralSites } from './central-sites';
import { LoadingSkeleton } from './crm/loading-skeleton';
import { useStaffSession } from './staff-session-provider';

const SHOWN: readonly { kind: CentralActivityKind; label: string }[] = [
  { kind: 'staff', label: 'All activity' },
  { kind: 'sign_ins', label: 'Logins only' },
];

/** What each person did in the CRM: logins, and what they added or changed. */
export function CentralStaffActivity() {
  const { accessToken } = useStaffSession();
  const sites = useCentralSites().data?.workspaces;
  const load = useMemo(
    () => (accessToken ? () => centralPeople(accessToken) : undefined),
    [accessToken],
  );
  const people = useCentralResource(peopleAnswers, 'people', load).data;
  const asked = useSearchParams().get('person') ?? '';
  const [personId, setPersonId] = useState(asked);
  const [kind, setKind] = useState<CentralActivityKind>('staff');
  const owned = sites?.filter((site) => site.roles.includes('owner'));

  const names = peopleOf(
    (people?.sites ?? []).flatMap(({ workspaceId, members }) => {
      const site = owned?.find((item) => item.id === workspaceId);
      return site ? [{ site, members }] : [];
    }),
  );
  // A person who has left, or an id that is not one of theirs, is not a choice.
  const chosen = names.some((person) => person.actorId === personId) ? personId : '';

  return (
    <div className="flex flex-col gap-6">
      <h1>People</h1>
      <PeopleTabs current="activity" />
      {!owned || (personId && !people) ? (
        <LoadingSkeleton label="Loading staff activity" variant="table" />
      ) : owned.length === 0 ? (
        <p role="status" className="text-sm text-muted-foreground">
          You need the owner role on a site to see what its staff do.
        </p>
      ) : (
        <>
          <p className="max-w-2xl text-sm text-muted-foreground">
            When people logged in, and what they added or changed. Only looking at something is not
            listed. Someone who stays logged in shows one login.
          </p>
          <div className="flex flex-wrap gap-3">
            <select
              aria-label="Filter by person"
              className={centralSelectClass}
              value={chosen}
              onChange={(event) => setPersonId(event.target.value)}
            >
              <option value="">Everyone</option>
              {names.map((person) => (
                <option key={person.actorId} value={person.actorId}>
                  {person.name}
                  {person.isSelf ? ' (you)' : ''}
                </option>
              ))}
            </select>
            <select
              aria-label="What to show"
              className={centralSelectClass}
              value={kind}
              onChange={(event) => {
                const next = SHOWN.find((entry) => entry.kind === event.target.value);
                if (next) setKind(next.kind);
              }}
            >
              {SHOWN.map((entry) => (
                <option key={entry.kind} value={entry.kind}>
                  {entry.label}
                </option>
              ))}
            </select>
          </div>
          <ActivityEntries
            key={`${kind}:${chosen}`}
            kind={kind}
            exactTime
            {...(chosen ? { actorId: chosen } : {})}
          />
        </>
      )}
    </div>
  );
}

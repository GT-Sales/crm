'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { Badge, Button, Input } from '@gt-sales/ui';
import type { AssignableMember, StaffWorkspace } from '@gt-sales/contracts';
import { staffRoleNames } from '@gt-sales/types';
import { centralDirectory } from '../../../lib/api';
import { useCentralResource, type CentralAnswers } from '../../../components/central-context';

interface SiteMembers {
  site: StaffWorkspace;
  /** Null when this site's list could not be loaded. */
  members: readonly AssignableMember[] | null;
}
const directoryAnswers: CentralAnswers<SiteMembers[]> = new WeakMap();

export function Directory({ sites, token }: { sites: StaffWorkspace[]; token: string }) {
  const [search, setSearch] = useState('');
  const [siteId, setSite] = useState('');
  const [role, setRole] = useState('');
  const { data, loading, reload } = useCentralResource(
    directoryAnswers,
    'directory',
    useMemo(
      () => () =>
        Promise.all(
          sites.map(async (site) => {
            try {
              return { site, members: (await centralDirectory(token, site.id)).members };
            } catch {
              return { site, members: null };
            }
          }),
        ),
      [sites, token],
    ),
  );
  const term = search.trim().toLowerCase();
  const rows = (data ?? [])
    .flatMap(({ site, members }) =>
      (members ?? []).map((m) => ({
        ...m,
        site,
        name: m.displayName ?? 'Member ' + m.actorId.slice(0, 8),
      })),
    )
    .filter(
      (m) =>
        (!siteId || m.site.id === siteId) &&
        (!role || m.roles.some((r) => r === role)) &&
        [m.name, m.site.name, ...m.roles].some((v) => v.toLowerCase().includes(term)),
    )
    .sort((a, b) => a.name.localeCompare(b.name) || a.site.name.localeCompare(b.site.name));
  const people = new Set(rows.map((m) => m.actorId)).size;
  const failed = data?.filter((s) => !s.members).map((s) => s.site.name) ?? [];
  return (
    <section className="mt-8 space-y-4" aria-label="Active staff">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Active staff</h2>
          <p className="text-sm text-muted-foreground" role="status">
            {!data
              ? 'Loading staff…'
              : people +
                (people === 1 ? ' person' : ' people') +
                ' · ' +
                rows.length +
                (rows.length === 1 ? ' site membership' : ' site memberships')}
          </p>
        </div>
        <Button variant="outline" disabled={loading} onClick={() => void reload()}>
          {data && loading ? 'Refreshing…' : 'Refresh staff'}
        </Button>
      </div>
      <div className="flex flex-wrap gap-2">
        <Input
          type="search"
          className="min-w-40 flex-1 bg-background"
          aria-label="Search directory"
          placeholder="Search names, sites or roles"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select
          className="max-w-full rounded-md border bg-background px-3 py-2 text-sm"
          aria-label="Filter by site"
          value={siteId}
          onChange={(e) => setSite(e.target.value)}
        >
          <option value="">All sites</option>
          {sites.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        <select
          className="rounded-md border bg-background px-3 py-2 text-sm capitalize"
          aria-label="Filter by role"
          value={role}
          onChange={(e) => setRole(e.target.value)}
        >
          <option value="">All roles</option>
          {staffRoleNames.map((r) => (
            <option key={r}>{r}</option>
          ))}
        </select>
      </div>
      {failed.length > 0 && (
        <p role="alert">Couldn’t load staff for {failed.join(', ')}. Refresh to retry.</p>
      )}
      {data && (
        <div className="divide-y rounded-xl border bg-background">
          {rows.length > 0 && (
            <div
              aria-hidden="true"
              className="hidden gap-2 bg-muted/50 px-4 py-3 text-xs font-medium text-muted-foreground sm:grid sm:grid-cols-[1fr_1fr_1fr_auto]"
            >
              <span>Staff member</span>
              <span>Site</span>
              <span>Roles</span>
              <span className="w-24">Team</span>
            </div>
          )}
          {rows.map((m) => (
            <div
              key={m.membershipId}
              className="grid items-center gap-2 p-4 text-sm sm:grid-cols-[1fr_1fr_1fr_auto]"
            >
              <div className="break-words font-medium">
                {m.name}
                {m.isSelf ? ' (you)' : ''}
              </div>
              <span className="break-words text-muted-foreground">{m.site.name}</span>
              <div className="flex flex-wrap gap-1">
                {m.roles.map((r) => (
                  <Badge variant="secondary" className="capitalize" key={r}>
                    {r}
                  </Badge>
                ))}
              </div>
              <Link
                aria-label={'Manage team for ' + m.site.name}
                className="underline underline-offset-4 sm:w-24"
                href={'/w/' + m.site.slug + '/settings/team'}
              >
                Manage team
              </Link>
            </div>
          ))}
          {!rows.length && failed.length < sites.length && (
            <p className="p-5 text-sm">No active staff match these filters.</p>
          )}
        </div>
      )}
    </section>
  );
}

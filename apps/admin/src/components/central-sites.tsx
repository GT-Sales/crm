'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { ChevronRightIcon } from 'lucide-react';
import { Button, Input } from '@gt-sales/ui';
import { SiteMark } from './site-mark';
import { useStaffSession } from './staff-session-provider';
import { firstWorkspacePath } from '../lib/auth-navigation';
import { useCentral } from './central-context';

/** The assigned sites, already loaded by the central layout's access check. */
export function useCentralSites() {
  const { sites, result, retry } = useCentral();
  // One object per list: pages load again whenever `data` changes, so a new
  // one on each render made them reload without end.
  const data = useMemo(() => (sites ? { workspaces: sites } : undefined), [sites]);
  return {
    data,
    error: result === 'error' ? 'internal_error' : undefined,
    reload: retry,
  };
}

export function CentralSites({ slug }: { slug?: string }) {
  const { data, error, reload } = useCentralSites();
  const { workspaces } = useStaffSession();
  const [search, setSearch] = useState('');
  if (error)
    return (
      <div role="alert">
        Couldn’t load your sites.{' '}
        <Button variant="outline" onClick={reload}>
          Try again
        </Button>
      </div>
    );
  if (!data) return <p role="status">Loading sites…</p>;
  const sites = data.workspaces.map((site) => ({
    ...site,
    branding: workspaces.find((entry) => entry.id === site.id)?.branding ?? null,
  }));
  if (slug) {
    const site = sites.find((entry) => entry.slug === slug);
    return (
      <>
        <Link className="text-sm underline" href="/central/sites">
          All sites
        </Link>
        {site ? (
          <article className="mt-5 rounded-xl border bg-card p-6">
            <div className="flex items-center gap-4">
              <SiteMark size="lg" name={site.name} branding={site.branding} />
              <div className="min-w-0">
                <h1 className="break-words text-2xl font-semibold">{site.name}</h1>
                <p className="break-all text-sm text-muted-foreground">{site.slug}</p>
              </div>
            </div>
            <h2 className="mb-2 mt-6 text-sm font-medium">Your roles on this site</h2>
            <div className="flex flex-wrap gap-2">
              {site.roles.map((role) => (
                <span key={role} className="rounded-md bg-muted px-2 py-1 text-sm capitalize">
                  {role}
                </span>
              ))}
            </div>
            <div className="mt-8 flex flex-wrap gap-3">
              <Button asChild>
                <Link href={firstWorkspacePath([site])}>Open workspace</Link>
              </Button>
              <Button variant="outline" asChild>
                <Link href={`/w/${site.slug}/settings`}>Site settings</Link>
              </Button>
              {site.roles.includes('owner') && (
                <Button variant="outline" asChild>
                  <Link href={`/w/${site.slug}/settings/team`}>Manage team</Link>
                </Button>
              )}
            </div>
          </article>
        ) : (
          <p role="alert" className="mt-4">
            This site is unavailable.
          </p>
        )}
      </>
    );
  }
  const term = search.trim().toLowerCase();
  const results = sites.filter((site) =>
    [site.name, site.slug].some((value) => value.toLowerCase().includes(term)),
  );
  return (
    <>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold tracking-tight">Sites</h1>
        <Input
          type="search"
          aria-label="Search sites"
          placeholder="Search by name or slug"
          className="max-w-sm bg-card"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </div>
      {!results.length && (
        <p role="status">
          {sites.length ? 'No sites match your search.' : 'No sites are assigned to your account.'}
        </p>
      )}
      <ul className="divide-y rounded-xl border bg-card empty:hidden">
        {results.map((site) => (
          <li key={site.id}>
            <Link
              prefetch={false}
              href={`/central/sites/${site.slug}`}
              className="flex items-center gap-3 rounded-lg p-4 hover:bg-muted focus-visible:outline-2"
            >
              <SiteMark name={site.name} branding={site.branding} />
              <div className="min-w-0 grow">
                <div className="truncate font-medium">{site.name}</div>
                <div className="truncate text-sm text-muted-foreground">{site.slug}</div>
              </div>
              <span className="hidden text-sm capitalize text-muted-foreground sm:block">
                {site.roles.join(', ')}
              </span>
              <ChevronRightIcon className="size-4 text-muted-foreground" aria-hidden />
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}

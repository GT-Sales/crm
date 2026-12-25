'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowLeftIcon, ChevronRightIcon } from 'lucide-react';
import { Button, Input } from '@gt-sales/ui';
import { SiteMark } from './site-mark';
import { useStaffSession } from './staff-session-provider';
import { firstWorkspacePath } from '../lib/auth-navigation';
import { useCentral } from './central-context';
import { CentralHeading } from './central-ui';
import { LoadingSkeleton } from './crm/loading-skeleton';
import { ROLE_LABELS } from '../lib/people';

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
  if (!data) return <LoadingSkeleton label="Loading sites…" variant="table" />;
  const sites = data.workspaces.map((site) => ({
    ...site,
    branding: workspaces.find((entry) => entry.id === site.id)?.branding ?? null,
  }));
  if (slug) {
    const site = sites.find((entry) => entry.slug === slug);
    return (
      <>
        <Button asChild variant="ghost" size="sm">
          <Link href="/central/sites">
            <ArrowLeftIcon aria-hidden="true" />
            All sites
          </Link>
        </Button>
        {site ? (
          <article className="crm-insight-surface mt-4 max-w-3xl p-5">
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
                  {ROLE_LABELS[role] ?? role}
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
    <div className="flex flex-col gap-5">
      <CentralHeading title="Sites" description="Open a site workspace or review your access." />
      <section aria-label="Assigned sites" className="crm-insight-surface min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b p-3">
          <h2 className="px-1 text-sm font-semibold">Assigned sites ({sites.length})</h2>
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
          <p role="status" className="p-4 text-[13px] text-muted-foreground">
            {sites.length
              ? 'No sites match your search.'
              : 'No sites are assigned to your account.'}
          </p>
        )}
        <ul className="divide-y empty:hidden">
          {results.map((site) => (
            <li key={site.id}>
              <Link
                prefetch={false}
                href={`/central/sites/${site.slug}`}
                className="flex items-center gap-3 px-4 py-3 hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              >
                <SiteMark name={site.name} branding={site.branding} />
                <div className="min-w-0 grow">
                  <div className="truncate font-medium">{site.name}</div>
                  <div className="truncate text-sm text-muted-foreground">{site.slug}</div>
                </div>
                <span className="hidden flex-wrap justify-end gap-1.5 sm:flex">
                  {site.roles.map((role) => (
                    <span key={role} className="rounded-md bg-muted px-2 py-1 text-xs">
                      {ROLE_LABELS[role] ?? role}
                    </span>
                  ))}
                </span>
                <ChevronRightIcon className="size-4 text-muted-foreground" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

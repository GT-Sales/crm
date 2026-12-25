'use client';

import { useState, type ReactNode } from 'react';
import type { StaffWorkspace } from '@gt-sales/contracts';

import { centralSelectClass } from '../central-settings';
import { useCentralSites } from '../central-sites';
import { CentralHeading } from '../central-ui';
import { LoadingSkeleton } from '../crm/loading-skeleton';

/** The site last chosen, so going from one developer page to the next keeps it. */
let lastSite: string | undefined;

/**
 * A page of the Developers section: one site at a time, since keys, apps and
 * field names are each site's own. Only sites the caller owns are offered; the
 * site's own routes check it again.
 */
export function DeveloperPage({
  title,
  description,
  site: asked,
  children,
}: {
  title: string;
  description: string;
  /** The slug a link asked for (`?site=`). */
  site?: string | undefined;
  children: (site: StaffWorkspace) => ReactNode;
}) {
  const { data } = useCentralSites();
  const [chosen, setChosen] = useState(() => {
    lastSite = asked ?? lastSite;
    return lastSite;
  });
  const sites = data?.workspaces.filter((entry) => entry.roles.includes('owner'));
  const site = sites?.find((entry) => entry.slug === chosen) ?? sites?.[0];
  return (
    <div className="flex flex-col gap-6">
      <CentralHeading
        title={title}
        description={description}
        actions={
          site ? (
            <select
              aria-label="Site"
              className={centralSelectClass}
              value={site.slug}
              onChange={(event) => {
                lastSite = event.target.value;
                setChosen(event.target.value);
              }}
            >
              {sites?.map((entry) => (
                <option key={entry.id} value={entry.slug}>
                  {entry.name}
                </option>
              ))}
            </select>
          ) : undefined
        }
      />
      {!sites ? (
        <LoadingSkeleton label={`Loading ${title.toLowerCase()}`} variant="table" />
      ) : site ? (
        // Another site starts afresh: nothing typed or open carries over to it.
        <div key={site.id}>{children(site)}</div>
      ) : (
        <p role="status" className="text-sm text-muted-foreground">
          You need the owner role on a site to use this.
        </p>
      )}
    </div>
  );
}

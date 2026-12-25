'use client';

import { useMemo, type ReactNode } from 'react';
import type { StaffWorkspace } from '@gt-sales/contracts';
import { Button } from '@gt-sales/ui';
import { CentralHeading, CentralNotice } from './central-ui';

import { useCentralResource, type CentralAnswers } from './central-context';
import { useCentralSites } from './central-sites';
import { LoadingSkeleton } from './crm/loading-skeleton';
import { SiteMark } from './site-mark';
import { useStaffSession } from './staff-session-provider';

/** The filters' native selects, one look on every central page. */
export const centralSelectClass =
  'h-9 rounded-md border border-input bg-card px-3 text-sm max-sm:min-w-0 max-sm:flex-1';

/** One site's answer; `value` is undefined when that site could not be read. */
export interface SiteAnswer<T> {
  readonly site: StaffWorkspace;
  readonly value: T | undefined;
}

/**
 * One setting read from every site the caller may change it on (`roles`),
 * side by side. A site that fails is kept with no value, so one bad answer
 * does not hide the others. Reads and writes are the site's own routes, which
 * check the caller's permission there.
 */
export function useSiteSettings<T>(
  answers: CentralAnswers<SiteAnswer<T>[]>,
  key: string,
  roles: readonly string[],
  read: (token: string, workspaceId: string) => Promise<T>,
) {
  const { accessToken } = useStaffSession();
  const { data: list } = useCentralSites();
  const sites = useMemo(
    () => list?.workspaces.filter((site) => site.roles.some((role) => roles.includes(role))),
    [list, roles],
  );
  const load = useMemo(
    () =>
      accessToken && sites
        ? () =>
            Promise.all(
              sites.map(async (site): Promise<SiteAnswer<T>> => {
                try {
                  return { site, value: await read(accessToken, site.id) };
                } catch {
                  return { site, value: undefined };
                }
              }),
            )
        : undefined,
    [accessToken, sites, read],
  );
  const { data, reload } = useCentralResource(answers, key, load);
  // Names and access come from the live list, so a site lost since is not shown.
  const rows = useMemo(
    () =>
      sites &&
      data?.flatMap(({ site: { id }, value }) => {
        const site = sites.find((entry) => entry.id === id);
        return site ? [{ site, value }] : [];
      }),
    [sites, data],
  );
  return { token: accessToken, rows, reload };
}

/** A shared-setting page's heading, and what stands in for its rows until there are some. */
export function CentralSettingPage({
  title,
  description,
  rows,
  denied,
  children,
}: {
  title: string;
  description: string;
  rows: readonly SiteAnswer<unknown>[] | undefined;
  /** Said when no site lets the caller change this setting. */
  denied: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-6">
      <CentralHeading title={title} description={description} />
      {!rows ? (
        <LoadingSkeleton label={`Loading ${title.toLowerCase()}`} variant="table" />
      ) : rows.length === 0 ? (
        <p role="status" className="text-sm text-muted-foreground">
          {denied}
        </p>
      ) : (
        children
      )}
    </div>
  );
}

/** Says which sites could not be read, with a way to ask again. */
export function UnreadSites({
  rows,
  reload,
}: {
  rows: readonly SiteAnswer<unknown>[];
  reload: () => Promise<void>;
}) {
  const unread = rows.filter((row) => row.value === undefined);
  if (!unread.length) return null;
  return (
    <CentralNotice
      error
      action={
        <Button variant="outline" size="sm" onClick={() => void reload()}>
          Try again
        </Button>
      }
    >
      Couldn’t load {unread.map((row) => row.site.name).join(', ')}.
      {unread.length < rows.length ? ' Settings for the other sites are available below.' : null}
    </CentralNotice>
  );
}

export function SiteName({ site }: { site: StaffWorkspace }) {
  const { workspaces } = useStaffSession();
  const branding = workspaces.find((entry) => entry.id === site.id)?.branding ?? null;
  return (
    <span className="flex items-center gap-3">
      <SiteMark name={site.name} branding={branding} size="sm" />
      <span className="whitespace-normal break-words">{site.name}</span>
    </span>
  );
}

/** Tick boxes for the sites a copy goes to. */
export function SiteChoices({
  sites,
  chosen,
  disabled,
  onChange,
}: {
  sites: readonly StaffWorkspace[];
  chosen: readonly string[];
  disabled: boolean;
  onChange: (ids: string[]) => void;
}) {
  return (
    <fieldset disabled={disabled} className="flex flex-col gap-2">
      <legend className="mb-2 text-sm font-medium">Copy to</legend>
      {sites.map((site) => (
        <label
          key={site.id}
          className="flex cursor-pointer items-center gap-2 rounded-lg border bg-card px-3 py-2 text-[13px] has-[:checked]:border-primary/50 has-[:checked]:bg-primary/5"
        >
          <input
            type="checkbox"
            className="size-4 accent-primary"
            checked={chosen.includes(site.id)}
            onChange={(event) =>
              onChange(
                event.target.checked
                  ? [...chosen, site.id]
                  : chosen.filter((entry) => entry !== site.id),
              )
            }
          />
          {site.name}
        </label>
      ))}
      <p className="text-xs text-muted-foreground">
        {chosen.length
          ? `${chosen.length} ${chosen.length === 1 ? 'site' : 'sites'} selected`
          : 'Choose the destination sites.'}
      </p>
    </fieldset>
  );
}

/**
 * Runs `copy` one site at a time, so a refusal on one never stops the rest,
 * and answers the sites that failed with the reason.
 */
export async function copyToSites(
  sites: readonly StaffWorkspace[],
  copy: (site: StaffWorkspace) => Promise<unknown>,
  explain: (error: unknown) => string,
): Promise<{ id: string; text: string }[]> {
  const failed: { id: string; text: string }[] = [];
  for (const site of sites) {
    try {
      await copy(site);
    } catch (error) {
      failed.push({ id: site.id, text: `${site.name}: ${explain(error)}` });
    }
  }
  return failed;
}

export function Problems({ list }: { list: readonly string[] }) {
  return list.length ? (
    <CentralNotice error>
      <ul className="flex flex-col gap-1">
        {list.map((text) => (
          <li key={text}>{text}</li>
        ))}
      </ul>
    </CentralNotice>
  ) : null;
}

export function CopyOutcome({
  completed,
  problems,
}: {
  completed: readonly string[];
  problems: readonly string[];
}) {
  return (
    <div className="flex flex-col gap-2 empty:hidden">
      {completed.length ? <CentralNotice>Copied to {completed.join(', ')}.</CentralNotice> : null}
      <Problems list={problems} />
    </div>
  );
}

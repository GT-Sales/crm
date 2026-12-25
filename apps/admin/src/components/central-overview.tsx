'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  CircleCheckIcon,
  EllipsisIcon,
  Globe2Icon,
  InboxIcon,
  MailIcon,
  TagIcon,
  TriangleAlertIcon,
  UserPlusIcon,
  type LucideIcon,
} from 'lucide-react';
import type { CentralOverviewResponse, CentralOverviewSite } from '@gt-sales/contracts';
import {
  Badge,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Input,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@gt-sales/ui';

import { centralOverview } from '../lib/api';
import { firstWorkspacePath } from '../lib/auth-navigation';
import { useCentralResource, type CentralAnswers } from './central-context';
import { useCentralSites } from './central-sites';
import { CentralHeading, CentralMetrics, CentralNotice, CentralTable } from './central-ui';
import { LoadingSkeleton } from './crm/loading-skeleton';
import { SiteMark } from './site-mark';
import { useStaffSession } from './staff-session-provider';

const overviewAnswers: CentralAnswers<CentralOverviewResponse> = new WeakMap();

interface Attention {
  key: string;
  icon: LucideIcon;
  text: string;
  action: string;
  href: string;
}

const counted = (total: number, one: string, many: string) =>
  `${total.toLocaleString()} ${total === 1 ? one : many}`;

/** What a site is waiting on, most urgent first. */
function attentionOf(figures: CentralOverviewSite): Attention[] {
  const items: Attention[] = [];
  if (figures.jobProblems)
    items.push({
      key: 'jobs',
      icon: TriangleAlertIcon,
      text: `${counted(figures.jobProblems, 'background job', 'background jobs')} failed`,
      action: 'Review',
      href: '/central/jobs',
    });
  if (figures.unpricedPlans)
    items.push({
      key: 'plans',
      icon: TagIcon,
      text: counted(figures.unpricedPlans, 'plan has no price', 'plans have no price'),
      action: 'Open plans',
      href: '/central/plans?show=unpriced',
    });
  if (figures.expiredInvites)
    items.push({
      key: 'invites',
      icon: MailIcon,
      text: `${counted(figures.expiredInvites, 'invite', 'invites')} expired before being accepted`,
      action: 'Open people',
      href: '/central/staff',
    });
  return items;
}

export function CentralOverview() {
  const { accessToken, workspaces } = useStaffSession();
  const siteList = useCentralSites();
  const sites = siteList.data?.workspaces;
  const load = useMemo(
    () => (accessToken ? () => centralOverview(accessToken) : undefined),
    [accessToken],
  );
  const { data, error, reload } = useCentralResource(overviewAnswers, 'overview', load);
  const [search, setSearch] = useState('');

  if (siteList.error || (error && !data))
    return (
      <CentralNotice
        error
        action={
          <Button
            variant="outline"
            size="sm"
            onClick={() => void (siteList.error ? siteList.reload() : reload())}
          >
            Try again
          </Button>
        }
      >
        Couldn’t load the overview.
      </CentralNotice>
    );
  if (!data || !sites) return <LoadingSkeleton label="Loading overview" variant="dashboard" />;

  // Names come from the live list, so a site lost since the answer is not shown.
  const rows = data.sites.flatMap((figures) => {
    const site = sites.find((entry) => entry.id === figures.workspaceId);
    if (!site) return [];
    const branding = workspaces.find((entry) => entry.id === site.id)?.branding ?? null;
    return [{ site, branding, figures, attention: attentionOf(figures) }];
  });
  const total = (read: (figures: CentralOverviewSite) => number | null) =>
    rows.reduce((sum, row) => sum + (read(row.figures) ?? 0), 0);
  const tiles = [
    { label: 'Sites', value: rows.length, icon: Globe2Icon },
    {
      label: `New leads, last ${data.days} days`,
      value: total((figures) => figures.leads),
      icon: InboxIcon,
    },
    { label: 'Pending invites', value: total((figures) => figures.pendingInvites), icon: MailIcon },
    {
      label: 'Failed jobs',
      value: total((figures) => figures.jobProblems),
      icon: TriangleAlertIcon,
    },
  ];
  const alerts = rows.flatMap(({ site, branding, attention }) =>
    attention.map((item) => ({ ...item, site, branding })),
  );
  const term = search.trim().toLowerCase();
  const shown = rows.filter(({ site }) =>
    [site.name, site.slug].some((value) => value.toLowerCase().includes(term)),
  );

  return (
    <div className="flex flex-col gap-6">
      <CentralHeading
        title="Overview"
        description="Lead volume, staff invitations and operational issues across your sites."
        actions={
          <Button asChild>
            <Link href="/central/staff">
              <UserPlusIcon aria-hidden="true" />
              Invite person
            </Link>
          </Button>
        }
      />
      {error ? (
        <CentralNotice
          error
          action={
            <Button variant="outline" size="sm" onClick={() => void reload()}>
              Try again
            </Button>
          }
        >
          Couldn’t refresh the overview. Showing the last available figures.
        </CentralNotice>
      ) : null}
      <CentralMetrics label="Overview totals" metrics={tiles} />

      <section aria-labelledby="central-attention" className="crm-insight-surface">
        <h2
          id="central-attention"
          className="rounded-t-[inherit] bg-muted/35 px-4 py-3 text-sm font-semibold"
        >
          Needs attention
        </h2>
        {alerts.length ? (
          <ul className="divide-y border-t">
            {alerts.map(({ key, icon: Icon, text, action, href, site, branding }) => (
              <li
                key={`${site.id}:${key}`}
                className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 text-sm"
              >
                <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <SiteMark name={site.name} branding={branding} size="sm" />
                <span className="min-w-40 flex-1">
                  <span className="font-medium">{site.name}</span>: {text}
                </span>
                <Button variant="outline" size="sm" asChild>
                  <Link href={href} aria-label={`${action}, ${site.name}`}>
                    {action}
                  </Link>
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="flex items-center gap-2 border-t px-4 py-3 text-sm text-muted-foreground">
            <CircleCheckIcon className="size-4" aria-hidden="true" />
            Nothing needs your attention.
          </p>
        )}
      </section>

      <section aria-labelledby="central-sites" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="central-sites" className="text-sm font-semibold">
            Sites
          </h2>
          <Input
            type="search"
            aria-label="Search sites"
            placeholder="Search sites"
            className="max-w-60 bg-card"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
        {shown.length ? (
          <CentralTable aria-label="Sites">
            <TableHeader>
              <TableRow>
                <TableHead className="pl-4">Site</TableHead>
                <TableHead className="text-right">New leads</TableHead>
                <TableHead className="text-right">Staff</TableHead>
                <TableHead className="hidden pl-6 md:table-cell">AI models</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map(({ site, branding, figures, attention }) => (
                <TableRow key={site.id}>
                  <TableCell className="pl-4">
                    <Link
                      href={`/central/sites/${site.slug}`}
                      className="flex items-center gap-3 font-medium underline-offset-4 hover:underline"
                    >
                      <SiteMark name={site.name} branding={branding} size="sm" />
                      {site.name}
                    </Link>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {figures.leads.toLocaleString()}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{figures.staff}</TableCell>
                  <TableCell className="hidden whitespace-nowrap pl-6 text-muted-foreground md:table-cell">
                    {figures.ownModels === null
                      ? 'Owner only'
                      : figures.ownModels
                        ? 'Site setting'
                        : 'Default'}
                  </TableCell>
                  <TableCell>
                    <Badge
                      variant={attention.length ? 'outline' : 'secondary'}
                      className={
                        attention.length
                          ? 'whitespace-nowrap border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-200'
                          : 'whitespace-nowrap'
                      }
                    >
                      {attention.length ? 'Needs attention' : 'OK'}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-right">
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-8"
                          aria-label={`Actions for ${site.name}`}
                        >
                          <EllipsisIcon aria-hidden="true" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem asChild>
                          <Link href={firstWorkspacePath([site])}>Open site</Link>
                        </DropdownMenuItem>
                        <DropdownMenuItem asChild>
                          <Link href={`/w/${site.slug}/settings`}>Site settings</Link>
                        </DropdownMenuItem>
                        {site.roles.includes('owner') ? (
                          <DropdownMenuItem asChild>
                            <Link href={`/w/${site.slug}/settings/team`}>Manage team</Link>
                          </DropdownMenuItem>
                        ) : null}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </CentralTable>
        ) : (
          <p role="status" className="text-sm text-muted-foreground">
            {rows.length ? 'No sites match your search.' : 'No sites are assigned to your account.'}
          </p>
        )}
      </section>
    </div>
  );
}

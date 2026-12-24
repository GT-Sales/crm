'use client';

import { useCallback, useState } from 'react';
import Link from 'next/link';
import type { AiUsagePeriod, AiUsageResponse } from '@gt-sales/contracts';
import { Button, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@gt-sales/ui';

import { CentralTable } from './central-ui';
import { getAiUsage } from '../lib/api';
import { costShown } from './ai-usage/usage-cost';
import { count, lastUsed, usd } from './ai-usage/usage-format';
import type { CentralAnswers } from './central-context';
import {
  CentralSettingPage,
  SiteName,
  UnreadSites,
  centralSelectClass,
  useSiteSettings,
  type SiteAnswer,
} from './central-settings';

const usageAnswers: CentralAnswers<SiteAnswer<AiUsageResponse>[]> = new WeakMap();
const OWNERS = ['owner'];
const PERIODS: readonly AiUsagePeriod[] = [7, 30, 90];

const costOf = (usage: AiUsageResponse) => (costShown(usage.cost) ? usage.cost : undefined);

interface Person {
  id: string;
  name: string | null;
  sites: string[];
  turns: number;
  /** Micro-dollars, or undefined while no site could price their turns. */
  cost: number | undefined;
  lastUsedAt: string;
}

/** Each person once, by account, with their use of every site added up; most questions first. */
export function peopleOf(rows: readonly SiteAnswer<AiUsageResponse>[]): Person[] {
  const people = new Map<string, Person>();
  for (const { site, value } of rows) {
    if (!value) continue;
    const prices = costOf(value)?.members;
    for (const member of value.members) {
      const known = people.get(member.actorId);
      const cost = prices?.find((entry) => entry.actorId === member.actorId)?.costMicroUsd;
      people.set(member.actorId, {
        id: member.actorId,
        name: known?.name ?? member.displayName,
        sites: [...(known?.sites ?? []), site.name],
        turns: (known?.turns ?? 0) + member.turns,
        cost: cost === undefined ? known?.cost : (known?.cost ?? 0) + cost,
        lastUsedAt:
          known && Date.parse(known.lastUsedAt) > Date.parse(member.lastUsedAt)
            ? known.lastUsedAt
            : member.lastUsedAt,
      });
    }
  }
  return [...people.values()].sort((a, b) => b.turns - a.turns || a.id.localeCompare(b.id));
}

/** Ask AI on every site the caller owns: how much, what it roughly cost and who. Never what was asked. */
export function CentralAiUsage() {
  const [period, setPeriod] = useState<AiUsagePeriod>(30);
  return <Usage key={period} period={period} onPeriod={setPeriod} />;
}

function Usage({
  period,
  onPeriod,
}: {
  period: AiUsagePeriod;
  onPeriod: (period: AiUsagePeriod) => void;
}) {
  const read = useCallback(
    (token: string, id: string) => getAiUsage(token, id, { period }),
    [period],
  );
  const { rows, reload } = useSiteSettings(usageAnswers, String(period), OWNERS, read);
  const answered = (rows ?? []).flatMap(({ value }) => (value ? [value] : []));
  const sum = (figure: (usage: AiUsageResponse) => number) =>
    answered.reduce((total, usage) => total + figure(usage), 0);
  const people = peopleOf(rows ?? []);
  const priced = answered.some((usage) => costOf(usage));
  const unpriced = sum((usage) => costOf(usage)?.unpricedTurns ?? usage.totals.turns);
  const tiles = [
    { label: 'Questions', value: count.format(sum((usage) => usage.totals.turns)) },
    { label: 'People', value: count.format(people.length) },
    {
      label: 'Approximate cost, US$',
      value: priced ? usd(sum((usage) => costOf(usage)?.totalMicroUsd ?? 0)) : '—',
    },
    {
      label: 'Failed answers',
      value: count.format(sum((usage) => usage.totals.failedTurns ?? 0)),
    },
  ];

  return (
    <CentralSettingPage
      title="AI usage"
      description="How much each site and person uses Ask AI. What they ask stays private."
      rows={rows}
      denied="You need the owner role on a site to see its AI usage."
    >
      <UnreadSites rows={rows ?? []} reload={reload} />
      <select
        aria-label="Period"
        className={`${centralSelectClass} w-fit max-sm:flex-none`}
        value={period}
        onChange={(event) => {
          const chosen = PERIODS.find((days) => String(days) === event.target.value);
          if (chosen) onPeriod(chosen);
        }}
      >
        {PERIODS.map((days) => (
          <option key={days} value={days}>
            Last {days} days
          </option>
        ))}
      </select>
      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {tiles.map(({ label, value }) => (
          <div key={label} className="rounded-xl border bg-card p-4">
            <dt className="text-sm text-muted-foreground">{label}</dt>
            <dd className="mt-1 text-2xl font-semibold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      <section aria-labelledby="central-usage-sites" className="flex flex-col gap-3">
        <h2 id="central-usage-sites" className="text-sm font-semibold">
          By site
        </h2>
        <CentralTable aria-label="AI usage by site" className="bg-card">
          <TableHeader>
            <TableRow>
              <TableHead className="pl-4">Site</TableHead>
              <TableHead className="text-right">Questions</TableHead>
              <TableHead className="text-right max-sm:hidden">People</TableHead>
              <TableHead className="text-right max-sm:hidden">Failed</TableHead>
              <TableHead className="text-right">Cost</TableHead>
              <TableHead>
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows?.map(({ site, value }) => {
              if (!value) return null;
              const cost = costOf(value);
              return (
                <TableRow key={site.id}>
                  <TableCell className="pl-4 font-medium">
                    <SiteName site={site} />
                    {value.assistant?.enabled === false ? (
                      <span className="text-xs font-normal text-muted-foreground">
                        Ask AI is off
                      </span>
                    ) : null}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {count.format(value.totals.turns)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums max-sm:hidden">
                    {count.format(value.members.length)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums max-sm:hidden">
                    {count.format(value.totals.failedTurns ?? 0)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {cost ? usd(cost.totalMicroUsd, cost.currency) : '—'}
                  </TableCell>
                  <TableCell className="text-right">
                    <Button variant="outline" size="sm" asChild>
                      <Link
                        href={`/w/${site.slug}/settings/ai-usage`}
                        aria-label={`Details, ${site.name}`}
                      >
                        Details
                      </Link>
                    </Button>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </CentralTable>
      </section>
      <section aria-labelledby="central-usage-people" className="flex flex-col gap-3">
        <h2 id="central-usage-people" className="text-sm font-semibold">
          By person
        </h2>
        {people.length ? (
          <CentralTable aria-label="AI usage by person" className="bg-card">
            <TableHeader>
              <TableRow>
                <TableHead className="pl-4">Person</TableHead>
                <TableHead className="max-md:hidden">Sites</TableHead>
                <TableHead className="text-right">Questions</TableHead>
                <TableHead className="text-right">Cost</TableHead>
                <TableHead className="pl-6 max-sm:hidden">Last used</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {people.map((person) => (
                <TableRow key={person.id}>
                  <TableCell className="pl-4 font-medium whitespace-normal">
                    {person.name ?? 'Unnamed member'}
                  </TableCell>
                  <TableCell className="whitespace-normal text-muted-foreground max-md:hidden">
                    {person.sites.join(', ')}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {count.format(person.turns)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {person.cost === undefined ? '—' : usd(person.cost)}
                  </TableCell>
                  <TableCell className="pl-6 text-muted-foreground max-sm:hidden">
                    {lastUsed(person.lastUsedAt)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </CentralTable>
        ) : (
          <p role="status" className="text-sm text-muted-foreground">
            Nobody used Ask AI in this period.
          </p>
        )}
      </section>
      <p className="text-xs text-muted-foreground">
        Costs are estimates from current list prices, not the bill.
        {unpriced > 0 && answered.length
          ? ` ${count.format(unpriced)} ${unpriced === 1 ? 'question' : 'questions'} could not be priced.`
          : ''}{' '}
        Usage older than 90 days is not kept.
      </p>
    </CentralSettingPage>
  );
}

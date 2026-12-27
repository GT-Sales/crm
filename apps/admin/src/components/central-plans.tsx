'use client';

import { useState } from 'react';
import {
  PLAN_LIMIT,
  formatPlanMoney,
  leadTypeLabel,
  type CreatePlanRequest,
  type ListPlansResponse,
  type Plan,
  type StaffWorkspace,
  type UpdatePlanRequest,
} from '@gt-sales/contracts';
import { orderLeadTypes } from '@gt-sales/types';
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@gt-sales/ui';

import { CentralTable } from './central-ui';
import { BackendError, createPlan, listPlans, updatePlan } from '../lib/api';
import { describeError } from '../lib/error-text';
import { toast } from '../lib/toast';
import type { CentralAnswers } from './central-context';
import {
  CentralSettingPage,
  CopyOutcome,
  SiteChoices,
  SiteName,
  UnreadSites,
  centralSelectClass,
  copyToSites,
  useSiteSettings,
  type SiteAnswer,
} from './central-settings';
import { LoadingSkeleton } from './crm/loading-skeleton';
import { PLAN_DOCUMENT_TYPES } from './plans/document-types';
import { BILLING_PERIOD_LABELS, PlanEditor } from './plans/plan-editor';
import { usePropertyModel } from './properties/use-property-model';

const planAnswers: CentralAnswers<SiteAnswer<ListPlansResponse>[]> = new WeakMap();
const PLAN_MANAGERS = ['owner', 'manager'];
const readPlans = (token: string, id: string) => listPlans(token, id, { includeInactive: 'true' });

interface SitePlan {
  site: StaffWorkspace;
  plan: Plan;
}

function planError(error: unknown): string {
  if (error instanceof BackendError) {
    if (error.code === 'plan_name_taken') return 'a plan with that name already exists.';
    if (error.code === 'plan_limit') return `the site already has ${PLAN_LIMIT} plans.`;
  }
  return describeError(error, 'save the plan');
}

export function CentralPlans({ unpriced = false }: { unpriced?: boolean }) {
  const { token, rows, reload } = useSiteSettings(planAnswers, 'plans', PLAN_MANAGERS, readPlans);
  const [search, setSearch] = useState('');
  const [siteId, setSiteId] = useState('');
  const [leadType, setLeadType] = useState('');
  const [status, setStatus] = useState(unpriced ? 'unpriced' : 'active');
  const [editing, setEditing] = useState<SitePlan>();
  const [copying, setCopying] = useState<SitePlan>();

  const all = (rows ?? []).flatMap(({ site, value }) =>
    (value?.plans ?? []).map((plan): SitePlan => ({ site, plan })),
  );
  const term = search.trim().toLowerCase();
  const shown = all.filter(
    ({ site, plan }) =>
      plan.name.toLowerCase().includes(term) &&
      (!siteId || site.id === siteId) &&
      (!leadType || plan.leadType === leadType) &&
      (status === 'all' || plan.active === (status !== 'off')) &&
      (status !== 'unpriced' || plan.priceMinor === 0),
  );
  const sites = (rows ?? []).filter((row) => row.value).map((row) => row.site);

  return (
    <CentralSettingPage
      title="Plans"
      description="Every plan your sites sell. A change never rewrites an order already taken."
      rows={rows}
      denied="You need to be an owner or manager on a site to change its plans."
    >
      <UnreadSites rows={rows ?? []} reload={reload} />
      <div className="flex flex-wrap gap-2">
        <Input
          type="search"
          aria-label="Search plans"
          placeholder="Search plans"
          className="bg-card max-sm:basis-full sm:max-w-72 sm:flex-1"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <select
          aria-label="Filter by site"
          className={centralSelectClass}
          value={siteId}
          onChange={(event) => setSiteId(event.target.value)}
        >
          <option value="">All sites</option>
          {sites.map((site) => (
            <option key={site.id} value={site.id}>
              {site.name}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter by type"
          className={centralSelectClass}
          value={leadType}
          onChange={(event) => setLeadType(event.target.value)}
        >
          <option value="">All types</option>
          {orderLeadTypes.map((type) => (
            <option key={type} value={type}>
              {leadTypeLabel(type)}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter by status"
          className={centralSelectClass}
          value={status}
          onChange={(event) => setStatus(event.target.value)}
        >
          <option value="active">Active</option>
          <option value="unpriced">Active, no price</option>
          <option value="off">Off</option>
          <option value="all">Active and off</option>
        </select>
      </div>
      <section aria-labelledby="central-plans-count" className="flex flex-col gap-3">
        <h2 id="central-plans-count" className="text-sm font-semibold">
          {shown.length} {shown.length === 1 ? 'plan' : 'plans'}
        </h2>
        {shown.length ? (
          <CentralTable aria-label="Plans" className="bg-card">
            <TableHeader>
              <TableRow>
                <TableHead className="pl-4">Plan</TableHead>
                <TableHead className="max-md:hidden">Site</TableHead>
                <TableHead className="max-md:hidden">Type</TableHead>
                <TableHead>Price</TableHead>
                <TableHead>
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((row) => {
                const { site, plan } = row;
                return (
                  <TableRow key={plan.id}>
                    <TableCell className="whitespace-normal pl-4 align-top">
                      <span className="font-medium">{plan.name}</span>
                      {plan.active ? null : (
                        <Badge variant="secondary" className="ml-2">
                          Off
                        </Badge>
                      )}
                      <span className="block text-xs text-muted-foreground md:hidden">
                        {site.name} · {leadTypeLabel(plan.leadType)}
                      </span>
                    </TableCell>
                    <TableCell className="align-top max-md:hidden">
                      <SiteName site={site} />
                    </TableCell>
                    <TableCell className="align-top max-md:hidden">
                      {leadTypeLabel(plan.leadType)}
                    </TableCell>
                    <TableCell className="whitespace-normal align-top">
                      {plan.priceMinor === 0 ? (
                        <Badge
                          variant="outline"
                          className="border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-200"
                        >
                          No price
                        </Badge>
                      ) : (
                        <span className="tabular-nums">
                          {formatPlanMoney(plan.priceMinor, plan.currency)}
                        </span>
                      )}
                      <span className="block text-xs text-muted-foreground">
                        {BILLING_PERIOD_LABELS[plan.billingPeriod]}
                      </span>
                    </TableCell>
                    <TableCell className="align-top">
                      <div className="flex flex-wrap justify-end gap-2">
                        {sites.length > 1 ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-label={`Copy ${plan.name}, ${site.name}`}
                            onClick={() => setCopying(row)}
                          >
                            Copy
                          </Button>
                        ) : null}
                        <Button
                          variant="outline"
                          size="sm"
                          aria-label={`Edit ${plan.name}, ${site.name}`}
                          onClick={() => setEditing(row)}
                        >
                          Edit
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </CentralTable>
        ) : (
          <p role="status" className="text-sm text-muted-foreground">
            {all.length ? 'No plans match.' : 'Your sites have no plans yet.'}
          </p>
        )}
      </section>
      {editing && token ? (
        <EditPlanDialog
          site={editing.site}
          // The list's copy, so a refused save is retried on the latest version.
          plan={all.find(({ plan }) => plan.id === editing.plan.id)?.plan ?? editing.plan}
          token={token}
          reload={reload}
          onClose={() => setEditing(undefined)}
        />
      ) : null}
      {copying && token ? (
        <CopyPlanDialog
          source={copying}
          targets={sites.filter((site) => site.id !== copying.site.id)}
          token={token}
          onClose={() => setCopying(undefined)}
          onChanged={() => void reload()}
        />
      ) : null}
    </CentralSettingPage>
  );
}

function EditPlanDialog({
  site,
  plan,
  token,
  reload,
  onClose,
}: {
  site: StaffWorkspace;
  plan: Plan;
  token: string;
  reload: () => Promise<void>;
  onClose: () => void;
}) {
  const { model, catalog, error } = usePropertyModel(site.id, 'plan');
  const [notice, setNotice] = useState<string>();

  async function save(input: CreatePlanRequest | UpdatePlanRequest): Promise<string | undefined> {
    if (!('expectedVersion' in input)) return undefined;
    setNotice(undefined);
    try {
      await updatePlan(token, site.id, plan.id, input);
    } catch (failure) {
      if (failure instanceof BackendError && failure.code === 'version_conflict') {
        await reload();
        setNotice(
          'Someone else changed this plan while you were editing. The latest version is loaded; make your change again.',
        );
        return undefined;
      }
      return `Nothing changed: ${planError(failure)}`;
    }
    toast(`${plan.name} saved on ${site.name}.`);
    onClose();
    void reload();
    return undefined;
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Edit plan</DialogTitle>
          <DialogDescription>
            {site.name} · {leadTypeLabel(plan.leadType)}
          </DialogDescription>
        </DialogHeader>
        {notice ? (
          <p role="alert" className="text-sm text-destructive">
            {notice}
          </p>
        ) : null}
        {model || error ? (
          <PlanEditor
            key={plan.version}
            leadType={plan.leadType}
            initial={plan}
            catalog={catalog}
            documentTypes={PLAN_DOCUMENT_TYPES}
            onSave={save}
          />
        ) : (
          <LoadingSkeleton label="Loading the plan" variant="list" />
        )}
      </DialogContent>
    </Dialog>
  );
}

/**
 * Adds the plan to other sites, turned off. The site's own plan properties
 * (the website link among them) and the commission are not copied, so nothing
 * is offered to customers until someone finishes the plan there.
 */
function CopyPlanDialog({
  source: { site, plan },
  targets,
  token,
  onClose,
  onChanged,
}: {
  source: SitePlan;
  targets: readonly StaffWorkspace[];
  token: string;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [chosen, setChosen] = useState<readonly string[]>([]);
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<readonly string[]>([]);
  const [completed, setCompleted] = useState<readonly string[]>([]);

  async function submit() {
    setBusy(true);
    setProblems([]);
    const sites = targets.filter((entry) => chosen.includes(entry.id));
    const failed = await copyToSites(
      sites,
      (target) =>
        createPlan(token, target.id, {
          leadType: plan.leadType,
          name: plan.name,
          priceMinor: plan.priceMinor,
          currency: plan.currency,
          billingPeriod: plan.billingPeriod,
          paymentRequired: plan.paymentRequired,
          requiredDocuments: plan.requiredDocuments,
          active: false,
        }),
      planError,
    );
    onChanged();
    if (!failed.length) {
      toast(`${plan.name} added to ${sites.map((entry) => entry.name).join(', ')}, turned off.`);
      onClose();
      return;
    }
    setCompleted((previous) => [
      ...previous,
      ...sites.filter((site) => !failed.some(({ id }) => id === site.id)).map(({ name }) => name),
    ]);
    setChosen(failed.map((entry) => entry.id));
    setProblems(failed.map((entry) => entry.text));
    setBusy(false);
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Copy {plan.name}</DialogTitle>
          <DialogDescription>
            From {site.name}. The copy starts turned off, so customers don’t see it until you turn
            it on. Plan properties and commission are not copied.
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-5"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <div className="crm-insight-surface crm-insight-filter p-3 text-[13px]">
            <p className="font-medium">Copy preview</p>
            <p className="mt-1 text-muted-foreground">
              {plan.name} · {leadTypeLabel(plan.leadType)} · Turned off
            </p>
          </div>
          <SiteChoices sites={targets} chosen={chosen} disabled={busy} onChange={setChosen} />
          <CopyOutcome completed={completed} problems={problems} />
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
              Close
            </Button>
            <Button type="submit" disabled={busy || !chosen.length}>
              {busy ? 'Copying…' : 'Copy plan'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

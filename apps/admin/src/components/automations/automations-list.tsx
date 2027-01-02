'use client';

import { useId, useMemo, useRef, useState, type JSX, type ReactNode } from 'react';
import {
  APPLICATION_EMAIL_TEMPLATES,
  CUSTOMER_EMAIL_TEMPLATE_LABELS,
  type ApplicationEmailTemplate,
  type AutomationKey,
  type FlowCatalogResponse,
  type FlowDraft,
  type FlowLeadCountsResponse,
  type FlowListItem,
  type FlowListResponse,
  type FlowSummary,
} from '@gt-sales/contracts';
import { Button, Input, Switch, cn } from '@gt-sales/ui';
import { ChevronRightIcon, SearchIcon, WorkflowIcon, ZapIcon } from 'lucide-react';
import Link from 'next/link';

import {
  getAutomationCatalog,
  listAutomations,
  restoreAutomation,
  updateAutomation,
} from '../../lib/api';
import { dateTimeLabel, relativeTime } from '../../lib/dates';
import { describeError } from '../../lib/error-text';
import { useResource } from '../../lib/use-resource';
import { EmptyState } from '../affect/empty-state-clean';
import { AskAiButton } from './ask-ai-button';
import { LoadingSkeleton } from '../crm/loading-skeleton';
import { useStaffSession } from '../staff-session-provider';
import { NEEDS_INTEGRATIONS, SIGNED_OUT, changeError } from './change-error';
import { LeadCountsLine, busiestDay, leadCountsOf, useLeadCounts } from './flow-leads';
import {
  customerEmails,
  describeSteps,
  describeTrigger,
  flowStatusChip,
  flowTitle,
  namesFromCatalog,
  namesFromCode,
  overlapText,
  type FlowNames,
} from './flow-words';
import { triggerLeadTypes, usedLeadTypes } from './lead-type-choices';
import { ModuleTabs } from './module-tabs';
import { NewAutomation } from './new-automation';
import { Notice } from './notice';
import { STEP_ICONS } from './step-icons';
import { CUSTOMER_EMAIL_STEPS, hasStep } from './step-status';
import { TurnOffDialog } from './turn-off-dialog';
import { TurnOnDialog } from './turn-on-dialog';
import { useAutomations } from './use-automations';
import { useCreateAutomation } from './use-site';
import './automation-ui.css';

type StateFilter = 'all' | 'on' | 'off';

/** The parts of a row that are words, so search looks at what the person reads. */
function rowText(flow: FlowListItem, names: FlowNames): { when: string; does: string | null } {
  const trigger = flow.outline?.trigger ?? flow.trigger;
  return {
    when: trigger ? describeTrigger(trigger, names) : 'Not set up yet',
    does:
      flow.outline && flow.outline.steps.length > 0
        ? describeSteps(flow.outline.steps, names)
        : null,
  };
}

/** A ready-made email for leads this website has never received, and not in use. */
function isForOtherWebsites(flow: FlowListItem, used: readonly string[] | undefined): boolean {
  if (flow.origin !== 'builtin' || flow.enabled || flow.needsAttention || !used) return false;
  const types = triggerLeadTypes(flow.outline?.trigger ?? flow.trigger);
  return types.length > 0 && !types.some((type) => used.includes(type));
}

function AutomationRow({
  workspaceSlug,
  flow,
  names,
  counts,
  most,
  canManage,
  onToggle,
}: {
  workspaceSlug: string;
  flow: FlowListItem;
  names: FlowNames;
  counts: FlowLeadCountsResponse | undefined;
  most: number;
  canManage: boolean;
  onToggle(key: AutomationKey, enabled: boolean, paused?: boolean): Promise<string | undefined>;
}): JSX.Element {
  const [saving, setSaving] = useState<boolean>();
  const [asking, setAsking] = useState(false);
  const [askingOff, setAskingOff] = useState(false);
  const [error, setError] = useState<string>();
  const href = `/w/${workspaceSlug}/automations/${flow.key}`;
  const title = flowTitle(flow);
  const { when, does } = rowText(flow, names);
  const chip = flowStatusChip(flow);
  const first = flow.outline?.steps[0];
  const Icon = first ? STEP_ICONS[first.kind] : ZapIcon;
  const on = saving ?? flow.enabled;
  const unfinished = flow.activeVersion === null && !flow.enabled;
  const sequence = Boolean(flow.outline?.campaign);
  const inside = leadCountsOf(counts, flow.key);
  const waiting = inside ? inside.inside + inside.startingLater : 0;
  // Without the counts there may be leads inside, so turning it off asks.
  const mayHoldLeads = counts === undefined || waiting > 0;

  async function change(enabled: boolean, paused?: boolean) {
    if (saving !== undefined) return;
    setError(undefined);
    setSaving(enabled);
    const refusal = await onToggle(flow.key, enabled, paused);
    setSaving(undefined);
    setError(refusal);
    if (refusal === undefined) {
      setAsking(false);
      setAskingOff(false);
    }
  }

  return (
    <li className="relative grid grid-cols-[auto_minmax(0,1fr)] items-start gap-3 px-3 py-3 transition-colors hover:bg-muted/40 sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:px-4">
      <span
        aria-hidden="true"
        className={cn(
          'mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg',
          on ? 'bg-crm-chip text-crm-chip-foreground' : 'bg-muted text-muted-foreground',
        )}
      >
        <Icon className="size-4" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <Link
            href={href}
            className="font-medium break-words outline-none after:absolute after:inset-0 focus-visible:after:rounded-lg focus-visible:after:ring-[3px] focus-visible:after:ring-ring/50"
          >
            {title}
          </Link>
          {sequence ? (
            <span className="rounded-full bg-crm-chip px-2 py-0.5 text-xs text-crm-chip-foreground">
              Email sequence
            </span>
          ) : null}
          {flow.paused ? (
            <span className="rounded-full border px-2 py-0.5 text-xs text-muted-foreground">
              Paused
            </span>
          ) : null}
          {chip ? (
            <span
              className={cn(
                'rounded-full border px-2 py-0.5 text-xs',
                chip.tone === 'warning'
                  ? 'border-(--crm-warning)/30 bg-(--crm-warning-surface) font-medium text-(--crm-warning)'
                  : 'text-muted-foreground',
              )}
            >
              {chip.label}
            </span>
          ) : null}
        </div>
        <p className="mt-0.5 text-sm text-muted-foreground">
          {when}
          {does ? (
            <>
              {' '}
              <span aria-hidden="true">→</span>
              <span className="sr-only">then:</span> {does}
            </>
          ) : null}
        </p>
        {flow.lastRunAt === null ? null : (
          <p className="mt-0.5 text-xs text-muted-foreground">
            Last ran{' '}
            <time dateTime={flow.lastRunAt} title={dateTimeLabel(flow.lastRunAt)}>
              {relativeTime(flow.lastRunAt)}
            </time>
            , {flow.runCount} {flow.runCount === 1 ? 'time' : 'times'} so far
          </p>
        )}
        <LeadCountsLine counts={counts} flowKey={flow.key} most={most} />
        {error && !asking && !askingOff ? (
          <p role="alert" className="mt-1 text-sm text-destructive">
            {error}
          </p>
        ) : null}
      </div>
      <div className="relative z-10 col-start-2 flex w-fit shrink-0 items-center gap-2 sm:col-start-auto sm:pt-1.5">
        {unfinished ? (
          canManage ? (
            <Button asChild size="sm" variant="outline">
              <Link href={href} aria-label={`Finish setting up ${title}`}>
                Finish setup
              </Link>
            </Button>
          ) : null
        ) : (
          <>
            {canManage && sequence && flow.enabled ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={saving !== undefined}
                aria-label={flow.paused ? `Start ${title} again` : `Pause ${title}`}
                onClick={() => void change(true, !flow.paused)}
              >
                {flow.paused ? 'Start again' : 'Pause'}
              </Button>
            ) : null}
            <span aria-hidden="true" className="text-sm text-muted-foreground">
              {on ? 'On' : 'Off'}
            </span>
            <Switch
              aria-label={title}
              checked={on}
              disabled={!canManage || saving !== undefined}
              onCheckedChange={(enabled) => {
                const emailsCustomers =
                  !flow.outline || hasStep(flow.outline.steps, CUSTOMER_EMAIL_STEPS);
                setError(undefined);
                if (enabled && (emailsCustomers || flow.hasDraft)) setAsking(true);
                // Turning a sequence off takes out the leads in it: offer to pause.
                else if (!enabled && sequence && mayHoldLeads) setAskingOff(true);
                else void change(enabled);
              }}
            />
          </>
        )}
      </div>
      <TurnOffDialog
        open={askingOff}
        title={title}
        leads={counts ? waiting : undefined}
        paused={flow.paused}
        busy={saving !== undefined}
        error={error}
        onPause={() => void change(true, true)}
        onTurnOff={() => void change(false)}
        onClose={() => {
          setAskingOff(false);
          setError(undefined);
        }}
      />
      <TurnOnDialog
        open={asking}
        title={title}
        sentence={does ? `${when}: ${does.charAt(0).toLowerCase()}${does.slice(1)}` : when}
        emails={customerEmails(flow.outline?.steps ?? [], names)}
        emailsCustomers={!flow.outline || hasStep(flow.outline.steps, CUSTOMER_EMAIL_STEPS)}
        builtIn={flow.origin === 'builtin'}
        busy={saving !== undefined}
        error={error}
        note={
          flow.hasDraft ? (
            <>
              It also has changes that are not live yet. Turning it on here leaves them out.{' '}
              <Link
                href={href}
                className="font-medium text-foreground underline underline-offset-2"
              >
                Look at the changes first
              </Link>
            </>
          ) : undefined
        }
        onConfirm={() => void change(true)}
        onClose={() => {
          setAsking(false);
          setError(undefined);
        }}
      />
    </li>
  );
}

function Group({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  children: ReactNode;
}): JSX.Element {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <div>
        <h2 id={id} className="text-sm font-semibold">
          {title}
        </h2>
        {hint ? <p className="text-sm text-muted-foreground">{hint}</p> : null}
      </div>
      {children}
    </section>
  );
}

const ROWS = 'crm-automation-list divide-y overflow-hidden rounded-xl border bg-card';

/** A quiet row that opens what most people never need: other websites' emails, archived ones. */
function Disclosure({
  label,
  open,
  onToggle,
  children,
}: {
  label: string;
  open: boolean;
  onToggle(): void;
  children: ReactNode;
}): JSX.Element {
  const id = useId();
  return (
    <section className="flex flex-col gap-2">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        className="flex w-fit items-center gap-1.5 rounded-md text-sm font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
        onClick={onToggle}
      >
        <ChevronRightIcon
          aria-hidden="true"
          className={cn(
            'size-4 transition-transform motion-reduce:transition-none',
            open && 'rotate-90',
          )}
        />
        {label}
      </button>
      <div id={id} hidden={!open} className="flex flex-col gap-2">
        {open ? children : null}
      </div>
    </section>
  );
}

type ArchivedState = {
  status: 'loading' | 'loaded' | 'failed';
  flows: FlowSummary[];
  nextBefore: AutomationKey | null;
  message?: string;
  failedBefore?: AutomationKey | undefined;
};

function Archived({
  canManage,
  loadPage,
  onRestore,
}: {
  canManage: boolean;
  loadPage(before?: AutomationKey): Promise<FlowListResponse>;
  onRestore(key: AutomationKey): Promise<string | undefined>;
}): JSX.Element {
  const [state, setState] = useState<ArchivedState>();
  const [notice, setNotice] = useState<string>();
  const request = useRef(0);

  async function load(before: AutomationKey | undefined, kept: FlowSummary[]) {
    const current = ++request.current;
    setState({ status: 'loading', flows: kept, nextBefore: null });
    try {
      const page = await loadPage(before);
      if (request.current !== current) return;
      setState({
        status: 'loaded',
        flows: [...kept, ...page.automations],
        nextBefore: page.nextBefore,
      });
    } catch (caught) {
      if (request.current !== current) return;
      setState({
        status: 'failed',
        flows: kept,
        nextBefore: null,
        message: describeError(caught, 'load the archived automations'),
        failedBefore: before,
      });
    }
  }

  async function restore(key: AutomationKey) {
    setNotice(undefined);
    const refusal = await onRestore(key);
    if (refusal === undefined) void load(undefined, []);
    else setNotice(refusal);
  }

  const failure = notice ?? state?.message;
  return (
    <Disclosure
      label="Archived"
      open={state !== undefined}
      onToggle={() => {
        if (state === undefined) void load(undefined, []);
        else {
          request.current += 1;
          setState(undefined);
        }
      }}
    >
      {failure ? (
        <div
          role="alert"
          className="crm-automation-list flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-card p-3 text-[13px]"
        >
          {failure}
          {state?.status === 'failed' ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void load(state.failedBefore, state.flows)}
            >
              Try again
            </Button>
          ) : null}
        </div>
      ) : null}
      {state && state.flows.length > 0 ? (
        <ul aria-label="Archived automations" className={cn(ROWS, 'text-sm')}>
          {state.flows.map((flow) => (
            <li key={flow.key} className="flex items-center gap-3 px-4 py-2.5">
              <span className="mr-auto min-w-0 break-words">{flowTitle(flow)}</span>
              {canManage ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  aria-label={`Restore ${flowTitle(flow)}`}
                  onClick={() => void restore(flow.key)}
                >
                  Restore
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {state?.status === 'loaded' && state.flows.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing is archived.</p>
      ) : null}
      {state?.status === 'loading' ? (
        <LoadingSkeleton label="Loading the archived automations…" variant="list" />
      ) : null}
      {state?.nextBefore ? (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="w-fit"
          onClick={() => void load(state.nextBefore ?? undefined, state.flows)}
        >
          Show more
        </Button>
      ) : null}
    </Disclosure>
  );
}

const HIRING_EMAILS: Readonly<Record<ApplicationEmailTemplate, string>> = {
  application_received: 'When someone applies for a job',
  application_rejected: 'When an application is moved to Rejected',
};

function HiringEmails({
  workspaceSlug,
  hasSender,
}: {
  workspaceSlug: string;
  hasSender: boolean;
}): JSX.Element {
  return (
    <Group title="Hiring emails" hint="These are always sent, so they have no switch.">
      <ul className={ROWS}>
        {APPLICATION_EMAIL_TEMPLATES.map((template) => (
          <li
            key={template}
            className="relative flex items-center gap-3 px-4 py-3 text-sm hover:bg-muted/40"
          >
            <div className="min-w-0 flex-1">
              <Link
                href={`/w/${workspaceSlug}/settings/email?template=${template}`}
                className="font-medium outline-none after:absolute after:inset-0 focus-visible:underline"
              >
                {CUSTOMER_EMAIL_TEMPLATE_LABELS[template]}
              </Link>
              <p className="text-muted-foreground">{HIRING_EMAILS[template]}</p>
            </div>
            <span className="shrink-0 text-muted-foreground">
              {hasSender ? 'Always on' : 'Needs a sender'}
            </span>
          </li>
        ))}
      </ul>
    </Group>
  );
}

/**
 * The website's automations as sentences with a switch: the team's own, then
 * the ready-made customer emails. What this website has no use for, and
 * what is archived, stays folded away.
 */
export function AutomationsList({
  workspaceSlug,
  data,
  catalog,
  counts,
  showHiringEmails,
  onToggle,
  onCreate,
  loadArchived,
  onRestore,
}: {
  workspaceSlug: string;
  data: FlowListResponse;
  catalog: FlowCatalogResponse | undefined;
  /** How many leads are in each; the list reads without it. */
  counts?: FlowLeadCountsResponse | undefined;
  showHiringEmails: boolean;
  onToggle(key: AutomationKey, enabled: boolean, paused?: boolean): Promise<string | undefined>;
  onCreate(name: string, draft: FlowDraft | null): Promise<string | undefined>;
  loadArchived(before?: AutomationKey): Promise<FlowListResponse>;
  onRestore(key: AutomationKey): Promise<string | undefined>;
}): JSX.Element {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<StateFilter>('all');
  const [showOther, setShowOther] = useState(false);
  const names = useMemo(() => (catalog ? namesFromCatalog(catalog) : namesFromCode()), [catalog]);
  const used = usedLeadTypes(catalog);

  const term = query.trim().toLowerCase();
  const filtering = term !== '' || filter !== 'all';
  const matches = (flow: FlowListItem) => {
    if (filter !== 'all' && flow.enabled !== (filter === 'on')) return false;
    if (!term) return true;
    const { when, does } = rowText(flow, names);
    return [flowTitle(flow), flow.name, flow.description ?? '', when, does ?? ''].some((text) =>
      text.toLowerCase().includes(term),
    );
  };
  const flows = data.automations;
  const other = flows.filter((flow) => isForOtherWebsites(flow, used));
  const main = flows.filter((flow) => !other.includes(flow));
  const onCount = main.filter((flow) => flow.enabled).length;
  const builtIn = main.filter((flow) => flow.origin === 'builtin' && matches(flow));
  const custom = main.filter((flow) => flow.origin === 'custom' && matches(flow));
  const otherShown = other.filter(matches);
  const nothing = builtIn.length + custom.length + (filtering ? otherShown.length : 0) === 0;

  const most = busiestDay(counts);
  const rows = (shown: readonly FlowListItem[]) => (
    <ul className={ROWS}>
      {shown.map((flow) => (
        <AutomationRow
          key={flow.key}
          workspaceSlug={workspaceSlug}
          flow={flow}
          names={names}
          counts={counts}
          most={most}
          canManage={data.canManage}
          onToggle={onToggle}
        />
      ))}
    </ul>
  );
  const actions = data.canManage ? (
    <>
      <AskAiButton>Make with AI</AskAiButton>
      <NewAutomation catalog={catalog} onCreate={onCreate} />
    </>
  ) : null;

  return (
    <div className="flex flex-col gap-6">
      <ModuleTabs workspaceSlug={workspaceSlug} current="automations" actions={actions} />
      {data.canManage ? null : (
        <p className="text-sm text-muted-foreground">{NEEDS_INTEGRATIONS}</p>
      )}
      {data.hasSender ? null : (
        <Notice>
          Emails can’t be sent yet.{' '}
          <Link
            href={`/w/${workspaceSlug}/settings/email`}
            className="font-medium underline underline-offset-2"
          >
            Set up the sender address
          </Link>
        </Notice>
      )}
      {data.warnings.map((warning) => (
        <Notice
          key={`${warning.event.kind}:${warning.event.leadType}:${
            warning.event.kind === 'stage_entered' ? warning.event.stage : ''
          }`}
        >
          {overlapText(warning, names)}
        </Notice>
      ))}

      <div className="crm-automation-toolbar flex flex-wrap items-center gap-3 rounded-xl border p-2.5">
        <p className="ml-1 mr-auto text-sm text-muted-foreground">
          <strong className="font-semibold text-foreground">{onCount}</strong> of {main.length}{' '}
          {main.length === 1 ? 'is' : 'are'} on
        </p>
        <div role="group" aria-label="Show" className="flex rounded-lg bg-muted p-0.5">
          {(
            [
              ['all', 'All'],
              ['on', 'On'],
              ['off', 'Off'],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={filter === value}
              className="h-7 rounded-md px-3 text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-pressed:font-medium aria-pressed:text-foreground"
              onClick={() => setFilter(value)}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="relative w-full sm:w-60">
          <SearchIcon
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            type="search"
            aria-label="Search automations"
            placeholder="Search automations"
            className="h-8 bg-card pl-9"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
      </div>

      {filtering && nothing ? (
        <EmptyState
          className="rounded-xl border bg-card"
          icon={<SearchIcon />}
          title="No automation matches"
          action={
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                setQuery('');
                setFilter('all');
              }}
            >
              Show all
            </Button>
          }
        />
      ) : (
        <>
          {custom.length > 0 ? <Group title="Made by your team">{rows(custom)}</Group> : null}
          {builtIn.length > 0 ? (
            <Group
              title="Ready-made customer emails"
              hint="Already written for you. Turn on the ones you want."
            >
              {rows(builtIn)}
            </Group>
          ) : null}
          {custom.length === 0 && !filtering ? (
            <Group title="Made by your team">
              <EmptyState
                className="rounded-xl border bg-card py-8"
                icon={<WorkflowIcon />}
                title="None yet"
                text="Start from a ready-made idea, like emailing the team about new leads."
              />
            </Group>
          ) : null}
          {otherShown.length > 0 ? (
            <Disclosure
              label={`Not used on this website (${otherShown.length})`}
              open={showOther || filtering}
              onToggle={() => setShowOther(!showOther)}
            >
              {rows(otherShown)}
            </Disclosure>
          ) : null}
        </>
      )}

      {showHiringEmails && !filtering ? (
        <HiringEmails workspaceSlug={workspaceSlug} hasSender={data.hasSender} />
      ) : null}
      {filtering ? null : (
        <Archived canManage={data.canManage} loadPage={loadArchived} onRestore={onRestore} />
      )}
    </div>
  );
}

/** The Automations page for one website, loaded and wired to the backend. */
export function SiteAutomations({ workspaceSlug }: { workspaceSlug: string }): JSX.Element {
  const staff = useStaffSession();
  const onCreate = useCreateAutomation(workspaceSlug);
  const workspace = staff.workspaces.find((item) => item.slug === workspaceSlug);
  const workspaceId = workspace?.id;
  const accessToken = staff.accessToken;
  const { data, reload, replace, error, failure } = useAutomations(workspaceId);
  // The list reads without it (keys and all lead types then); it names plans,
  // people and emails, and says which leads this website gets.
  const loadCatalog = useMemo(
    () =>
      accessToken && workspaceId ? () => getAutomationCatalog(accessToken, workspaceId) : undefined,
    [accessToken, workspaceId],
  );
  const catalog = useResource(loadCatalog);
  const counts = useLeadCounts(workspaceSlug);

  async function onToggle(
    key: AutomationKey,
    enabled: boolean,
    paused?: boolean,
  ): Promise<string | undefined> {
    if (!accessToken || !workspaceId) return SIGNED_OUT;
    try {
      const { automation } = await updateAutomation(accessToken, workspaceId, key, {
        enabled,
        ...(paused === undefined ? {} : { paused }),
      });
      replace(automation);
      // The overlap warnings follow what is on.
      void reload();
      void counts.reload();
      return undefined;
    } catch (caught) {
      return changeError(caught);
    }
  }

  async function loadArchived(before?: AutomationKey): Promise<FlowListResponse> {
    if (!accessToken || !workspaceId) throw new Error('signed out');
    return listAutomations(accessToken, workspaceId, {
      archived: '1',
      ...(before ? { before } : {}),
    });
  }

  async function onRestore(key: AutomationKey): Promise<string | undefined> {
    if (!accessToken || !workspaceId) return SIGNED_OUT;
    try {
      await restoreAutomation(accessToken, workspaceId, key);
      await reload();
      return undefined;
    } catch (caught) {
      return changeError(caught, 'restore the automation');
    }
  }

  // Wait for the catalogue too (or its failure): the groups depend on it, and
  // a list that regroups itself a moment later is hard to follow.
  if (!data || (!catalog.data && !catalog.error)) {
    return (
      <div className="flex flex-col gap-6">
        <ModuleTabs workspaceSlug={workspaceSlug} current="automations" />
        {error ? (
          <div className="flex flex-col items-start gap-2">
            <p role="alert" className="text-sm text-destructive">
              {describeError(failure ?? error, 'load the automations')}
            </p>
            <Button type="button" size="sm" variant="outline" onClick={() => void reload()}>
              Try again
            </Button>
          </div>
        ) : (
          <LoadingSkeleton label="Loading the automations…" variant="list" />
        )}
      </div>
    );
  }

  return (
    <AutomationsList
      workspaceSlug={workspaceSlug}
      data={data}
      catalog={catalog.data}
      counts={counts.data}
      showHiringEmails={workspace?.roles.includes('owner') ?? false}
      onToggle={onToggle}
      onCreate={onCreate}
      loadArchived={loadArchived}
      onRestore={onRestore}
    />
  );
}

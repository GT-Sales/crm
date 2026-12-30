'use client';

import { useMemo, useState, type JSX } from 'react';
import {
  campaignLeadStatusSchema,
  type CampaignLeadStatus,
  type CampaignSummary,
  type FlowCatalogResponse,
  type FlowLeadCountsResponse,
} from '@gt-sales/contracts';
import {
  Button,
  NativeSelect,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@gt-sales/ui';
import { MegaphoneIcon, UsersIcon } from 'lucide-react';
import Link from 'next/link';

import {
  listCampaignLeads,
  listCampaigns,
  pickLeadCampaign,
  updateAutomation,
} from '../../lib/api';
import { describeError } from '../../lib/error-text';
import { toast } from '../../lib/toast';
import { useResource } from '../../lib/use-resource';
import { EmptyState } from '../affect/empty-state-clean';
import { LoadingSkeleton } from '../crm/loading-skeleton';
import { PageHeader } from '../page-header';
import { AddLeadsDialog } from './add-leads-dialog';
import { AskAiButton } from './ask-ai-button';
import { campaignStartText, nextText, plural, progressText } from './campaign-words';
import { NEEDS_INTEGRATIONS, SIGNED_OUT, changeError } from './change-error';
import { DayBars, busiestDay, leadCountsOf, useLeadCounts, zoneCity } from './flow-leads';
import { namesFromCatalog, namesFromCode } from './flow-words';
import { ModuleTabs } from './module-tabs';
import { TurnOffDialog } from './turn-off-dialog';
import { TurnOnDialog } from './turn-on-dialog';
import { useAutomationSite, useCatalog } from './use-site';
import './automation-ui.css';

const DESCRIPTION = 'Email series for your leads. A lead is in one campaign at a time.';
const FRAME = 'crm-automation-list overflow-x-auto rounded-xl border bg-card';

/** A count's second line, when it says something: "3 got no email". */
const noted = (count: number | undefined, text: string): string | undefined =>
  count ? `${count.toLocaleString()} ${text}` : undefined;

function CountCell({ value, note }: { value: number; note?: string | undefined }): JSX.Element {
  return (
    <TableCell className="text-right tabular-nums">
      {value.toLocaleString()}
      {note ? <span className="block text-xs text-muted-foreground">{note}</span> : null}
    </TableCell>
  );
}

function CampaignRow({
  workspaceSlug,
  campaign,
  leadCounts,
  canManage,
  onToggle,
}: {
  workspaceSlug: string;
  campaign: CampaignSummary;
  /** Undefined while they are not known: the columns by day are left out. */
  leadCounts: FlowLeadCountsResponse | undefined;
  canManage: boolean;
  onToggle(enabled: boolean, paused?: boolean): Promise<string | undefined>;
}): JSX.Element {
  const [asking, setAsking] = useState(false);
  const [askingOff, setAskingOff] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const href = `/w/${workspaceSlug}/automations/${campaign.key}`;
  const { counts } = campaign;
  const inside = counts.active + counts.scheduled;
  const byDay = leadCountsOf(leadCounts, campaign.key);

  async function change(enabled: boolean, paused?: boolean) {
    setSaving(true);
    setError(undefined);
    const refusal = await onToggle(enabled, paused);
    setSaving(false);
    setError(refusal);
    if (refusal === undefined) {
      setAsking(false);
      setAskingOff(false);
    }
  }

  return (
    <TableRow>
      <TableCell className="min-w-48">
        <Link href={href} className="font-medium underline-offset-2 hover:underline">
          {campaign.name}
        </Link>
        <span className="block text-muted-foreground">
          {campaignStartText(campaign)}
          {campaign.emails > 0 ? `, up to ${plural(campaign.emails, 'email')}` : ''}
        </span>
        {error && !asking && !askingOff ? (
          <span role="alert" className="block text-destructive">
            {error}
          </span>
        ) : null}
      </TableCell>
      <CountCell value={counts.active} note={noted(counts.scheduled, 'starting later')} />
      {leadCounts ? (
        <>
          <CountCell value={byDay?.cameIn.at(-1) ?? 0} />
          <TableCell className="text-right tabular-nums">
            <span className="inline-flex items-center justify-end gap-2.5">
              {(byDay?.total ?? 0).toLocaleString()}
              <DayBars
                days={leadCounts.days}
                cameIn={byDay?.cameIn ?? leadCounts.days.map(() => 0)}
                most={busiestDay(leadCounts)}
              />
            </span>
          </TableCell>
        </>
      ) : null}
      <CountCell value={counts.finished} note={noted(counts.finishedNoEmail, 'got no email')} />
      <CountCell value={counts.stopped} note={noted(counts.switchedOff, 'by turning it off')} />
      <TableCell className="text-right tabular-nums">{counts.replied}</TableCell>
      <TableCell className="text-right tabular-nums">{counts.emailsSent}</TableCell>
      <TableCell className="text-right">
        {campaign.activeVersion === null ? (
          <Button asChild size="sm" variant="outline">
            <Link href={href}>{canManage ? 'Finish setup' : 'Look'}</Link>
          </Button>
        ) : (
          <div className="flex items-center justify-end gap-2">
            {canManage && campaign.enabled ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={saving}
                aria-label={
                  campaign.paused ? `Start ${campaign.name} again` : `Pause ${campaign.name}`
                }
                onClick={() => void change(true, !campaign.paused)}
              >
                {campaign.paused ? 'Start again' : 'Pause'}
              </Button>
            ) : null}
            <span className="text-muted-foreground">
              {campaign.paused ? (
                'Paused'
              ) : (
                <span aria-hidden="true">{campaign.enabled ? 'On' : 'Off'}</span>
              )}
            </span>
            <Switch
              aria-label={campaign.name}
              checked={campaign.enabled}
              disabled={!canManage || saving}
              onCheckedChange={(enabled) => {
                setError(undefined);
                if (enabled) setAsking(true);
                else if (inside > 0) setAskingOff(true);
                else void change(false);
              }}
            />
          </div>
        )}
        <TurnOnDialog
          open={asking}
          title={campaign.name}
          sentence={`${campaign.name}: ${campaignStartText(campaign).toLowerCase()}, up to ${plural(campaign.emails, 'email')} for each lead`}
          builtIn={false}
          busy={saving}
          error={error}
          onConfirm={() => void change(true)}
          onClose={() => {
            setAsking(false);
            setError(undefined);
          }}
        />
        <TurnOffDialog
          open={askingOff}
          title={campaign.name}
          leads={inside}
          paused={campaign.paused}
          busy={saving}
          error={error}
          onPause={() => void change(true, true)}
          onTurnOff={() => void change(false)}
          onClose={() => {
            setAskingOff(false);
            setError(undefined);
          }}
        />
      </TableCell>
    </TableRow>
  );
}

const STATUSES: readonly { value: CampaignLeadStatus; label: string }[] = [
  { value: 'active', label: 'In it now' },
  { value: 'scheduled', label: 'Starting later' },
  { value: 'finished', label: 'Finished' },
  { value: 'stopped', label: 'Stopped' },
];

/** The leads of one campaign, how far each is and what comes next. */
function CampaignPeople({
  workspaceSlug,
  campaigns,
  catalog,
  canPick,
  canManage,
  onChanged,
}: {
  workspaceSlug: string;
  campaigns: readonly CampaignSummary[];
  catalog: FlowCatalogResponse | undefined;
  canPick: boolean;
  canManage: boolean;
  onChanged(): void;
}): JSX.Element {
  const { accessToken, workspaceId } = useAutomationSite(workspaceSlug);
  const [picked, setPicked] = useState<string>();
  const [status, setStatus] = useState<CampaignLeadStatus>('active');
  const [offset, setOffset] = useState(0);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState<string>();
  const [problem, setProblem] = useState<string>();
  const campaign =
    campaigns.find((entry) => entry.key === picked) ??
    campaigns.find((entry) => entry.counts.active > 0) ??
    campaigns[0];
  const key = campaign?.key;
  const load = useMemo(
    () =>
      accessToken && workspaceId && key
        ? () => listCampaignLeads(accessToken, workspaceId, key, { status, offset })
        : undefined,
    [accessToken, workspaceId, key, status, offset],
  );
  const { data, error, failure, reload } = useResource(load);
  const names = catalog ? namesFromCatalog(catalog) : namesFromCode();

  async function takeOut(leadId: string) {
    if (!accessToken || !workspaceId || !key) return;
    setBusy(leadId);
    setProblem(undefined);
    try {
      await pickLeadCampaign(accessToken, workspaceId, leadId, null, key);
      toast('Taken out. No more emails from this campaign.');
      await reload();
      onChanged();
    } catch (caught) {
      setProblem(describeError(caught, 'take the lead out'));
    } finally {
      setBusy(undefined);
    }
  }

  return (
    <section aria-labelledby="campaign-people" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-3">
        <h2 id="campaign-people" className="mr-auto text-base font-semibold">
          Who is in a campaign
        </h2>
        <NativeSelect
          aria-label="Campaign"
          className="w-auto"
          value={key ?? ''}
          onChange={(event) => {
            setPicked(event.target.value);
            setOffset(0);
          }}
        >
          {campaigns.map((entry) => (
            <option key={entry.key} value={entry.key}>
              {entry.name}
            </option>
          ))}
        </NativeSelect>
        <NativeSelect
          aria-label="Show"
          className="w-auto"
          value={status}
          onChange={(event) => {
            setStatus(campaignLeadStatusSchema.parse(event.target.value));
            setOffset(0);
          }}
        >
          {STATUSES.map((entry) => (
            <option key={entry.value} value={entry.value}>
              {entry.label}
            </option>
          ))}
        </NativeSelect>
        {canManage && campaign ? (
          <Button
            type="button"
            variant="outline"
            disabled={!campaign.enabled}
            title={campaign.enabled ? undefined : 'Turn the campaign on first'}
            onClick={() => setAdding(true)}
          >
            <UsersIcon aria-hidden="true" />
            Add many leads
          </Button>
        ) : null}
      </div>
      {problem ? (
        <p role="alert" className="text-sm text-destructive">
          {problem}
        </p>
      ) : null}
      {error && !data ? (
        <p role="alert" className="text-sm text-destructive">
          {describeError(failure, 'load the leads')}
        </p>
      ) : !data ? (
        <LoadingSkeleton label="Loading the leads…" variant="list" />
      ) : data.leads.length === 0 ? (
        <EmptyState
          className="rounded-xl border bg-card py-8"
          icon={<UsersIcon />}
          title="No leads here"
          text="Put its tag on a lead, or add many leads at once."
        />
      ) : (
        <div className={FRAME}>
          <Table className="text-[13px]">
            <TableHeader>
              <TableRow>
                <TableHead>Lead</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Progress</TableHead>
                <TableHead>Next</TableHead>
                <TableHead>
                  <span className="sr-only">Change</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.leads.map((lead) => (
                <TableRow key={lead.id}>
                  <TableCell>
                    <Link
                      href={`/w/${workspaceSlug}/leads/${lead.leadId}`}
                      className="font-medium underline-offset-2 hover:underline"
                    >
                      {lead.leadName ?? 'A lead'}
                    </Link>
                  </TableCell>
                  <TableCell>{names.stage(lead.leadType, lead.leadStage)}</TableCell>
                  <TableCell>{progressText(lead)}</TableCell>
                  <TableCell>{nextText(lead)}</TableCell>
                  <TableCell className="text-right">
                    {canPick && (lead.status === 'active' || lead.status === 'scheduled') ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={busy !== undefined}
                        aria-label={`Take ${lead.leadName ?? 'this lead'} out`}
                        onClick={() => void takeOut(lead.leadId)}
                      >
                        Take out
                      </Button>
                    ) : null}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {data && data.total > data.leads.length ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <span className="mr-auto">
            {offset + 1} to {offset + data.leads.length} of {data.total}
          </span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={offset === 0}
            onClick={() => setOffset(Math.max(0, offset - 50))}
          >
            Back
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={offset + data.leads.length >= data.total}
            onClick={() => setOffset(offset + 50)}
          >
            Next
          </Button>
        </div>
      ) : null}
      {adding && campaign ? (
        <AddLeadsDialog
          workspaceSlug={workspaceSlug}
          campaign={campaign}
          catalog={catalog}
          onClose={() => setAdding(false)}
          onAdded={() => {
            setAdding(false);
            void reload();
            onChanged();
          }}
        />
      ) : null}
    </section>
  );
}

/** Automations › Campaigns: every email series, how it is doing, and who is in it. */
export function CampaignsPage({ workspaceSlug }: { workspaceSlug: string }): JSX.Element {
  const { accessToken, workspaceId } = useAutomationSite(workspaceSlug);
  const load = useMemo(
    () => (accessToken && workspaceId ? () => listCampaigns(accessToken, workspaceId) : undefined),
    [accessToken, workspaceId],
  );
  const { data, error, failure, reload } = useResource(load);
  const catalog = useCatalog(workspaceSlug);
  const leadCounts = useLeadCounts(workspaceSlug);

  async function toggle(
    campaign: CampaignSummary,
    enabled: boolean,
    paused?: boolean,
  ): Promise<string | undefined> {
    if (!accessToken || !workspaceId) return SIGNED_OUT;
    try {
      await updateAutomation(accessToken, workspaceId, campaign.key, {
        enabled,
        ...(paused === undefined ? {} : { paused }),
      });
      await reload();
      void leadCounts.reload();
      return undefined;
    } catch (caught) {
      return changeError(caught);
    }
  }

  const templates = `/w/${workspaceSlug}/automations/templates`;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Campaigns"
        description={DESCRIPTION}
        actions={
          data?.canManage ? (
            <>
              <AskAiButton>Make with AI</AskAiButton>
              <Button asChild>
                <Link href={templates}>New campaign</Link>
              </Button>
            </>
          ) : null
        }
      />
      <ModuleTabs workspaceSlug={workspaceSlug} current="campaigns" />
      {!data ? (
        error ? (
          <div className="flex flex-col items-start gap-2">
            <p role="alert" className="text-sm text-destructive">
              {describeError(failure, 'load the campaigns')}
            </p>
            <Button type="button" size="sm" variant="outline" onClick={() => void reload()}>
              Try again
            </Button>
          </div>
        ) : (
          <LoadingSkeleton label="Loading the campaigns…" variant="list" />
        )
      ) : (
        <>
          {data.canManage ? null : (
            <p className="text-sm text-muted-foreground">{NEEDS_INTEGRATIONS}</p>
          )}
          {data.campaigns.length === 0 ? (
            <EmptyState
              className="rounded-xl border bg-card"
              icon={<MegaphoneIcon />}
              title="No campaigns yet"
              text="Start from a ready-made one, and change the emails to your own words."
              action={
                data.canManage ? (
                  <Button asChild size="sm" variant="outline">
                    <Link href={templates}>See the templates</Link>
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <>
              <div className={FRAME}>
                <Table className="text-[13px]">
                  <TableHeader>
                    <TableRow>
                      <TableHead>Campaign</TableHead>
                      <TableHead className="text-right">In it now</TableHead>
                      {leadCounts.data ? (
                        <>
                          <TableHead className="text-right">Came in today</TableHead>
                          <TableHead className="text-right">
                            Last {leadCounts.data.days.length} days
                          </TableHead>
                        </>
                      ) : null}
                      <TableHead className="text-right">Finished</TableHead>
                      <TableHead className="text-right">Stopped</TableHead>
                      <TableHead className="text-right">Replied</TableHead>
                      <TableHead className="text-right">Emails sent</TableHead>
                      <TableHead className="text-right">On or off</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.campaigns.map((campaign) => (
                      <CampaignRow
                        key={campaign.key}
                        workspaceSlug={workspaceSlug}
                        campaign={campaign}
                        leadCounts={leadCounts.data}
                        canManage={data.canManage}
                        onToggle={(enabled, paused) => toggle(campaign, enabled, paused)}
                      />
                    ))}
                  </TableBody>
                </Table>
              </div>
              {leadCounts.data ? (
                <p className="-mt-3 text-xs text-muted-foreground">
                  Each small bar is the leads that came in on one day, today last. Days follow{' '}
                  {zoneCity(leadCounts.data.timeZone)} time.
                </p>
              ) : null}
              <CampaignPeople
                workspaceSlug={workspaceSlug}
                campaigns={data.campaigns}
                catalog={catalog.data}
                canPick={data.canPick}
                canManage={data.canManage}
                onChanged={() => {
                  void reload();
                  void leadCounts.reload();
                }}
              />
            </>
          )}
        </>
      )}
    </div>
  );
}

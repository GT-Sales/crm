'use client';

import { useMemo, useState, type JSX } from 'react';
import {
  campaignLeadStatusSchema,
  type AutomationKey,
  type CampaignLeadStatus,
  type FlowCatalogResponse,
} from '@gt-sales/contracts';
import {
  Button,
  NativeSelect,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@gt-sales/ui';
import { UsersIcon } from 'lucide-react';
import Link from 'next/link';

import { listCampaignLeads, listCampaigns, pickLeadCampaign } from '../../lib/api';
import { describeError } from '../../lib/error-text';
import { toast } from '../../lib/toast';
import { useResource } from '../../lib/use-resource';
import { EmptyState } from '../affect/empty-state-clean';
import { LoadingSkeleton } from '../crm/loading-skeleton';
import { nextText, plural, progressText } from './campaign-words';
import { namesFromCatalog, namesFromCode } from './flow-words';
import { useAutomationSite } from './use-site';

const FRAME = 'crm-automation-list overflow-x-auto rounded-xl border bg-card';

const STATUSES: readonly { value: CampaignLeadStatus; label: string }[] = [
  { value: 'active', label: 'In it now' },
  { value: 'scheduled', label: 'Starting later' },
  { value: 'finished', label: 'Finished' },
  { value: 'stopped', label: 'Stopped' },
];

/** The leads of one email sequence, how far each is and what comes next. */
export function SequencePeople({
  workspaceSlug,
  flowKey,
  catalog,
  onChanged,
}: {
  workspaceSlug: string;
  flowKey: AutomationKey;
  catalog: FlowCatalogResponse | undefined;
  onChanged(): void;
}): JSX.Element {
  const { accessToken, workspaceId } = useAutomationSite(workspaceSlug);
  const [status, setStatus] = useState<CampaignLeadStatus>('active');
  const [offset, setOffset] = useState(0);
  const [busy, setBusy] = useState<string>();
  const [problem, setProblem] = useState<string>();
  const loadSummary = useMemo(
    () => (accessToken && workspaceId ? () => listCampaigns(accessToken, workspaceId) : undefined),
    [accessToken, workspaceId],
  );
  const summary = useResource(loadSummary);
  const campaign = summary.data?.campaigns.find((entry) => entry.key === flowKey);
  const canPick = summary.data?.canPick ?? false;
  const load = useMemo(
    () =>
      accessToken && workspaceId
        ? () => listCampaignLeads(accessToken, workspaceId, flowKey, { status, offset })
        : undefined,
    [accessToken, workspaceId, flowKey, status, offset],
  );
  const { data, error, failure, reload } = useResource(load);
  const names = catalog ? namesFromCatalog(catalog) : namesFromCode();

  async function takeOut(leadId: string) {
    if (!accessToken || !workspaceId) return;
    setBusy(leadId);
    setProblem(undefined);
    try {
      await pickLeadCampaign(accessToken, workspaceId, leadId, null, flowKey);
      toast('Taken out. No more emails from this sequence.');
      await reload();
      void summary.reload();
      onChanged();
    } catch (caught) {
      setProblem(describeError(caught, 'take the lead out'));
    } finally {
      setBusy(undefined);
    }
  }

  return (
    <section aria-labelledby="sequence-people" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-3">
        <div className="mr-auto">
          <h2 id="sequence-people" className="text-base font-semibold">
            Who is in it
          </h2>
          {campaign ? (
            <p className="text-[13px] text-muted-foreground">
              {plural(campaign.counts.emailsSent, 'email')} sent,{' '}
              {plural(campaign.counts.replied, 'reply', 'replies')}
            </p>
          ) : null}
        </div>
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
      </div>
      {summary.error && !summary.data ? (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-sm text-destructive">
            {describeError(summary.failure, 'load this sequence’s numbers')}
          </p>
          <Button type="button" size="sm" variant="outline" onClick={() => void summary.reload()}>
            Try again
          </Button>
        </div>
      ) : null}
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
          text="Leads come in by themselves, from their status and tags."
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
    </section>
  );
}

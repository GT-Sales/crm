'use client';

import { useMemo, useState, type JSX } from 'react';
import type { CampaignLead, LeadCampaignResponse } from '@gt-sales/contracts';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@gt-sales/ui';

import { getLeadCampaign, pickLeadCampaign } from '../../lib/api';
import { describeError } from '../../lib/error-text';
import { toast } from '../../lib/toast';
import { useResource, type Resource } from '../../lib/use-resource';
import { nextText, progressText } from '../automations/campaign-words';

/** The lead's campaigns, read again whenever `stamp` (its last change) moves. */
export function useLeadCampaign(
  accessToken: string | undefined,
  workspaceId: string | undefined,
  leadId: string,
  stamp: string,
  /** Leave the top loading bar alone. */
  quiet = false,
): Resource<LeadCampaignResponse> {
  const load = useMemo(
    () =>
      accessToken && workspaceId
        ? () => {
            void stamp;
            return quiet
              ? getLeadCampaign(accessToken, workspaceId, leadId, { quiet })
              : getLeadCampaign(accessToken, workspaceId, leadId);
          }
        : undefined,
    [accessToken, workspaceId, leadId, stamp, quiet],
  );
  return useResource(load);
}

/** The campaigns running for the lead now; a tag may have started several. */
const runningCampaigns = (data: LeadCampaignResponse): readonly CampaignLead[] =>
  data.running ?? (data.current ? [data.current] : []);

/**
 * How far the lead's campaigns are, one short line each, with a way to stop
 * them. Tags (or an automation's own start) put a lead in; nothing is picked here.
 */
export function LeadCampaigns({
  resource,
  accessToken,
  workspaceId,
  leadId,
}: {
  resource: Resource<LeadCampaignResponse>;
  accessToken: string | undefined;
  workspaceId: string;
  leadId: string;
}): JSX.Element | null {
  const { data, mutate } = resource;
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  if (!data) return null;
  const running = runningCampaigns(data);
  const shown = running.length > 0 ? running : data.past.slice(0, 1);
  if (shown.length === 0) return null;

  async function stop() {
    if (!accessToken || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      const next = await pickLeadCampaign(accessToken, workspaceId, leadId, null);
      mutate(() => next);
      toast('The emails are stopped.');
      setAsking(false);
    } catch (caught) {
      setError(describeError(caught, 'stop the emails'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      role="group"
      aria-label="Email sequences"
      className="flex min-w-0 flex-col items-start gap-0.5"
    >
      {shown.map((entry) => (
        <span key={entry.id} className="text-xs text-muted-foreground">
          {entry.campaignName}: {progressText(entry)}
          {nextText(entry) ? `. Next: ${nextText(entry)}` : ''}
        </span>
      ))}
      {running.length > 0 && data.canPick ? (
        <button
          type="button"
          className="rounded-sm text-xs text-muted-foreground underline underline-offset-2 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          onClick={() => {
            setError(undefined);
            setAsking(true);
          }}
        >
          Stop these emails
        </button>
      ) : null}
      <Dialog open={asking} onOpenChange={(open) => !open && !busy && setAsking(false)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Stop these emails?</DialogTitle>
            <DialogDescription>
              The customer gets no more emails from{' '}
              {running.map((entry) => `“${entry.campaignName}”`).join(' and ')}. The tags stay on
              the lead.
            </DialogDescription>
          </DialogHeader>
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="ghost" disabled={busy} onClick={() => setAsking(false)}>
              Cancel
            </Button>
            <Button type="button" disabled={busy} onClick={() => void stop()}>
              {busy ? 'Stopping…' : 'Stop'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

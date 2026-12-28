'use client';

import { useMemo, useState, type JSX } from 'react';
import type { LeadCampaignResponse } from '@gt-sales/contracts';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  NativeSelect,
} from '@gt-sales/ui';

import { BackendError, getLeadCampaign, pickLeadCampaign } from '../../lib/api';
import { describeError } from '../../lib/error-text';
import { toast } from '../../lib/toast';
import { useResource, type Resource } from '../../lib/use-resource';
import { nextText, progressText, refusalText } from '../automations/campaign-words';

/** The lead's campaign, read again whenever `stamp` (its last change) moves. */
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

/** Whether there is anything to show: a campaign to pick, or one it was in. */
export const hasCampaigns = (data: LeadCampaignResponse | undefined): boolean =>
  data !== undefined &&
  (data.current !== null || data.past.length > 0 || (data.canPick && data.choices.length > 0));

/**
 * The Campaign field: which email series the lead is in, how far it is, and a
 * choice to start, switch or stop it. It asks first, because a campaign's
 * first email can go out at once.
 */
export function LeadCampaignField({
  resource,
  accessToken,
  workspaceId,
  leadId,
  className,
}: {
  resource: Resource<LeadCampaignResponse>;
  accessToken: string | undefined;
  workspaceId: string;
  leadId: string;
  className?: string;
}): JSX.Element | null {
  const { data, mutate } = resource;
  const [asking, setAsking] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  if (!data) return null;
  const { current, past, choices, canPick } = data;
  const last = current ?? past[0];
  const chosen = choices.find((choice) => choice.key === asking);
  // The campaign it is in can be off by now; it is still where the lead is.
  const listed =
    !current || choices.some((choice) => choice.key === current.campaignKey)
      ? choices
      : [{ key: current.campaignKey, name: current.campaignName }, ...choices];

  async function confirm() {
    if (!accessToken || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      const next = await pickLeadCampaign(accessToken, workspaceId, leadId, chosen?.key ?? null);
      mutate(() => next);
      toast(chosen ? `Added to ${chosen.name}.` : 'Taken out of the campaign.');
      setAsking(undefined);
    } catch (caught) {
      setError(
        (caught instanceof BackendError ? refusalText(caught.details?.why) : undefined) ??
          describeError(caught, 'change the campaign'),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      {canPick ? (
        <NativeSelect
          aria-label="Campaign"
          className={className}
          value={current?.campaignKey ?? ''}
          onChange={(event) => {
            setError(undefined);
            setAsking(event.target.value);
          }}
        >
          <option value="">No campaign</option>
          {listed.map((choice) => (
            <option key={choice.key} value={choice.key}>
              {choice.name}
            </option>
          ))}
        </NativeSelect>
      ) : (
        <span>{current?.campaignName ?? 'No campaign'}</span>
      )}
      {last ? (
        <span className="text-xs text-muted-foreground">
          {current ? '' : `${last.campaignName}: `}
          {progressText(last)}
          {nextText(last) ? `. Next: ${nextText(last)}` : ''}
        </span>
      ) : null}
      <Dialog
        open={asking !== undefined}
        onOpenChange={(open) => !open && !busy && setAsking(undefined)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {chosen ? `Start “${chosen.name}” for this lead?` : 'Stop the campaign?'}
            </DialogTitle>
            <DialogDescription>
              {chosen
                ? `The customer starts getting its emails, the first one within the sending hours.${
                    current ? ` “${current.campaignName}” stops.` : ''
                  }`
                : 'The customer gets no more emails from it.'}
            </DialogDescription>
          </DialogHeader>
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              disabled={busy}
              onClick={() => setAsking(undefined)}
            >
              Cancel
            </Button>
            <Button type="button" disabled={busy} onClick={() => void confirm()}>
              {busy ? 'Saving…' : chosen ? 'Start' : 'Stop'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

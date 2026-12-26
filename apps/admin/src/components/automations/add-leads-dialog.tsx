'use client';

import { useId, useState, type JSX } from 'react';
import {
  CAMPAIGN_AUDIENCE_MAX,
  type CampaignAudienceResponse,
  type CampaignSummary,
  type FlowCatalogResponse,
} from '@gt-sales/contracts';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FormField,
  Label,
  NativeSelect,
} from '@gt-sales/ui';

import { BackendError, addCampaignAudience } from '../../lib/api';
import { describeError } from '../../lib/error-text';
import { toast } from '../../lib/toast';
import { leftOutText, plural, refusalText } from './campaign-words';
import { SIGNED_OUT } from './change-error';
import { leadTypePlural, namesFromCatalog, namesFromCode } from './flow-words';
import { catalogLeadTypes, stagesOf } from './lead-type-choices';
import { NumberInput } from './number-input';
import { useAutomationSite } from './use-site';

const DEFAULT_PER_DAY = 25;

/** Puts every lead with one status into a campaign, after showing how many that is. */
export function AddLeadsDialog({
  workspaceSlug,
  campaign,
  catalog,
  onClose,
  onAdded,
}: {
  workspaceSlug: string;
  campaign: CampaignSummary;
  catalog: FlowCatalogResponse | undefined;
  onClose(): void;
  onAdded(): void;
}): JSX.Element {
  const id = useId();
  const { accessToken, workspaceId } = useAutomationSite(workspaceSlug);
  const names = catalog ? namesFromCatalog(catalog) : namesFromCode();
  const types = catalogLeadTypes(catalog).filter((type) => campaign.leadTypes.includes(type.key));
  const [leadType, setLeadType] = useState(types[0]?.key);
  const stages = (leadType ? stagesOf(catalog, [leadType]) : []).filter(
    (entry) => campaign.stages?.includes(entry.key) ?? true,
  );
  const [picked, setPicked] = useState('');
  // One the campaign is for is chosen already.
  const stage = picked || (stages.length === 1 ? (stages[0]?.key ?? '') : '');
  const [perDay, setPerDay] = useState<number | null>(DEFAULT_PER_DAY);
  const [preview, setPreview] = useState<CampaignAudienceResponse>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const chosen = stages.find((entry) => entry.key === stage);

  async function send(onlyLook: boolean) {
    if (!leadType || !chosen) return;
    if (!accessToken || !workspaceId) {
      setError(SIGNED_OUT);
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      const answer = await addCampaignAudience(accessToken, workspaceId, campaign.key, {
        leadType,
        stage: chosen.key,
        perDay,
        preview: onlyLook,
      });
      if (onlyLook) setPreview(answer);
      else {
        toast(`${plural(answer.added, 'lead')} added to ${campaign.name}.`);
        onAdded();
      }
    } catch (caught) {
      setError(
        (caught instanceof BackendError ? refusalText(caught.details?.why) : undefined) ??
          describeError(caught, onlyLook ? 'count the leads' : 'add the leads'),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add many leads to “{campaign.name}”</DialogTitle>
          <DialogDescription>
            Leads without an email address, or who asked for no more emails, are left out.
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-4">
          {types.length > 1 ? (
            <FormField id={`${id}-type`} label="Which leads?">
              <NativeSelect
                value={leadType}
                onChange={(event) => {
                  setLeadType(types.find((type) => type.key === event.target.value)?.key);
                  setPicked('');
                  setPreview(undefined);
                }}
              >
                {types.map((type) => (
                  <option key={type.key} value={type.key}>
                    {leadTypePlural(type.key, names)}
                  </option>
                ))}
              </NativeSelect>
            </FormField>
          ) : null}
          <FormField id={`${id}-stage`} label="With which status?">
            <NativeSelect
              value={stage}
              onChange={(event) => {
                setPicked(event.target.value);
                setPreview(undefined);
              }}
            >
              <option value="">Choose a status</option>
              {stages.map((entry) => (
                <option key={entry.key} value={entry.key}>
                  {entry.label}
                </option>
              ))}
            </NativeSelect>
          </FormField>
          <div className="flex flex-col gap-2">
            <Label htmlFor={`${id}-per-day`}>How many start each day?</Label>
            <NumberInput
              id={`${id}-per-day`}
              className="w-28"
              whole
              min={1}
              max={CAMPAIGN_AUDIENCE_MAX}
              value={perDay}
              onChange={(value) => {
                if (value === null) return;
                setPerDay(value);
                setPreview(undefined);
              }}
            />
            <p className="text-xs text-muted-foreground">
              Small groups are safer: too many emails at once can land in spam.
            </p>
          </div>
          {preview ? (
            <div role="status" className="rounded-lg border bg-muted/40 p-3 text-sm">
              <p className="font-medium">
                {preview.added === 0
                  ? 'No leads would be added.'
                  : `${plural(preview.added, 'lead')} will be added, ${preview.days === 1 ? 'all today' : `over ${plural(preview.days, 'day')}`}.`}
              </p>
              {leftOutText(preview).length > 0 ? (
                <ul className="mt-1 list-disc pl-5 text-muted-foreground">
                  {leftOutText(preview).map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
        </div>
        <DialogFooter>
          <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          {preview && preview.added > 0 ? (
            <Button type="button" disabled={busy} onClick={() => void send(false)}>
              {busy ? 'Adding…' : `Add ${plural(preview.added, 'lead')}`}
            </Button>
          ) : (
            <Button type="button" disabled={busy || !chosen} onClick={() => void send(true)}>
              {busy ? 'Counting…' : 'Count the leads'}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

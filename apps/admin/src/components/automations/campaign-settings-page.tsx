'use client';

import { useId, useMemo, useState, type FormEvent, type JSX } from 'react';
import type { CampaignSettings } from '@gt-sales/contracts';
import { Button, Card, CardContent, FormField, Label, NativeSelect } from '@gt-sales/ui';

import { listCampaigns, saveCampaignSettings } from '../../lib/api';
import { describeError } from '../../lib/error-text';
import { toast } from '../../lib/toast';
import { useResource } from '../../lib/use-resource';
import { LoadingSkeleton } from '../crm/loading-skeleton';
import { NEEDS_INTEGRATIONS, SIGNED_OUT, changeError } from './change-error';
import { hourText } from './flow-words';
import { ModuleTabs } from './module-tabs';
import { NumberInput } from './number-input';
import { useAutomationSite } from './use-site';

const TIME_ZONES: readonly { value: string; label: string }[] = [
  { value: 'America/Vancouver', label: 'Vancouver (Pacific)' },
  { value: 'America/Edmonton', label: 'Edmonton (Mountain)' },
  { value: 'America/Winnipeg', label: 'Winnipeg (Central)' },
  { value: 'America/Toronto', label: 'Toronto (Eastern)' },
  { value: 'America/Halifax', label: 'Halifax (Atlantic)' },
  { value: 'America/St_Johns', label: 'St. John’s (Newfoundland)' },
  { value: 'America/Los_Angeles', label: 'Los Angeles (Pacific)' },
  { value: 'America/New_York', label: 'New York (Eastern)' },
];

function SettingsForm({
  initial,
  canManage,
  onSave,
}: {
  initial: CampaignSettings;
  canManage: boolean;
  onSave(settings: CampaignSettings): Promise<string | undefined>;
}): JSX.Element {
  const id = useId();
  const [settings, setSettings] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const wrongHours = settings.sendFromHour >= settings.sendUntilHour;
  const zones = TIME_ZONES.some((zone) => zone.value === settings.timeZone)
    ? TIME_ZONES
    : [...TIME_ZONES, { value: settings.timeZone, label: settings.timeZone }];

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (wrongHours) return;
    setSaving(true);
    const refusal = await onSave(settings);
    setSaving(false);
    setError(refusal);
    if (refusal === undefined) toast('Saved.');
  }

  return (
    <form onSubmit={(event) => void submit(event)}>
      <fieldset disabled={!canManage || saving} className="flex max-w-xl flex-col gap-5">
        <FormField id={`${id}-zone`} label="Time zone of your customers">
          <NativeSelect
            value={settings.timeZone}
            onChange={(event) => setSettings({ ...settings, timeZone: event.target.value })}
          >
            {zones.map((zone) => (
              <option key={zone.value} value={zone.value}>
                {zone.label}
              </option>
            ))}
          </NativeSelect>
        </FormField>
        <div className="grid grid-cols-2 gap-4">
          <FormField id={`${id}-from`} label="Send emails from">
            <NativeSelect
              value={settings.sendFromHour}
              onChange={(event) =>
                setSettings({ ...settings, sendFromHour: Number(event.target.value) })
              }
            >
              {Array.from({ length: 24 }, (_, hour) => (
                <option key={hour} value={hour}>
                  {hourText(hour)}
                </option>
              ))}
            </NativeSelect>
          </FormField>
          <FormField
            id={`${id}-until`}
            label="Until"
            {...(wrongHours ? { error: 'Choose a later time.' } : {})}
          >
            <NativeSelect
              value={settings.sendUntilHour}
              onChange={(event) =>
                setSettings({ ...settings, sendUntilHour: Number(event.target.value) })
              }
            >
              {Array.from({ length: 24 }, (_, hour) => hour + 1).map((hour) => (
                <option key={hour} value={hour}>
                  {hour % 24 === 0 ? 'Midnight' : hourText(hour)}
                </option>
              ))}
            </NativeSelect>
          </FormField>
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-max`}>Most sequence emails one customer gets in a day</Label>
          <NumberInput
            id={`${id}-max`}
            className="w-24"
            whole
            min={1}
            max={10}
            value={settings.maxEmailsPerDay}
            onChange={(value) => {
              if (value !== null) setSettings({ ...settings, maxEmailsPerDay: value });
            }}
          />
          <p className="text-xs text-muted-foreground">
            An email over the limit, or outside these hours, waits for the next day.
          </p>
        </div>
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
        <Button type="submit" className="w-fit" disabled={wrongHours}>
          {saving ? 'Saving…' : 'Save'}
        </Button>
      </fieldset>
    </form>
  );
}

/** Automations › Settings: when campaign emails go out, and how many at most. */
export function CampaignSettingsPage({ workspaceSlug }: { workspaceSlug: string }): JSX.Element {
  const { accessToken, workspaceId } = useAutomationSite(workspaceSlug);
  const load = useMemo(
    () => (accessToken && workspaceId ? () => listCampaigns(accessToken, workspaceId) : undefined),
    [accessToken, workspaceId],
  );
  const { data, error, failure } = useResource(load);

  async function save(settings: CampaignSettings): Promise<string | undefined> {
    if (!accessToken || !workspaceId) return SIGNED_OUT;
    try {
      await saveCampaignSettings(accessToken, workspaceId, settings);
      return undefined;
    } catch (caught) {
      return changeError(caught, 'save the settings');
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <ModuleTabs workspaceSlug={workspaceSlug} current="settings" />
      <p className="text-sm text-muted-foreground">
        When the emails of email sequences go out. These count for every sequence on this website.
      </p>
      {data ? (
        <>
          {data.canManage ? null : (
            <p className="text-sm text-muted-foreground">{NEEDS_INTEGRATIONS}</p>
          )}
          <Card>
            <CardContent>
              <SettingsForm initial={data.settings} canManage={data.canManage} onSave={save} />
            </CardContent>
          </Card>
          <section aria-labelledby="who-may" className="max-w-xl text-sm">
            <h2 id="who-may" className="font-semibold">
              Who can change automations
            </h2>
            <p className="mt-1 text-muted-foreground">
              Owners, and people an owner gave the Integrations permission. The same people can let
              Ask AI make, change and turn on automations. Anyone who works leads can add tags to a
              lead, which can start them, and take a lead out of an email sequence.
            </p>
          </section>
        </>
      ) : error ? (
        <p role="alert" className="text-sm text-destructive">
          {describeError(failure, 'load the settings')}
        </p>
      ) : (
        <LoadingSkeleton label="Loading the settings…" variant="list" />
      )}
    </div>
  );
}

'use client';

import { useId, useState, type JSX } from 'react';
import {
  SEND_DATA_CONTACT_FIELDS,
  SEND_DATA_MAX_FIELDS,
  SEND_DATA_NOTE_MAX,
  type FlowDraftStep,
} from '@gt-sales/contracts';
import { Button, FormField, Label, NativeSelect, Textarea } from '@gt-sales/ui';
import { PencilIcon, PlusIcon } from 'lucide-react';

import { ChoiceChips } from './choice-chips';
import { ConnectionDialog } from './connection-dialog';
import { sendFailureText } from './connection-words';
import type { FormSite } from './step-forms';

const CONTACT_LABELS: Readonly<Record<(typeof SEND_DATA_CONTACT_FIELDS)[number], string>> = {
  name: 'Name',
  email: 'Email',
  phone: 'Phone',
};

/** "Send to another app": which app, which details, and a message with them. */
export function SendDataForm({
  step,
  site,
  leadTypes,
  onChange,
}: {
  step: Extract<FlowDraftStep, { kind: 'send_data' }>;
  site: FormSite;
  leadTypes: readonly string[];
  onChange(next: FlowDraftStep): void;
}): JSX.Element {
  const id = useId();
  const [dialog, setDialog] = useState<'new' | 'chosen'>();
  const connections = site.catalog?.connections;
  const { onChoicesChanged } = site;
  const chosen = connections?.find((entry) => entry.id === step.connectionId);
  const forClaude = chosen?.format === 'claude_routine';

  const offered = (site.catalog?.properties ?? []).filter(
    (property) =>
      step.fields?.includes(property.key) ||
      leadTypes.length === 0 ||
      property.leadTypes.some((type) => leadTypes.includes(type)),
  );

  if (!Array.isArray(connections)) {
    return (
      <p className="text-sm text-muted-foreground">
        Sending to other apps is not set up on this CRM yet. Ask whoever looks after it to apply the
        database update for connected apps.
      </p>
    );
  }

  return (
    <>
      <div className="flex flex-col gap-2">
        <Label htmlFor={id}>Which app?</Label>
        {connections.length > 0 || step.connectionId !== null ? (
          <NativeSelect
            id={id}
            value={step.connectionId ?? ''}
            onChange={(event) => onChange({ ...step, connectionId: event.target.value || null })}
          >
            <option value="" disabled>
              Choose an app…
            </option>
            {connections.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.name}
              </option>
            ))}
            {step.connectionId !== null && !chosen ? (
              <option value={step.connectionId}>{site.names.connection(step.connectionId)}</option>
            ) : null}
          </NativeSelect>
        ) : (
          <p id={id} className="text-sm text-muted-foreground">
            Connect Claude or another app once, then every automation can use it.
          </p>
        )}
        {onChoicesChanged ? (
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="outline" onClick={() => setDialog('new')}>
              <PlusIcon aria-hidden="true" />
              Connect an app
            </Button>
            {chosen ? (
              <Button type="button" size="sm" variant="outline" onClick={() => setDialog('chosen')}>
                <PencilIcon aria-hidden="true" />
                Test or change this app
              </Button>
            ) : null}
          </div>
        ) : null}
        {chosen?.lastErrorCode ? (
          <p role="status" className="text-sm text-destructive">
            The last thing sent there did not arrive. {sendFailureText(chosen.lastErrorCode)}
          </p>
        ) : null}
      </div>

      <div className="flex flex-col gap-2">
        <FormField id={`${id}-what`} label="What should it send?">
          <NativeSelect
            value={step.fields ? 'some' : 'all'}
            onChange={(event) =>
              onChange({
                ...step,
                fields: event.target.value === 'some' ? [...SEND_DATA_CONTACT_FIELDS] : undefined,
              })
            }
          >
            <option value="all">Everything the customer submitted</option>
            <option value="some">Only the details I choose</option>
          </NativeSelect>
        </FormField>
        {step.fields ? (
          <ChoiceChips
            label="Details to send"
            hideLabel
            min={1}
            max={SEND_DATA_MAX_FIELDS}
            choices={[
              ...SEND_DATA_CONTACT_FIELDS.map((key) => ({
                value: key,
                label: CONTACT_LABELS[key],
              })),
              ...offered.map((property) => ({ value: property.key, label: property.label })),
            ]}
            value={step.fields}
            onChange={(fields) => onChange({ ...step, fields })}
          />
        ) : null}
        <p className="text-sm text-muted-foreground">The SIN and date of birth are never sent.</p>
      </div>

      <FormField
        id={`${id}-note`}
        label={forClaude ? 'What should Claude do with it?' : 'Add a message (optional)'}
        {...(forClaude
          ? { hint: 'Claude reads this together with the lead’s details.' }
          : { hint: 'Sent together with the lead’s details.' })}
      >
        <Textarea
          rows={forClaude ? 4 : 2}
          maxLength={SEND_DATA_NOTE_MAX}
          {...(forClaude
            ? {
                placeholder:
                  'For example: check if this address can get fibre and write a summary.',
              }
            : {})}
          value={step.note}
          onChange={(event) => onChange({ ...step, note: event.target.value })}
        />
      </FormField>

      {dialog && onChoicesChanged ? (
        <ConnectionDialog
          workspaceSlug={site.workspaceSlug}
          connectionId={dialog === 'chosen' ? step.connectionId : null}
          onSaved={async (connectionId) => {
            // The list first, so the step shows the app by its name.
            await onChoicesChanged();
            if (connectionId !== step.connectionId) onChange({ ...step, connectionId });
          }}
          onTested={onChoicesChanged}
          onRemoved={async () => {
            onChange({ ...step, connectionId: null });
            await onChoicesChanged();
          }}
          onClose={() => setDialog(undefined)}
        />
      ) : null}
    </>
  );
}

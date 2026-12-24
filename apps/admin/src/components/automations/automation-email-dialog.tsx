'use client';

import { useMemo, type JSX } from 'react';
import { emailTemplateLabel, type EmailTemplateKey } from '@gt-sales/contracts';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@gt-sales/ui';

import { listEmailTemplates } from '../../lib/api';
import { describeError } from '../../lib/error-text';
import { useResource } from '../../lib/use-resource';
import { LoadingSkeleton } from '../crm/loading-skeleton';
import { emailActions, type EmailCall } from '../email/email-actions';
import { NEW_EMAIL_KEY, NewEmailForm } from '../email/new-email-form';
import { TemplateEditor, type EmailProperty } from '../email/template-editor';
import { useStaffSession } from '../staff-session-provider';

const NOTHING_TO_RELOAD = () => Promise.resolve();

/**
 * Writes the email an automation sends without leaving the automation: a new
 * one (`template` null), chosen for the step once it is saved, or the words of
 * the one chosen. An email is shared, not part of the automation's draft, so
 * the dialog says a change to it counts at once and everywhere.
 */
export function AutomationEmailDialog({
  workspaceSlug,
  template,
  properties,
  onCreated,
  onClose,
}: {
  workspaceSlug: string;
  template: EmailTemplateKey | null;
  properties: readonly EmailProperty[];
  onCreated(key: EmailTemplateKey): Promise<void>;
  onClose(): void;
}): JSX.Element {
  const { accessToken, workspaces } = useStaffSession();
  const workspaceId = workspaces.find((item) => item.slug === workspaceSlug)?.id;
  const load = useMemo(
    () =>
      accessToken && workspaceId && template !== null
        ? () => listEmailTemplates(accessToken, workspaceId)
        : undefined,
    [accessToken, workspaceId, template],
  );
  const { data, error, failure, reload } = useResource(load);
  const found = data?.templates.find((entry) => entry.key === template);

  const call: EmailCall = async (action) => {
    if (!accessToken || !workspaceId) return { ok: false, error: new Error('signed_out') };
    try {
      return { ok: true, value: await action(accessToken, workspaceId) };
    } catch (caught) {
      return { ok: false, error: caught };
    }
  };
  const emails = emailActions(call, template === null ? NOTHING_TO_RELOAD : reload);

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="max-h-[90dvh] overflow-y-auto sm:max-w-6xl"
        // A stray click beside it must not throw away what was written.
        onInteractOutside={(event) => event.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>
            {template === null
              ? 'Write a new email'
              : emailTemplateLabel(template, found?.name ?? null)}
          </DialogTitle>
          <DialogDescription>
            {template === null
              ? 'This is what the customer gets. Saving it sends nothing yet.'
              : 'Saving changes this email right away, everywhere it is used.'}
          </DialogDescription>
        </DialogHeader>
        {template === null ? (
          <NewEmailForm
            submitLabel="Save and use this email"
            properties={properties}
            preview={(input) => emails.preview(NEW_EMAIL_KEY, input)}
            onCreate={async (input) => {
              const outcome = await emails.create(input);
              if (!outcome.ok) return outcome.reason;
              await onCreated(outcome.template.key);
              return undefined;
            }}
            onCancel={onClose}
          />
        ) : found ? (
          <TemplateEditor
            template={{ ...found, key: template }}
            properties={properties}
            preview={(input) => emails.preview(template, input)}
            onSave={(input) => emails.save(template, input)}
            onSendTest={() => emails.sendTest(template)}
          />
        ) : error ? (
          <p role="alert" className="text-sm text-destructive">
            {describeError(failure ?? error, 'open this email')}
          </p>
        ) : data ? (
          <p role="alert" className="text-sm text-destructive">
            This email was archived. Choose another one.
          </p>
        ) : (
          <LoadingSkeleton label="Opening the email…" variant="form" />
        )}
      </DialogContent>
    </Dialog>
  );
}

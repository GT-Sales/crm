'use client';

import { useId, useState, type JSX } from 'react';
import {
  createEmailTemplateRequestSchema,
  type CreateEmailTemplateRequest,
  type PreviewEmailTemplateRequest,
  type PreviewEmailTemplateResponse,
} from '@gt-sales/contracts';
import { Button, FormField, Input } from '@gt-sales/ui';

import { describeInvalid } from '../../lib/error-text';
import {
  EmailHelp,
  EmailPreview,
  EmailWords,
  emptyWords,
  type EmailProperty,
} from './template-editor';

/** Stands in for the key an email gets once it is created, to preview it and list what it may name. */
export const NEW_EMAIL_KEY = 'tpl_aaaaaaaaaaaaaaaa';

/** A greeting and a sign-off, so a new email starts as a letter and not as an empty box. */
const STARTER = 'Hi {first name},\n\n\n\nThank you,\n{site name}';

/** Writes a new customer email, with a live preview; `onCreate` answers why it was refused. */
export function NewEmailForm({
  submitLabel,
  properties,
  preview,
  onCreate,
  onCancel,
}: {
  submitLabel: string;
  properties?: readonly EmailProperty[];
  preview(input: PreviewEmailTemplateRequest): Promise<PreviewEmailTemplateResponse>;
  onCreate(input: CreateEmailTemplateRequest): Promise<string | undefined>;
  onCancel(): void;
}): JSX.Element {
  const id = useId();
  const [name, setName] = useState('');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState(STARTER);
  const [errors, setErrors] = useState<{ name?: string; subject?: string; body?: string }>({});
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function submit() {
    setProblem(undefined);
    const found = {
      ...(name.trim() === '' ? { name: 'Enter a name.' } : {}),
      ...emptyWords(subject, body),
      ...(body.trim() === STARTER ? { body: 'Write what you want to tell the customer.' } : {}),
    };
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    const parsed = createEmailTemplateRequestSchema.safeParse({ name, subject, body });
    if (!parsed.success) {
      setProblem(
        describeInvalid(parsed.error, {
          name: 'The name',
          subject: 'The subject',
          body: 'The message',
        }),
      );
      return;
    }
    setBusy(true);
    const reason = await onCreate(parsed.data);
    setBusy(false);
    if (reason) setProblem(reason);
  }

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <div className="flex flex-col gap-4">
        <fieldset disabled={busy} className="flex flex-col gap-4">
          <legend className="sr-only">New email</legend>
          <FormField
            id={`${id}-name`}
            label="Name"
            hint="Only your team sees this."
            {...(errors.name ? { error: errors.name } : {})}
          >
            <Input value={name} maxLength={80} onChange={(event) => setName(event.target.value)} />
          </FormField>
          <EmailWords
            templateKey={NEW_EMAIL_KEY}
            subject={subject}
            body={body}
            errors={errors}
            {...(properties ? { properties } : {})}
            onSubject={setSubject}
            onBody={setBody}
          />
        </fieldset>
        {problem ? (
          <p role="alert" className="text-sm text-destructive">
            {problem}
          </p>
        ) : null}
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" disabled={busy} onClick={() => void submit()}>
            {submitLabel}
          </Button>
          <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>
            Cancel
          </Button>
        </div>
        <EmailHelp templateKey={NEW_EMAIL_KEY} />
      </div>
      <EmailPreview subject={subject} body={body} preview={preview} />
    </div>
  );
}

'use client';

import { useEffect, useId, useRef, useState, type JSX, type KeyboardEvent } from 'react';
import {
  emailFillIns,
  fillInsForTemplate,
  isSiteTemplateKey,
  updateEmailTemplateRequestSchema,
  type EmailTemplateKey,
  type PreviewEmailTemplateRequest,
  type PreviewEmailTemplateResponse,
  type UpdateEmailTemplateRequest,
} from '@gt-sales/contracts';
import { Button, FormField, Input, NativeSelect, Textarea } from '@gt-sales/ui';

import { BackendError } from '../../lib/api';
import { describeError, describeInvalid } from '../../lib/error-text';
import { LoadingSkeleton } from '../crm/loading-skeleton';

/** How long the editor waits after the last keystroke before it asks for a preview. */
export const PREVIEW_DELAY_MS = 400;

/** What a 403 from any email call means, as Settings → Email says it. */
export const INTEGRATIONS_PERMISSION_MESSAGE =
  'This needs the Integrations permission (the owner has it).';

export const SUBJECT_MAX = 150;
export const BODY_MAX = 5000;

const MARKUP_PROBLEMS: Readonly<Record<string, string>> = {
  two_buttons: 'An email can have one button only.',
  button_not_alone:
    'Put the button in a paragraph of its own, with a blank line before and after, not inside a heading, box or step.',
  bad_link:
    'A link address must start with http:// or https://, or be {tracking link} on its own. A typed address cannot hold { or }.',
};

/**
 * What is wrong with a template's words, from a refused preview or save: the
 * fill-in the email may not use, the markup that cannot be read, or `undefined`
 * when the error is about something else.
 */
export function templateProblem(error: unknown): string | undefined {
  if (!(error instanceof BackendError)) return undefined;
  if (error.status === 403) return INTEGRATIONS_PERMISSION_MESSAGE;
  const details = error.details ?? {};
  if (error.code === 'invalid_fill_in') {
    const fillIn = typeof details['fillIn'] === 'string' ? details['fillIn'] : '';
    const where =
      details['where'] === 'subject'
        ? ' in the subject'
        : details['where'] === 'body'
          ? ' in the body'
          : '';
    return `Unknown fill-in {${fillIn}}${where}. Use one of the fill-ins listed for this email.`;
  }
  if (error.code === 'invalid_email_markup') {
    const reason = typeof details['reason'] === 'string' ? details['reason'] : '';
    return (
      MARKUP_PROBLEMS[reason] ?? 'The formatting could not be read. Check the links and button.'
    );
  }
  return undefined;
}

type PreviewTab = 'email' | 'text';
const PREVIEW_TABS: readonly { key: PreviewTab; label: string }[] = [
  { key: 'email', label: 'Email' },
  { key: 'text', label: 'Text' },
];

export interface EditableEmailTemplate {
  key: EmailTemplateKey;
  subject: string;
  body: string;
  version: number;
  updatedAt: string | null;
  updatedBy: string | null;
}

/** What is wrong with the words before anything is sent: a subject or a message still empty. */
export function emptyWords(subject: string, body: string): { subject?: string; body?: string } {
  return {
    ...(subject.trim() === '' ? { subject: 'Enter a subject.' } : {}),
    ...(body.trim() === '' ? { body: 'Enter a message.' } : {}),
  };
}

/** A detail of this website's leads that an email may name, such as a custom property. */
export interface EmailProperty {
  readonly key: string;
  readonly label: string;
}

const NO_PROPERTIES: readonly EmailProperty[] = [];

/** The subject and message fields, with a picker that puts a lead's detail where the cursor is. */
export function EmailWords({
  templateKey,
  subject,
  body,
  errors,
  properties = NO_PROPERTIES,
  onSubject,
  onBody,
}: {
  templateKey: EmailTemplateKey;
  subject: string;
  body: string;
  errors: { subject?: string; body?: string };
  properties?: readonly EmailProperty[];
  onSubject(next: string): void;
  onBody(next: string): void;
}): JSX.Element {
  const id = useId();
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const allowed = fillInsForTemplate(templateKey);

  function insert(name: string) {
    const from = bodyRef.current?.selectionStart ?? body.length;
    const to = bodyRef.current?.selectionEnd ?? body.length;
    onBody(`${body.slice(0, from)}{${name}}${body.slice(to)}`.slice(0, BODY_MAX));
  }

  return (
    <>
      <FormField
        id={`${id}-subject`}
        label="Subject"
        {...(errors.subject ? { error: errors.subject } : {})}
      >
        <Input
          value={subject}
          maxLength={SUBJECT_MAX}
          onChange={(event) => onSubject(event.target.value)}
        />
      </FormField>
      <div className="flex flex-col gap-2">
        <FormField
          id={`${id}-body`}
          label="Message"
          {...(errors.body ? { error: errors.body } : {})}
        >
          <Textarea
            ref={bodyRef}
            rows={12}
            value={body}
            maxLength={BODY_MAX}
            onChange={(event) => onBody(event.target.value)}
          />
        </FormField>
        <NativeSelect
          aria-label="Add a detail"
          className="h-8 w-auto max-w-full self-start text-muted-foreground"
          value=""
          onChange={(event) => {
            if (event.target.value) insert(event.target.value);
          }}
        >
          <option value="">Add a detail, like the first name…</option>
          {allowed.map((name) => (
            <option key={name} value={name}>
              {name.charAt(0).toUpperCase() + name.slice(1)}
            </option>
          ))}
          {isSiteTemplateKey(templateKey)
            ? properties.map((property) => (
                <option key={property.key} value={`prop:${property.key}`}>
                  {property.label}
                </option>
              ))
            : null}
        </NativeSelect>
        <p className="text-xs text-muted-foreground">
          Someone without a detail you use, such as a plan, does not get the email.
        </p>
      </div>
    </>
  );
}

/** Every detail an email may name and every way to format it, folded away until asked for. */
export function EmailHelp({ templateKey }: { templateKey: EmailTemplateKey }): JSX.Element {
  const id = useId();
  const allowed = fillInsForTemplate(templateKey);
  const hints = emailFillIns.filter((fillIn) => allowed.includes(fillIn.key));
  const siteMade = isSiteTemplateKey(templateKey);
  return (
    <details className="rounded-lg border px-3 py-2">
      <summary className="cursor-pointer text-sm font-medium">
        Bold words, buttons and other extras
      </summary>
      <div className="mt-3 flex flex-col gap-4">
        <section aria-labelledby={`${id}-fill-ins`} className="flex flex-col gap-2">
          <h3 id={`${id}-fill-ins`} className="text-sm font-semibold">
            Fill-ins
          </h3>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
            {hints.map((fillIn) => (
              <div key={fillIn.key} className="contents">
                <dt>
                  <code className="font-mono">{`{${fillIn.key}}`}</code>
                </dt>
                <dd className="text-muted-foreground">{fillIn.hint}</dd>
              </div>
            ))}
            {siteMade ? (
              <div className="contents">
                <dt>
                  <code className="font-mono">{'{prop:<key>}'}</code>
                </dt>
                <dd className="text-muted-foreground">
                  A non-sensitive lead property, such as {'{prop:custom_size}'}
                </dd>
              </div>
            ) : null}
          </dl>
        </section>

        <section aria-labelledby={`${id}-formatting`} className="flex flex-col gap-2">
          <h3 id={`${id}-formatting`} className="text-sm font-semibold">
            Formatting
          </h3>
          <ul className="flex list-disc flex-col gap-1 pl-5 text-sm text-muted-foreground">
            <li>A blank line starts a new paragraph; a single line break stays a line break.</li>
            <li>
              <code className="font-mono">**bold words**</code> for bold.
            </li>
            <li>
              <code className="font-mono">[label](https://example.com)</code> for a link.
            </li>
            <li>
              <code className="font-mono">[button: Label](https://example.com)</code> for one
              button, alone in its paragraph.
            </li>
            <li>
              A link or button may go to <code className="font-mono">{'{tracking link}'}</code>. The
              subject takes fill-ins only.
            </li>
            <li>
              <code className="font-mono">[badge: Order confirmed]</code> alone on a line for a
              status pill (<code className="font-mono">[badge success: …]</code> for a green one).
              An email that opens with a badge and a <code className="font-mono"># Heading</code>{' '}
              centres them and the paragraph, progress and button right after.
            </li>
            <li>
              <code className="font-mono">[progress: Ordered | &gt;Documents | Active]</code> alone
              on a line for a progress tracker of 2 to 5 steps; the step marked{' '}
              <code className="font-mono">&gt;</code> is the current one, those before it show as
              done.
            </li>
            <li>
              <code className="font-mono"># Heading</code> for a big heading,{' '}
              <code className="font-mono">## Section</code> for a small section heading.
            </li>
            <li>
              Two or more lines like <code className="font-mono">**Plan:** {'{plan}'}</code> in one
              paragraph make a details box.
            </li>
            <li>
              Lines starting with <code className="font-mono">&gt; </code> make a highlighted box.
            </li>
            <li>
              A line in backticks, such as <code className="font-mono">`{'{SIM number}'}`</code>,
              makes a large code box; one line above it becomes its label.
            </li>
            <li>
              Lines starting <code className="font-mono">1. </code>,{' '}
              <code className="font-mono">2. </code>… make numbered steps; the lines under each are
              its words.
            </li>
          </ul>
        </section>
      </div>
    </details>
  );
}

/**
 * How the unsaved words will look, rendered by the backend with sample values.
 * It is asked for once the typing has stopped for `PREVIEW_DELAY_MS`; only the
 * newest answer is shown, in a sandboxed frame, so nothing in it can run.
 */
export function EmailPreview({
  subject,
  body,
  preview,
}: {
  subject: string;
  body: string;
  preview(input: PreviewEmailTemplateRequest): Promise<PreviewEmailTemplateResponse>;
}): JSX.Element {
  const id = useId();
  const [rendered, setRendered] = useState<PreviewEmailTemplateResponse>();
  const [previewProblem, setPreviewProblem] = useState<string>();
  const [tab, setTab] = useState<PreviewTab>('email');
  const empty = subject.trim() === '' || body.trim() === '';

  // The newest preview function and request, so a re-render of the caller never restarts the wait
  // and a slow answer to older words never replaces a newer one.
  const previewRef = useRef(preview);
  const latestPreview = useRef(0);
  useEffect(() => {
    previewRef.current = preview;
  }, [preview]);

  useEffect(() => {
    const timer = setTimeout(() => {
      const request = ++latestPreview.current;
      if (empty) return;
      previewRef.current({ subject, body }).then(
        (answer) => {
          if (request !== latestPreview.current) return;
          setRendered(answer);
          setPreviewProblem(undefined);
        },
        (error: unknown) => {
          if (request !== latestPreview.current) return;
          setPreviewProblem(templateProblem(error) ?? describeError(error, 'make the preview'));
        },
      );
    }, PREVIEW_DELAY_MS);
    return () => clearTimeout(timer);
  }, [subject, body, empty]);

  // An answer that lands after the editor closed is dropped.
  useEffect(
    () => () => {
      latestPreview.current += 1;
    },
    [],
  );

  function onTabKey(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const next: PreviewTab = tab === 'email' ? 'text' : 'email';
    setTab(next);
    document.getElementById(`${id}-tab-${next}`)?.focus();
  }

  return (
    <section aria-labelledby={`${id}-preview`} className="flex min-w-0 flex-col gap-3">
      <h3 id={`${id}-preview`} className="text-sm font-semibold">
        Preview
      </h3>
      <p className="text-xs text-muted-foreground">
        With sample values. It follows your typing, unsaved.
      </p>
      {empty ? (
        <p className="text-sm text-muted-foreground">
          Write a subject and a message to see the preview.
        </p>
      ) : previewProblem ? (
        <p role="alert" className="text-sm text-destructive">
          {previewProblem}
        </p>
      ) : null}
      <div role="tablist" aria-label="Preview as" className="flex gap-1 border-b">
        {PREVIEW_TABS.map((entry) => (
          <button
            key={entry.key}
            id={`${id}-tab-${entry.key}`}
            type="button"
            role="tab"
            aria-selected={tab === entry.key}
            aria-controls={`${id}-panel`}
            tabIndex={tab === entry.key ? 0 : -1}
            onKeyDown={onTabKey}
            onClick={() => setTab(entry.key)}
            className={`-mb-px border-b-2 px-3 py-1.5 text-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none ${
              tab === entry.key
                ? 'border-primary font-medium'
                : 'border-transparent text-muted-foreground'
            }`}
          >
            {entry.label}
          </button>
        ))}
      </div>
      <div
        id={`${id}-panel`}
        role="tabpanel"
        aria-labelledby={`${id}-tab-${tab}`}
        className="flex flex-col gap-2"
      >
        {rendered ? (
          <>
            <p className="text-sm">
              <span className="text-muted-foreground">Subject: </span>
              <span data-preview-subject="" className="font-medium">
                {rendered.subject}
              </span>
            </p>
            {tab === 'email' ? (
              <iframe
                title="Email preview"
                sandbox=""
                srcDoc={rendered.html}
                className="h-[32rem] w-full rounded-md border bg-white"
              />
            ) : (
              <pre className="max-h-[32rem] overflow-auto rounded-md border bg-muted/40 p-3 font-mono text-sm whitespace-pre-wrap">
                {rendered.text}
              </pre>
            )}
          </>
        ) : empty ? null : previewProblem ? (
          <p className="text-sm text-muted-foreground">No preview yet.</p>
        ) : (
          <LoadingSkeleton label="Making the preview…" variant="preview" />
        )}
      </div>
    </section>
  );
}

/**
 * Edits one customer email's subject and message, with a live preview. Save sends the version the editor loaded; "Send me a test" mails the
 * saved words to the signed-in staff member. `onSave` and `onSendTest` answer
 * the words to show; `onSave` answers nothing when the save worked.
 */
export function TemplateEditor({
  template,
  preview,
  onSave,
  onSendTest,
  properties,
  readOnly = false,
}: {
  template: EditableEmailTemplate;
  preview(input: PreviewEmailTemplateRequest): Promise<PreviewEmailTemplateResponse>;
  onSave(input: UpdateEmailTemplateRequest): Promise<string | undefined>;
  onSendTest(): Promise<string | undefined>;
  /** The custom lead details the message may name, offered in a site-made email. */
  properties?: readonly EmailProperty[];
  /** The caller may not change email settings: everything shows, nothing can be changed or sent. */
  readOnly?: boolean;
}): JSX.Element {
  const [subject, setSubject] = useState(template.subject);
  const [body, setBody] = useState(template.body);
  const [fieldErrors, setFieldErrors] = useState<{ subject?: string; body?: string }>({});
  const [saveResult, setSaveResult] = useState<{ ok: boolean; text: string }>();
  const [testResult, setTestResult] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function save() {
    setSaveResult(undefined);
    const errors = emptyWords(subject, body);
    setFieldErrors(errors);
    if (errors.subject || errors.body) return;
    const parsed = updateEmailTemplateRequestSchema.safeParse({
      expectedVersion: template.version,
      subject,
      body,
    });
    if (!parsed.success) {
      setSaveResult({
        ok: false,
        text: describeInvalid(parsed.error, { subject: 'The subject', body: 'The message' }),
      });
      return;
    }
    setBusy(true);
    const reason = await onSave(parsed.data);
    setBusy(false);
    setSaveResult(reason ? { ok: false, text: reason } : { ok: true, text: 'Saved.' });
  }

  async function sendTest() {
    setTestResult(undefined);
    setBusy(true);
    const result = await onSendTest();
    setBusy(false);
    setTestResult(result);
  }

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <div className="flex flex-col gap-4">
        <fieldset disabled={readOnly || busy} className="flex flex-col gap-4">
          <legend className="sr-only">The words of this email</legend>
          <EmailWords
            templateKey={template.key}
            subject={subject}
            body={body}
            errors={fieldErrors}
            {...(properties ? { properties } : {})}
            onSubject={setSubject}
            onBody={setBody}
          />
        </fieldset>

        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" disabled={readOnly || busy} onClick={() => void save()}>
            Save
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={readOnly || busy}
            onClick={() => void sendTest()}
          >
            Send me a test
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          A test mails the saved words to you, with sample values, not unsaved changes.
        </p>
        {saveResult ? (
          saveResult.ok ? (
            <p role="status" className="text-sm text-muted-foreground">
              {saveResult.text}
            </p>
          ) : (
            <p role="alert" className="text-sm text-destructive">
              {saveResult.text}
            </p>
          )
        ) : null}
        {testResult ? (
          <p role="status" aria-live="polite" className="text-sm">
            {testResult}
          </p>
        ) : null}

        <EmailHelp templateKey={template.key} />
      </div>

      <EmailPreview subject={subject} body={body} preview={preview} />
    </div>
  );
}

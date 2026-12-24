'use client';

import { useId, useMemo, useState, type FormEvent, type JSX } from 'react';
import {
  isClaudeRoutineUrl,
  saveConnectionRequestSchema,
  type Connection,
  type ConnectionAuth,
  type ConnectionFormat,
} from '@gt-sales/contracts';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  FormField,
  Input,
  NativeSelect,
} from '@gt-sales/ui';
import { CircleCheckIcon, PlugIcon, SparklesIcon } from 'lucide-react';

import {
  archiveAutomationConnection,
  listAutomationConnections,
  saveAutomationConnection,
  testAutomationConnection,
} from '../../lib/api';
import { describeError } from '../../lib/error-text';
import { useResource } from '../../lib/use-resource';
import { LoadingSkeleton } from '../crm/loading-skeleton';
import { useStaffSession } from '../staff-session-provider';
import { sendFailureText } from './connection-words';

const ROUTINES_PAGE = 'https://claude.ai/code/routines';

const KINDS = [
  {
    format: 'claude_routine',
    icon: SparklesIcon,
    title: 'Claude',
    hint: 'Starts one of your Claude routines with the lead.',
  },
  {
    format: 'json',
    icon: PlugIcon,
    title: 'Another app or API',
    hint: 'Zapier, Make, n8n or your own system.',
  },
] as const satisfies readonly {
  format: ConnectionFormat;
  icon: unknown;
  title: string;
  hint: string;
}[];

type Session = { accessToken: string; workspaceId: string };

/**
 * Connects an app the automations can send leads to, or changes, tests or
 * removes the one a step uses (`connectionId`). A connection is shared by the
 * website's automations and is saved at once, unlike the automation's draft.
 */
export function ConnectionDialog({
  workspaceSlug,
  connectionId,
  onSaved,
  onTested,
  onRemoved,
  onClose,
}: {
  workspaceSlug: string;
  connectionId: string | null;
  onSaved(connectionId: string): Promise<void>;
  onTested(): Promise<void>;
  onRemoved(): Promise<void>;
  onClose(): void;
}): JSX.Element {
  const { accessToken, workspaces } = useStaffSession();
  const workspaceId = workspaces.find((item) => item.slug === workspaceSlug)?.id;
  const session = accessToken && workspaceId ? { accessToken, workspaceId } : undefined;
  const [saved, setSaved] = useState<Connection>();
  const [format, setFormat] = useState<ConnectionFormat>();
  const load = useMemo(
    () =>
      accessToken && workspaceId && connectionId !== null
        ? () => listAutomationConnections(accessToken, workspaceId)
        : undefined,
    [accessToken, workspaceId, connectionId],
  );
  const { data, error, failure } = useResource(load);
  const current = saved ?? data?.connections.find((entry) => entry.id === connectionId);
  const kind = current?.format ?? format;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="max-h-[90dvh] overflow-y-auto sm:max-w-xl"
        // A stray click beside it must not throw away what was typed.
        onInteractOutside={(event) => event.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>{current ? current.name : 'Connect an app'}</DialogTitle>
          <DialogDescription>
            {current
              ? 'Changes count right away for every automation that uses this app.'
              : 'You do this once. After that, every automation can send leads there.'}
          </DialogDescription>
        </DialogHeader>
        {connectionId !== null && !current ? (
          error ? (
            <p role="alert" className="text-sm text-destructive">
              {describeError(failure ?? error, 'open this app')}
            </p>
          ) : data ? (
            <p role="alert" className="text-sm text-destructive">
              This app is no longer connected. Choose another one.
            </p>
          ) : (
            <LoadingSkeleton label="Opening the app…" variant="form" />
          )
        ) : kind === undefined ? (
          <div className="grid gap-3 sm:grid-cols-2">
            {KINDS.map(({ format: value, icon: Icon, title, hint }) => (
              <button
                key={value}
                type="button"
                className="flex flex-col items-start gap-1 rounded-lg border bg-card p-4 text-left text-sm transition-colors outline-none hover:border-primary focus-visible:ring-[3px] focus-visible:ring-ring/50"
                onClick={() => setFormat(value)}
              >
                <Icon aria-hidden="true" className="mb-1 size-5 text-primary" />
                <span className="font-medium">{title}</span>
                <span className="text-muted-foreground">{hint}</span>
              </button>
            ))}
          </div>
        ) : session ? (
          <>
            {current ? (
              <TestPanel session={session} connection={current} onTested={onTested} />
            ) : null}
            <ConnectionForm
              key={current?.id ?? kind}
              session={session}
              format={kind}
              current={current}
              onSaved={async (connection) => {
                await onSaved(connection.id);
                setSaved(connection);
              }}
              onRemoved={async () => {
                await onRemoved();
                onClose();
              }}
              onClose={onClose}
            />
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function TestPanel({
  session,
  connection,
  onTested,
}: {
  session: Session;
  connection: Connection;
  onTested(): Promise<void>;
}): JSX.Element {
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<{ arrived: boolean; text: string }>();

  async function test() {
    setTesting(true);
    setResult(undefined);
    try {
      const { delivered, errorCode } = await testAutomationConnection(
        session.accessToken,
        session.workspaceId,
        connection.id,
      );
      setResult(
        delivered
          ? { arrived: true, text: 'It arrived. The connection works.' }
          : { arrived: false, text: sendFailureText(errorCode ?? '') },
      );
      await onTested();
    } catch (caught) {
      setResult({ arrived: false, text: describeError(caught, 'send the test') });
    } finally {
      setTesting(false);
    }
  }

  return (
    <div className="flex flex-col gap-2 rounded-lg border bg-muted/40 p-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="flex min-w-0 items-center gap-2 font-medium">
          <CircleCheckIcon aria-hidden="true" className="size-4 shrink-0 text-primary" />
          Connected
        </p>
        <Button type="button" size="sm" variant="outline" disabled={testing} onClick={test}>
          {testing ? 'Sending…' : 'Send a test'}
        </Button>
      </div>
      <p className="text-muted-foreground">
        {connection.format === 'claude_routine'
          ? 'The test starts your routine for real, with a made-up lead.'
          : 'The test sends a made-up lead, not a real customer.'}
      </p>
      {result ? (
        <p
          role={result.arrived ? 'status' : 'alert'}
          className={result.arrived ? 'font-medium' : 'text-destructive'}
        >
          {result.text}
        </p>
      ) : null}
    </div>
  );
}

function ClaudeSteps(): JSX.Element {
  return (
    <ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
      <li>
        Open{' '}
        <a
          href={ROUTINES_PAGE}
          target="_blank"
          rel="noreferrer"
          className="text-foreground underline underline-offset-2"
        >
          your Claude routines
        </a>{' '}
        and create or edit one.
      </li>
      <li>Add another trigger and choose API.</li>
      <li>Copy the web address and the token it shows, and paste them here.</li>
    </ol>
  );
}

function ConnectionForm({
  session,
  format,
  current,
  onSaved,
  onRemoved,
  onClose,
}: {
  session: Session;
  format: ConnectionFormat;
  current: Connection | undefined;
  onSaved(connection: Connection): Promise<void>;
  onRemoved(): Promise<void>;
  onClose(): void;
}): JSX.Element {
  const id = useId();
  const forClaude = format === 'claude_routine';
  const [name, setName] = useState(current?.name ?? (forClaude ? 'Claude' : ''));
  const [url, setUrl] = useState(current?.url ?? '');
  const [auth, setAuth] = useState<ConnectionAuth>(
    current?.auth ?? (forClaude ? 'bearer' : 'none'),
  );
  const [headerName, setHeaderName] = useState(current?.headerName ?? '');
  const [secret, setSecret] = useState('');
  const [errors, setErrors] = useState<Partial<Record<string, string>>>({});
  const [failure, setFailure] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(false);
  const keyKept = current?.hasSecret === true && current.auth === auth;

  async function run(action: () => Promise<void>, phrase: string) {
    setBusy(true);
    setFailure(undefined);
    try {
      await action();
    } catch (caught) {
      setFailure(describeError(caught, phrase));
    } finally {
      setBusy(false);
    }
  }

  function save(event: FormEvent) {
    // The dialog sits inside the automation's page in React's tree.
    event.preventDefault();
    event.stopPropagation();
    const parsed = saveConnectionRequestSchema.safeParse({
      name,
      format,
      url,
      auth,
      headerName: auth === 'header' ? headerName : null,
      ...(auth !== 'none' && secret.trim() !== '' ? { secret } : {}),
    });
    const wrong = new Set(parsed.success ? [] : parsed.error.issues.map((issue) => issue.path[0]));
    const next: Partial<Record<string, string>> = {
      ...(wrong.has('name') ? { name: 'Give it a name.' } : {}),
      ...(wrong.has('url') || (forClaude && !isClaudeRoutineUrl(url.trim()))
        ? {
            url: forClaude
              ? 'Paste the whole address from the routine. It starts with https://api.anthropic.com and ends with /fire.'
              : 'Enter a full web address that starts with https://.',
          }
        : {}),
      ...(wrong.has('headerName')
        ? { headerName: 'Use the name the app gives, like X-Api-Key.' }
        : {}),
      ...(wrong.has('secret')
        ? { secret: 'The key has a character that cannot be sent. Copy it again.' }
        : auth !== 'none' && secret.trim() === '' && !keyKept
          ? { secret: forClaude ? 'Paste the token.' : 'Enter the key.' }
          : {}),
    };
    setErrors(next);
    if (!parsed.success || Object.keys(next).length > 0) return;
    void run(async () => {
      const answer = await saveAutomationConnection(
        session.accessToken,
        session.workspaceId,
        current?.id ?? null,
        parsed.data,
      );
      setSecret('');
      await onSaved(answer.connection);
    }, 'save this app');
  }

  return (
    <form noValidate className="flex flex-col gap-4" onSubmit={save}>
      {forClaude && !current ? <ClaudeSteps /> : null}
      <FormField id={`${id}-name`} label="Name" error={errors['name']}>
        <Input
          maxLength={80}
          placeholder={forClaude ? undefined : 'For example, Zapier'}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </FormField>
      <FormField id={`${id}-url`} label="Web address" error={errors['url']}>
        <Input
          type="url"
          inputMode="url"
          autoComplete="off"
          placeholder={
            forClaude
              ? 'https://api.anthropic.com/v1/claude_code/routines/…/fire'
              : 'https://hooks.example.com/…'
          }
          value={url}
          onChange={(event) => setUrl(event.target.value)}
        />
      </FormField>
      {forClaude ? null : (
        <FormField id={`${id}-auth`} label="Does the app need a key?">
          <NativeSelect
            value={auth}
            onChange={(event) => {
              const picked = event.target.value;
              setAuth(picked === 'bearer' || picked === 'header' ? picked : 'none');
            }}
          >
            <option value="none">No, the address is enough</option>
            <option value="bearer">Yes, an API key or token</option>
            <option value="header">Yes, in a header with its own name</option>
          </NativeSelect>
        </FormField>
      )}
      {auth === 'header' ? (
        <FormField id={`${id}-header`} label="Header name" error={errors['headerName']}>
          <Input
            autoComplete="off"
            placeholder="X-Api-Key"
            value={headerName}
            onChange={(event) => setHeaderName(event.target.value)}
          />
        </FormField>
      ) : null}
      {auth === 'none' ? null : (
        <FormField
          id={`${id}-secret`}
          label={forClaude ? 'Token' : 'Key'}
          hint={
            keyKept
              ? `A ${forClaude ? 'token' : 'key'} is saved. Leave this empty to keep it.`
              : 'It is stored locked, and nobody can read it back here.'
          }
          error={errors['secret']}
        >
          <Input
            type="password"
            autoComplete="off"
            value={secret}
            onChange={(event) => setSecret(event.target.value)}
          />
        </FormField>
      )}
      {failure ? (
        <p role="alert" className="text-sm text-destructive">
          {failure}
        </p>
      ) : null}
      {removing && current ? (
        <div className="flex flex-col gap-3 rounded-lg border border-destructive/40 p-4 text-sm">
          <p>
            Remove {current.name}? Its key is deleted, and automations that use it stop sending
            leads there.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              variant="destructive"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await archiveAutomationConnection(
                    session.accessToken,
                    session.workspaceId,
                    current.id,
                  );
                  await onRemoved();
                }, 'remove this app')
              }
            >
              Yes, remove it
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={() => setRemoving(false)}>
              Keep it
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" disabled={busy}>
            {busy ? 'Saving…' : current ? 'Save changes' : 'Connect'}
          </Button>
          {current ? (
            <>
              <Button type="button" variant="outline" onClick={onClose}>
                Done
              </Button>
              <Button
                type="button"
                variant="ghost"
                className="ml-auto text-destructive"
                onClick={() => setRemoving(true)}
              >
                Remove
              </Button>
            </>
          ) : null}
        </div>
      )}
    </form>
  );
}

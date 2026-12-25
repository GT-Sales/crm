'use client';

import { useCallback, useId, useMemo, useState, type FormEvent, type JSX } from 'react';
import {
  APP_EVENTS,
  APP_PERMISSIONS,
  type AppEvent,
  type AppKey,
  type AppPermission,
  type Connection,
  type ConnectedAppsResponse,
  type ListConnectionsResponse,
} from '@gt-sales/contracts';
import {
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FormField,
  Input,
  Label,
} from '@gt-sales/ui';

import {
  API_BASE_URL,
  createAppKey,
  getConnectedApps,
  listAutomationConnections,
  revokeAppKey,
  saveAppSubscription,
} from '../lib/api';
import { describeError } from '../lib/error-text';
import { relativeTime } from '../lib/dates';
import { toast } from '../lib/toast';
import { useResource, type Resource } from '../lib/use-resource';
import { ConnectionDialog } from './automations/connection-dialog';
import { sendFailureText } from './automations/connection-words';
import { LoadingSkeleton } from './crm/loading-skeleton';
import { useStaffSession } from './staff-session-provider';

const EVENT_LABELS: Readonly<Record<AppEvent, string>> = {
  'lead.created': 'A new lead comes in',
  'lead.status_changed': 'A status changes',
  'lead.updated': 'A detail changes',
  'lead.replied': 'A customer replies',
  'lead.unsubscribed': 'A customer unsubscribes',
};

const PERMISSION_LABELS: Readonly<Record<AppPermission, string>> = {
  'leads:read': 'Read leads',
  'leads:write': 'Change status and details',
  'notes:write': 'Add notes',
  'tasks:write': 'Add tasks',
  'emails:send': 'Send emails',
};

type Session = { accessToken: string; workspaceId: string };
type Loaded = ConnectedAppsResponse & Pick<ListConnectionsResponse, 'connections'>;

/**
 * The site's connected apps (n8n, Zapier, its own system): what each one is
 * told when something happens to a lead, and the keys apps work leads with.
 * `integration.manage`, the owner's; checked server-side.
 */
export function ConnectedApps({ workspaceSlug }: { workspaceSlug: string }): JSX.Element | null {
  const { accessToken, workspaces } = useStaffSession();
  const workspace = workspaces.find((item) => item.slug === workspaceSlug);
  const workspaceId = workspace?.id;
  const isOwner = workspace?.roles.includes('owner') ?? false;
  const session = useMemo(
    () => (accessToken && workspaceId && isOwner ? { accessToken, workspaceId } : undefined),
    [accessToken, workspaceId, isOwner],
  );
  const load = useMemo(
    () =>
      session
        ? async (): Promise<Loaded> => {
            const [apps, { connections }] = await Promise.all([
              getConnectedApps(session.accessToken, session.workspaceId),
              listAutomationConnections(session.accessToken, session.workspaceId),
            ]);
            return { ...apps, connections };
          }
        : undefined,
    [session],
  );
  const resource = useResource(load);
  if (!session) return null;
  const { data, error, failure, reload } = resource;

  return (
    <section aria-labelledby="connected-apps" className="flex flex-col gap-6">
      <div>
        <h2 id="connected-apps" className="text-base font-medium">
          Connected apps
        </h2>
        <p className="text-sm text-muted-foreground">
          Link this website’s leads with n8n, Zapier or any other app.
        </p>
      </div>
      {!data && error ? (
        <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-destructive">
          {describeError(failure ?? error, 'load the connected apps')}
          <Button type="button" size="sm" variant="outline" onClick={() => void reload()}>
            Try again
          </Button>
        </div>
      ) : !data ? (
        <LoadingSkeleton label="Loading the connected apps…" variant="form" />
      ) : !data.ready ? (
        <p className="rounded-lg border p-4 text-sm text-muted-foreground">
          This is not switched on yet. It needs a database update first.
        </p>
      ) : (
        <>
          <Signals
            workspaceSlug={workspaceSlug}
            session={session}
            data={data}
            resource={resource}
          />
          <Keys session={session} keys={data.keys} resource={resource} />
        </>
      )}
    </section>
  );
}

function Signals({
  workspaceSlug,
  session,
  data,
  resource,
}: {
  workspaceSlug: string;
  session: Session;
  data: Loaded;
  resource: Resource<Loaded>;
}): JSX.Element {
  /** The app whose dialog is open; null for a new one. */
  const [open, setOpen] = useState<string | null>();
  const { reload } = resource;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-medium">The CRM tells an app</h3>
          <p className="text-sm text-muted-foreground">Tick what each app should hear about.</p>
        </div>
        <Button type="button" size="sm" onClick={() => setOpen(null)}>
          Connect an app
        </Button>
      </div>
      {data.connections.length === 0 ? (
        <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
          No app is connected yet.
        </p>
      ) : (
        <ul className="crm-settings-surface divide-y rounded-lg border">
          {data.connections.map((connection) => (
            <SignalRow
              key={connection.id}
              session={session}
              connection={connection}
              events={
                data.subscriptions.find((entry) => entry.connectionId === connection.id)?.events ??
                []
              }
              onEdit={() => setOpen(connection.id)}
              onSaved={(events) =>
                resource.mutate((current) => ({
                  ...current,
                  subscriptions: [
                    ...current.subscriptions.filter(
                      (entry) => entry.connectionId !== connection.id,
                    ),
                    { connectionId: connection.id, events },
                  ],
                }))
              }
            />
          ))}
        </ul>
      )}
      {open === undefined ? null : (
        <ConnectionDialog
          workspaceSlug={workspaceSlug}
          connectionId={open}
          onSaved={reload}
          onTested={reload}
          onRemoved={reload}
          onClose={() => setOpen(undefined)}
        />
      )}
    </div>
  );
}

function SignalRow({
  session,
  connection,
  events,
  onEdit,
  onSaved,
}: {
  session: Session;
  connection: Connection;
  events: readonly AppEvent[];
  onEdit(): void;
  onSaved(events: AppEvent[]): void;
}): JSX.Element {
  const id = useId();
  const [saving, setSaving] = useState<readonly AppEvent[]>();
  const [failure, setFailure] = useState<string>();
  const shown = saving ?? events;

  async function toggle(event: AppEvent) {
    const next = APP_EVENTS.filter((entry) =>
      entry === event ? !events.includes(entry) : events.includes(entry),
    );
    setSaving(next);
    setFailure(undefined);
    try {
      const { subscription } = await saveAppSubscription(
        session.accessToken,
        session.workspaceId,
        connection.id,
        { events: next },
      );
      onSaved(subscription.events);
      toast(`Saved for ${connection.name}.`);
    } catch (caught) {
      setFailure(describeError(caught, 'save this'));
    } finally {
      setSaving(undefined);
    }
  }

  return (
    <li className="flex flex-col gap-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="font-medium break-words">{connection.name}</p>
          <p className="text-xs break-all text-muted-foreground">
            {URL.canParse(connection.url) ? new URL(connection.url).host : connection.url}
            {connection.lastSentAt ? ` · last sent ${relativeTime(connection.lastSentAt)}` : ''}
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          aria-label={`Edit or test ${connection.name}`}
          onClick={onEdit}
        >
          Edit or test
        </Button>
      </div>
      <fieldset disabled={saving !== undefined}>
        <legend className="sr-only">What {connection.name} is told</legend>
        <div className="flex flex-wrap gap-x-6 gap-y-3">
          {APP_EVENTS.map((event) => (
            <div key={event} className="flex items-center gap-2">
              <Checkbox
                id={`${id}-${event}`}
                checked={shown.includes(event)}
                disabled={saving !== undefined}
                onCheckedChange={() => void toggle(event)}
              />
              <Label htmlFor={`${id}-${event}`} className="font-normal">
                {EVENT_LABELS[event]}
              </Label>
            </div>
          ))}
        </div>
      </fieldset>
      {connection.lastErrorCode ? (
        <p className="text-sm text-destructive">
          The last one did not arrive. {sendFailureText(connection.lastErrorCode)}
        </p>
      ) : null}
      {failure ? (
        <p role="alert" className="text-sm text-destructive">
          {failure}
        </p>
      ) : null}
    </li>
  );
}

function Keys({
  session,
  keys,
  resource,
}: {
  session: Session;
  keys: readonly AppKey[];
  resource: Resource<Loaded>;
}): JSX.Element {
  const [making, setMaking] = useState(false);
  const [removing, setRemoving] = useState<AppKey>();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();
  const working = keys.filter((key) => key.revokedAt === null);

  async function remove(key: AppKey) {
    setBusy(true);
    setFailure(undefined);
    try {
      const answer = await revokeAppKey(session.accessToken, session.workspaceId, key.id);
      resource.mutate((current) => ({
        ...current,
        keys: current.keys.map((entry) => (entry.id === key.id ? answer.key : entry)),
      }));
      setRemoving(undefined);
      toast(`${key.name} can no longer use the CRM.`);
    } catch (caught) {
      setFailure(describeError(caught, 'remove this key'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-medium">An app works in the CRM</h3>
          <p className="text-sm text-muted-foreground">
            Give each app its own key, with only what it needs.
          </p>
        </div>
        <Button type="button" size="sm" onClick={() => setMaking(true)}>
          Make a key
        </Button>
      </div>
      {working.length === 0 ? (
        <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
          No app has a key yet.
        </p>
      ) : (
        <ul className="crm-settings-surface divide-y rounded-lg border">
          {working.map((key) => (
            <li key={key.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
              <div className="min-w-0">
                <p className="font-medium break-words">{key.name}</p>
                <p className="text-sm text-muted-foreground">
                  {key.permissions.map((permission) => PERMISSION_LABELS[permission]).join(', ')}
                </p>
                <p className="text-xs text-muted-foreground">
                  {key.lastUsedAt ? `Last used ${relativeTime(key.lastUsedAt)}` : 'Not used yet'}
                </p>
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                aria-label={`Remove the key ${key.name}`}
                onClick={() => {
                  setFailure(undefined);
                  setRemoving(key);
                }}
              >
                Remove
              </Button>
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-muted-foreground">
        The app calls <code className="break-all">{API_BASE_URL}/api/v1/apps</code>
      </p>
      {making ? (
        <MakeKeyDialog
          session={session}
          onMade={(key) =>
            resource.mutate((current) => ({ ...current, keys: [...current.keys, key] }))
          }
          onClose={() => setMaking(false)}
        />
      ) : null}
      <Dialog
        open={removing !== undefined}
        onOpenChange={(next) => !next && !busy && setRemoving(undefined)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Remove the key {removing?.name}?</DialogTitle>
            <DialogDescription>
              The app stops working in the CRM right away. This cannot be undone, but you can make a
              new key.
            </DialogDescription>
          </DialogHeader>
          {failure ? (
            <p role="alert" className="text-sm text-destructive">
              {failure}
            </p>
          ) : null}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => setRemoving(undefined)}
            >
              Keep it
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={busy}
              onClick={() => removing && void remove(removing)}
            >
              {busy ? 'Removing…' : 'Remove the key'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function MakeKeyDialog({
  session,
  onMade,
  onClose,
}: {
  session: Session;
  onMade(key: AppKey): void;
  onClose(): void;
}): JSX.Element {
  const id = useId();
  const [name, setName] = useState('');
  const [permissions, setPermissions] = useState<readonly AppPermission[]>(['leads:read']);
  const [secret, setSecret] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();

  async function make(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (name.trim() === '' || permissions.length === 0) {
      setFailure(
        name.trim() === '' ? 'Give the key a name.' : 'Tick at least one thing the app may do.',
      );
      return;
    }
    setBusy(true);
    setFailure(undefined);
    try {
      const answer = await createAppKey(session.accessToken, session.workspaceId, {
        name: name.trim(),
        permissions: [...permissions],
      });
      setSecret(answer.secret);
      onMade(answer.key);
    } catch (caught) {
      setFailure(describeError(caught, 'make the key'));
    } finally {
      setBusy(false);
    }
  }

  const copy = useCallback(async () => {
    if (secret === undefined) return;
    try {
      await navigator.clipboard.writeText(secret);
      toast('Key copied.');
    } catch {
      setFailure('The browser did not allow copying. Select the key and copy it yourself.');
    }
  }, [secret]);

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent
        // A stray click beside it must not lose a key that is shown once.
        onInteractOutside={(event) => event.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>{secret === undefined ? 'Make a key' : 'Copy your key now'}</DialogTitle>
          <DialogDescription>
            {secret === undefined
              ? 'The app uses it to sign in to the CRM.'
              : 'You see it only this once. Paste it into your app, and share it with nobody else.'}
          </DialogDescription>
        </DialogHeader>
        {secret === undefined ? (
          <form noValidate className="flex flex-col gap-4" onSubmit={(event) => void make(event)}>
            <FormField id={`${id}-name`} label="Name">
              <Input
                maxLength={80}
                placeholder="For example, n8n"
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </FormField>
            <fieldset className="flex flex-col gap-3">
              <legend className="mb-3 text-sm font-medium">What may the app do?</legend>
              {APP_PERMISSIONS.map((permission) => (
                <div key={permission} className="flex items-center gap-2">
                  <Checkbox
                    id={`${id}-${permission}`}
                    checked={permissions.includes(permission)}
                    onCheckedChange={() =>
                      setPermissions(
                        APP_PERMISSIONS.filter((entry) =>
                          entry === permission
                            ? !permissions.includes(entry)
                            : permissions.includes(entry),
                        ),
                      )
                    }
                  />
                  <Label htmlFor={`${id}-${permission}`} className="font-normal">
                    {PERMISSION_LABELS[permission]}
                  </Label>
                </div>
              ))}
            </fieldset>
            {failure ? (
              <p role="alert" className="text-sm text-destructive">
                {failure}
              </p>
            ) : null}
            <Button type="submit" className="self-start" disabled={busy}>
              {busy ? 'Making…' : 'Make the key'}
            </Button>
          </form>
        ) : (
          <div className="flex flex-col gap-4">
            <code className="rounded-lg border bg-muted/40 p-3 text-sm break-all">{secret}</code>
            {failure ? (
              <p role="alert" className="text-sm text-destructive">
                {failure}
              </p>
            ) : null}
            <div className="flex gap-2">
              <Button type="button" onClick={() => void copy()}>
                Copy the key
              </Button>
              <Button type="button" variant="outline" onClick={onClose}>
                I saved it
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

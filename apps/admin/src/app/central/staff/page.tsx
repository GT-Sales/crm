'use client';

import { useMemo, useState } from 'react';
import { Button, Input } from '@gt-sales/ui';
import { staffRoleNames, type StaffRoleName } from '@gt-sales/types';
import type {
  CentralStaffRequest,
  CentralStaffResponse,
  StaffWorkspace,
} from '@gt-sales/contracts';
import { useStaffSession } from '../../../components/staff-session-provider';
import { useCentralSites } from '../../../components/central-sites';
import { Directory } from './directory';
import { centralStaff } from '../../../lib/api';
import { useResource } from '../../../lib/use-resource';
import { toastPromise } from '../../../lib/toast';

export default function CentralStaff() {
  const { accessToken } = useStaffSession();
  const { data, error } = useCentralSites();
  const [email, setEmail] = useState('');
  const [subject, setSubject] = useState('');
  const [revision, refresh] = useState(0);
  const sites = useMemo(() => data?.workspaces.filter((s) => s.roles.includes('owner')), [data]);
  return (
    <>
      <h1 className="text-2xl font-semibold">Staff access</h1>
      <p className="mb-5 mt-1 text-sm text-muted-foreground">
        Use a sign-in email to invite someone or change their roles on individual sites.
      </p>
      {error ? (
        <p role="alert">Unable to load your sites.</p>
      ) : !sites ? (
        <p role="status">Loading sites…</p>
      ) : sites.length === 0 ? (
        <p>You need the owner role on a site to manage its staff.</p>
      ) : (
        <>
          <form
            className="flex max-w-xl flex-wrap gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              setSubject(email.trim().toLowerCase());
            }}
          >
            <Input
              className="min-w-44 flex-1 bg-background"
              aria-label="Staff email"
              type="email"
              placeholder="Staff email"
              required
              maxLength={254}
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                setSubject('');
              }}
            />
            <Button type="submit">Find staff</Button>
          </form>
          {subject && accessToken && (
            <div className="mt-6 grid gap-4 lg:grid-cols-2">
              {sites.map((site) => (
                <Assignment
                  key={site.id + subject}
                  onSaved={() => refresh((n) => n + 1)}
                  site={site}
                  token={accessToken}
                  email={subject}
                />
              ))}
            </div>
          )}
          {accessToken && <Directory key={revision} sites={sites} token={accessToken} />}
        </>
      )}
    </>
  );
}

function Assignment({
  onSaved,
  site,
  token,
  email,
}: {
  onSaved: () => void;
  site: StaffWorkspace;
  token: string;
  email: string;
}) {
  const workspaceId = site.id;
  const load = useMemo(
    () => () => centralStaff(token, { operation: 'lookup', workspaceId, email }),
    [token, workspaceId, email],
  );
  const { data, error, reload, loading, mutate } = useResource(load);
  return (
    <section className="rounded-xl border bg-background p-5" aria-label={site.name}>
      <h2 className="mb-3 font-semibold">{site.name}</h2>
      {error ? (
        <Button variant="outline" onClick={() => void reload()}>
          Retry lookup
        </Button>
      ) : !data || loading ? (
        <p role="status">Looking up membership…</p>
      ) : (
        <AccessForm
          key={data.requestId}
          membership={data.membership}
          save={async (input) => {
            const result = await toastPromise(centralStaff(token, input), {
              loading: 'Saving access…',
              success: site.name + ' access saved.',
              error: 'Could not save. Check the current membership and try again.',
            });
            mutate(() => result);
            onSaved();
          }}
          email={email}
          workspaceId={workspaceId}
        />
      )}
    </section>
  );
}

function AccessForm({
  membership,
  save,
  email,
  workspaceId,
}: {
  membership: CentralStaffResponse['membership'];
  save: (input: CentralStaffRequest) => Promise<void>;
  email: string;
  workspaceId: string;
}) {
  const [roles, setRoles] = useState<StaffRoleName[]>(membership?.roles ?? ['viewer']);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const submit = async (revoke: boolean) => {
    if (busy) return;
    setBusy(true);
    const target = { email, workspaceId };
    try {
      if (revoke && membership)
        await save({ ...target, operation: 'revoke', membershipId: membership.membershipId });
      else if (membership)
        await save({
          ...target,
          operation: 'update',
          roles,
          membershipId: membership.membershipId,
        });
      else await save({ ...target, operation: 'invite', roles });
    } catch {
      setBusy(false);
      setConfirm(false);
    }
  };
  const pending = membership?.status === 'pending';
  if (membership?.isSelf) return <p>Your own access can only be changed by another owner.</p>;
  return (
    <>
      <p className="mb-4 text-sm text-muted-foreground">
        {pending ? 'Invitation pending' : membership ? 'Active member' : 'No matching membership'}
      </p>
      <fieldset
        disabled={busy || pending || confirm}
        className="grid grid-cols-2 gap-2 sm:grid-cols-3"
      >
        <legend className="mb-2 text-sm font-medium">Site roles</legend>
        {staffRoleNames.map((role) => (
          <label key={role} className="flex items-center gap-2 text-sm capitalize">
            <input
              type="checkbox"
              checked={roles.includes(role)}
              onChange={(e) =>
                setRoles(
                  e.target.checked ? [...roles, role] : roles.filter((value) => value !== role),
                )
              }
            />
            {role}
          </label>
        ))}
      </fieldset>
      <div className="mt-5 flex flex-wrap gap-2">
        {confirm ? (
          <>
            <Button variant="destructive" disabled={busy} onClick={() => void submit(true)}>
              Confirm removal
            </Button>
            <Button variant="outline" disabled={busy} onClick={() => setConfirm(false)}>
              Cancel
            </Button>
          </>
        ) : (
          <>
            {!pending && (
              <Button disabled={busy || !roles.length} onClick={() => void submit(false)}>
                {membership ? 'Save roles' : 'Send invitation'}
              </Button>
            )}
            {membership && (
              <Button disabled={busy} variant="outline" onClick={() => setConfirm(true)}>
                {pending ? 'Cancel invitation' : 'Revoke access'}
              </Button>
            )}
          </>
        )}
      </div>
    </>
  );
}

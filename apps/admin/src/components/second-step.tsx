'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Button, Input, Label } from '@gt-sales/ui';

import { getStaffAuth } from '../lib/supabase-auth';

type Setup = { qrCode: string; secret: string };
type Factor = { id: string; setup?: Setup };

/** The person's authenticator, or a new one to scan when they have none yet. */
async function prepareFactor(): Promise<Factor> {
  const { mfa } = getStaffAuth();
  const { data: factors, error } = await mfa.listFactors();
  if (error) throw error;
  const verified = factors.totp[0];
  if (verified) return { id: verified.id };
  // A setup that was started and never finished cannot be shown again.
  for (const factor of factors.all) {
    if (factor.factor_type === 'totp' && factor.status === 'unverified') {
      const { error: removal } = await mfa.unenroll({ factorId: factor.id });
      if (removal) throw removal;
    }
  }
  const { data, error: enrolment } = await mfa.enroll({
    factorType: 'totp',
    friendlyName: 'GT Sales CRM',
    issuer: 'GT Sales CRM',
  });
  if (enrolment) throw enrolment;
  return { id: data.id, setup: { qrCode: data.totp.qr_code, secret: data.totp.secret } };
}

/**
 * The second step of signing in: the 6-digit code of an authenticator app,
 * set up here the first time. Works on the staff session already in this
 * browser; `onVerified` gets the upgraded access token.
 */
export function SecondStep({
  onVerified,
}: {
  onVerified: (accessToken: string) => Promise<void> | void;
}) {
  const [factor, setFactor] = useState<Factor>();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>();
  // One setup per visit, also when React runs the effect twice.
  const preparing = useRef<Promise<Factor>>(undefined);

  useEffect(() => {
    let current = true;
    preparing.current ??= prepareFactor();
    preparing.current.then(
      (ready) => {
        if (current) setFactor(ready);
      },
      () => {
        if (current) {
          setMessage('The code step could not be opened. Reload the page, or sign in again.');
        }
      },
    );
    return () => {
      current = false;
    };
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!factor || busy) return;
    setBusy(true);
    setMessage(undefined);
    try {
      const { data, error } = await getStaffAuth().mfa.challengeAndVerify({
        factorId: factor.id,
        code,
      });
      if (error) {
        setCode('');
        setMessage('That code did not work. Enter the newest code from the app.');
        return;
      }
      await onVerified(data.access_token);
    } catch {
      setMessage('The CRM is not responding. Try again in a minute.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {factor?.setup ? (
        <>
          <ol className="list-decimal space-y-1 pl-5 text-sm">
            <li>Install an authenticator app on your phone, such as Google Authenticator.</li>
            <li>In the app, scan this picture.</li>
            <li>Type the 6-digit code the app shows.</li>
          </ol>
          {/* A data: image from Supabase Auth; there is nothing for next/image to optimise. */}
          <img
            src={factor.setup.qrCode}
            alt="QR code for your authenticator app"
            className="mx-auto size-44 rounded-lg border border-border bg-white p-2 shadow-xs"
          />
          <p className="text-sm text-muted-foreground">
            Can’t scan it? Type this key into the app:{' '}
            <code className="rounded border bg-muted px-1.5 font-mono break-all text-foreground">
              {factor.setup.secret}
            </code>
          </p>
        </>
      ) : null}
      {factor ? (
        <form className="flex flex-col gap-4" onSubmit={submit} aria-label="Authenticator code">
          <div className="flex flex-col gap-2">
            <Label htmlFor="second-step-code">6-digit code from your app</Label>
            <Input
              id="second-step-code"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{6}"
              maxLength={6}
              required
              disabled={busy}
              value={code}
              onChange={(event) => setCode(event.target.value.replace(/\D/g, ''))}
            />
          </div>
          <Button type="submit" disabled={busy || code.length !== 6} className="w-full">
            {busy ? 'Please wait…' : 'Confirm'}
          </Button>
        </form>
      ) : message ? null : (
        <p role="status" className="text-sm text-muted-foreground">
          Loading…
        </p>
      )}
      {message ? (
        <p role="alert" className="text-sm text-muted-foreground">
          {message}
        </p>
      ) : null}
      {factor && !factor.setup ? (
        <p className="text-sm text-muted-foreground">
          Lost your phone? Ask the owner to reset your code step.
        </p>
      ) : null}
    </div>
  );
}

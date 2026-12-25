'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { ArrowRightIcon, EyeIcon, EyeOffIcon } from 'lucide-react';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  Label,
} from '@gt-sales/ui';

import { useStaffSession } from '../../components/staff-session-provider';
import { firstWorkspacePath, destinationAfterPrimarySignIn } from '../../lib/auth-navigation';
import {
  getPendingSignInAuth,
  isStaffAuthConfigured,
  isStaffGoogleSignInEnabled,
} from '../../lib/supabase-auth';
import { useGoogleSignIn } from '../../components/google-sign-in';
import { AuthFrame } from '../../components/auth-frame';

const googleMessages = {
  cancelled: 'Google sign-in was cancelled. Try again or sign in with your password.',
  failed: 'Google sign-in could not be completed. Try again or sign in with your password.',
  crm_unavailable:
    'You signed in with Google, but the CRM could not check your access. Try again in a minute.',
};

export default function LoginPage() {
  const router = useRouter();
  const staff = useStaffSession();
  const destination =
    staff.status === 'signed_in' && staff.workspaces.length > 0
      ? firstWorkspacePath(staff.workspaces)
      : undefined;
  useEffect(() => {
    if (destination) router.replace(destination);
  }, [destination, router]);

  const configured = isStaffAuthConfigured();
  const googleEnabled = isStaffGoogleSignInEnabled();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [revealed, setRevealed] = useState(false);
  const [message, setMessage] = useState<string>();
  const [passwordBusy, setBusy] = useState(false);
  const google = useGoogleSignIn(passwordBusy, setMessage);
  const busy = passwordBusy || google.opening;

  useEffect(() => {
    if (!googleEnabled) return;
    const outcome = new URLSearchParams(window.location.search).get('google');
    if (outcome === 'cancelled' || outcome === 'failed' || outcome === 'crm_unavailable') {
      setMessage(googleMessages[outcome]);
    }
  }, [googleEnabled]);

  if (staff.status === 'loading' || destination) {
    return (
      <AuthFrame>
        <p role="status">Checking your staff access…</p>
      </AuthFrame>
    );
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!configured || busy) return;
    setRevealed(false);
    setBusy(true);
    setMessage(undefined);
    const auth = getPendingSignInAuth();

    try {
      const result = await auth.signInWithPassword({ email, password });
      if (result.error || !result.data.session) throw result.error ?? new Error('no session');
      // The password was right. Only the CRM itself can fail from here, so
      // say that rather than "invalid password" (2026-11-13: a stuck backend
      // read as a wrong password for every staff member).
      let destination: string;
      try {
        destination = await destinationAfterPrimarySignIn(result.data.session);
      } catch {
        setMessage(
          'Your password is correct, but the CRM is not responding. Try again in a minute.',
        );
        return;
      }
      router.replace(destination);
    } catch {
      setMessage('Invalid email or password.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthFrame>
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle asChild>
            <h1>Staff sign in</h1>
          </CardTitle>
          <CardDescription>Use your GT Sales staff account.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <form className="flex flex-col gap-4" onSubmit={submit}>
            <div className="flex flex-col gap-2">
              <Label htmlFor="email">Email</Label>
              <Input
                id="email"
                type="email"
                autoComplete="email"
                required
                maxLength={254}
                disabled={!configured || busy}
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="password">Password</Label>
              <div className="relative">
                <Input
                  id="password"
                  className="pr-11"
                  type={revealed ? 'text' : 'password'}
                  autoComplete="current-password"
                  autoCapitalize="none"
                  spellCheck={false}
                  minLength={8}
                  maxLength={128}
                  required
                  disabled={!configured || busy}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                />
                <button
                  type="button"
                  className="absolute inset-y-0 right-0 grid w-11 place-items-center rounded-lg text-muted-foreground hover:text-foreground"
                  aria-label={revealed ? 'Hide password' : 'Show password'}
                  aria-controls="password"
                  disabled={!configured || busy}
                  onClick={() => setRevealed((visible) => !visible)}
                >
                  {revealed ? (
                    <EyeOffIcon aria-hidden="true" className="size-4" />
                  ) : (
                    <EyeIcon aria-hidden="true" className="size-4" />
                  )}
                </button>
              </div>
            </div>
            <Button type="submit" disabled={!configured || busy} className="w-full">
              {passwordBusy ? 'Please wait…' : 'Sign in'}
              {!passwordBusy ? <ArrowRightIcon className="size-4" aria-hidden="true" /> : null}
            </Button>
          </form>
          {google.button ? (
            <>
              <div className="flex items-center gap-3 text-xs text-muted-foreground">
                <span className="h-px flex-1 bg-border" aria-hidden="true" />
                or
                <span className="h-px flex-1 bg-border" aria-hidden="true" />
              </div>
              {google.button}
            </>
          ) : null}
          {message ? (
            <p role="status" aria-live="polite" className="text-sm text-muted-foreground">
              {message}
            </p>
          ) : null}
          {!configured ? (
            <p role="status" className="text-sm text-destructive">
              Staff authentication is not configured for this environment.
            </p>
          ) : null}
          <div className="auth-form-links">
            <Link href="/join" className="text-primary underline underline-offset-4">
              Invited? Create your account
            </Link>
            <Link href="/recovery" className="text-primary underline underline-offset-4">
              Recover access
            </Link>
          </div>
        </CardContent>
      </Card>
    </AuthFrame>
  );
}

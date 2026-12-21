'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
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

import { destinationAfterPrimarySignIn } from '../../lib/auth-navigation';
import {
  getStaffAuth,
  getStaffGoogleAuth,
  isStaffAuthConfigured,
  isStaffGoogleSignInEnabled,
  staffGoogleCallbackPath,
} from '../../lib/supabase-auth';
import { AuthFrame } from '../../components/auth-frame';

const googleMessages = {
  cancelled: 'Google sign-in was cancelled. Try again or sign in with your password.',
  failed: 'Google sign-in could not be completed. Try again or sign in with your password.',
  crm_unavailable:
    'You signed in with Google, but the CRM could not check your access. Try again in a minute.',
};

export default function LoginPage() {
  const router = useRouter();
  const configured = isStaffAuthConfigured();
  const googleEnabled = isStaffGoogleSignInEnabled();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState<string>();
  const [busy, setBusy] = useState<'password' | 'google'>();

  useEffect(() => {
    if (!googleEnabled) return;
    const outcome = new URLSearchParams(window.location.search).get('google');
    if (outcome === 'cancelled' || outcome === 'failed' || outcome === 'crm_unavailable') {
      setMessage(googleMessages[outcome]);
    }

    function restoreAfterBack(event: PageTransitionEvent) {
      if (event.persisted) setBusy(undefined);
    }

    window.addEventListener('pageshow', restoreAfterBack);
    return () => window.removeEventListener('pageshow', restoreAfterBack);
  }, [googleEnabled]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!configured || busy) return;
    setBusy('password');
    setMessage(undefined);
    const auth = getStaffAuth();

    try {
      const result = await auth.signInWithPassword({ email, password });
      if (result.error || !result.data.session) throw result.error ?? new Error('no session');
      // The password was right. Only the CRM itself can fail from here, so
      // say that rather than "invalid password" (2026-11-13: a stuck backend
      // read as a wrong password for every staff member).
      let destination: string;
      try {
        destination = await destinationAfterPrimarySignIn(result.data.session.access_token);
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
      setBusy(undefined);
    }
  }

  async function signInWithGoogle() {
    if (!configured || !googleEnabled || busy) return;
    setBusy('google');
    setMessage(undefined);

    try {
      const { data, error } = await getStaffGoogleAuth().signInWithOAuth({
        provider: 'google',
        options: { redirectTo: `${window.location.origin}${staffGoogleCallbackPath}` },
      });
      if (error || !data.url) throw error ?? new Error('Google sign-in URL is missing.');
    } catch {
      setMessage(googleMessages.failed);
      setBusy(undefined);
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
                disabled={!configured || Boolean(busy)}
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="password">Password</Label>
              <Input
                id="password"
                type="password"
                autoComplete="current-password"
                minLength={8}
                maxLength={128}
                required
                disabled={!configured || Boolean(busy)}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </div>
            <Button type="submit" disabled={!configured || Boolean(busy)} className="w-full">
              {busy === 'password' ? 'Please wait…' : 'Sign in'}
            </Button>
          </form>
          {googleEnabled ? (
            <Button
              type="button"
              variant="outline"
              disabled={!configured || Boolean(busy)}
              onClick={signInWithGoogle}
            >
              {busy === 'google' ? 'Opening Google…' : 'Continue with Google'}
            </Button>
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
          <div className="flex flex-col gap-2 text-center text-sm">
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

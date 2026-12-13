'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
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
import { getStaffAuth, isStaffAuthConfigured } from '../../lib/supabase-auth';
import { AuthFrame } from '../../components/auth-frame';

export default function LoginPage() {
  const router = useRouter();
  const configured = isStaffAuthConfigured();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!configured || busy) return;
    setBusy(true);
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
              <Input
                id="password"
                type="password"
                autoComplete="current-password"
                minLength={8}
                maxLength={128}
                required
                disabled={!configured || busy}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </div>
            <Button type="submit" disabled={!configured || busy} className="w-full">
              {busy ? 'Please wait…' : 'Sign in'}
            </Button>
          </form>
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

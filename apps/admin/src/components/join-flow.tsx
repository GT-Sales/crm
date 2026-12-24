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

import { useGoogleSignIn } from './google-sign-in';
import { PhotoField } from './photo-field';
import { useStaffPhotos } from './staff-photos';
import { useStaffSession } from './staff-session-provider';
import { checkJoin, getStaffWorkspaces, updateStaffProfile } from '../lib/api';
import { firstWorkspacePath } from '../lib/auth-navigation';
import { getStaffAuth, isStaffAuthConfigured } from '../lib/supabase-auth';

/**
 * Creating a staff account from an invitation
 * (docs/superpowers/specs/2026-12-13-staff-invitation-design.md): the email
 * is checked against the pending invitations, Supabase emails a one-time
 * code, and once the code is verified the new member chooses their name and
 * password. Loading their sites accepts the invitation.
 */

type Step = 'email' | 'code' | 'profile';

export const NOT_INVITED_MESSAGE =
  'No invitation found for this email. Ask your admin to invite you.';
const RESEND_WAIT_SECONDS = 60;
const MIN_PASSWORD = 8;

function errorText(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

export function JoinFlow() {
  const router = useRouter();
  const configured = isStaffAuthConfigured();
  const [step, setStep] = useState<Step>('email');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [photo, setPhoto] = useState<string>();
  const { setProfile } = useStaffSession();
  const { reload: reloadPhotos } = useStaffPhotos();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [message, setMessage] = useState<string>();
  const [submitting, setBusy] = useState(false);
  const google = useGoogleSignIn(submitting, setMessage);
  const busy = submitting || google.opening;
  const [resendIn, setResendIn] = useState(0);
  const [accessToken, setAccessToken] = useState<string>();

  useEffect(() => {
    if (resendIn <= 0) return;
    const timer = setTimeout(() => setResendIn((seconds) => seconds - 1), 1000);
    return () => clearTimeout(timer);
  }, [resendIn]);

  async function sendCode(address: string): Promise<void> {
    const { error } = await getStaffAuth().signInWithOtp({
      email: address,
      options: { shouldCreateUser: true },
    });
    if (error) throw error;
    setResendIn(RESEND_WAIT_SECONDS);
  }

  async function run(action: () => Promise<void>, fallback: string) {
    if (!configured || busy) return;
    setBusy(true);
    setMessage(undefined);
    try {
      await action();
    } catch (error) {
      setMessage(errorText(error, fallback));
    } finally {
      setBusy(false);
    }
  }

  function submitEmail(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const address = email.trim().toLowerCase();
    void run(async () => {
      const { invited } = await checkJoin(address);
      if (!invited) {
        setMessage(NOT_INVITED_MESSAGE);
        return;
      }
      await sendCode(address);
      setEmail(address);
      setStep('code');
    }, 'We could not check your invitation. Try again in a minute.');
  }

  function submitCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run(async () => {
      const { data, error } = await getStaffAuth().verifyOtp({
        email,
        token: code.trim(),
        type: 'email',
      });
      if (error || !data.session) throw error ?? new Error('That code did not work.');
      setAccessToken(data.session.access_token);
      setStep('profile');
    }, 'That code did not work. Check it, or send a new one.');
  }

  function resend() {
    void run(() => sendCode(email), 'We could not send a new code. Try again in a minute.');
  }

  function submitProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const displayName = name.trim();
    if (password !== confirm) {
      setMessage('The passwords do not match.');
      return;
    }
    if (!photo) {
      setMessage('Add your photo to continue.');
      return;
    }
    void run(async () => {
      if (!accessToken) throw new Error('Your session has ended. Start again.');
      const { error } = await getStaffAuth().updateUser({ password });
      if (error) throw error;
      // Loading the sites accepts the invitation; the name and photo are set
      // after, on the membership that now exists. If that fails the account is
      // still made, and the site asks for them again before it opens.
      const { workspaces } = await getStaffWorkspaces(accessToken);
      if (workspaces.length > 0)
        await updateStaffProfile(accessToken, { displayName, photo }).then(
          () => {
            setProfile({ displayName, hasPhoto: true });
            reloadPhotos();
          },
          () => undefined,
        );
      router.replace(firstWorkspacePath(workspaces));
    }, 'We could not finish setting up your account. Try again.');
  }

  const progress: Record<Step, number> = { email: 1, code: 2, profile: 3 };
  const descriptions: Record<Step, string> = {
    email: 'Enter the email address your admin invited.',
    code: `We sent a 6-digit code to ${email}. It expires in 1 hour.`,
    profile: 'Add the name and photo your team will see, and a password.',
  };

  return (
    <Card className="w-full max-w-sm">
      <CardHeader>
        <p className="auth-progress">Step {progress[step]} of 3</p>
        <CardTitle asChild>
          <h1>Create your staff account</h1>
        </CardTitle>
        <CardDescription>{descriptions[step]}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {step === 'email' ? (
          <>
            {google.button && (
              <>
                <p className="text-sm">
                  Choose the Google account that matches your invitation, or use an email code
                  below.
                </p>
                {google.button}
              </>
            )}
            <form className="flex flex-col gap-4" onSubmit={submitEmail} aria-label="Your email">
              <div className="flex flex-col gap-2">
                <Label htmlFor="join-email">Email</Label>
                <Input
                  id="join-email"
                  type="email"
                  autoComplete="email"
                  required
                  maxLength={254}
                  disabled={!configured || busy}
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                />
              </div>
              <Button type="submit" disabled={!configured || busy} className="w-full">
                {submitting ? 'Please wait…' : 'Send code'}
              </Button>
            </form>
          </>
        ) : null}

        {step === 'code' ? (
          <form className="flex flex-col gap-4" onSubmit={submitCode} aria-label="Your code">
            <div className="flex flex-col gap-2">
              <Label htmlFor="join-code">6-digit code</Label>
              <Input
                id="join-code"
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
              {submitting ? 'Please wait…' : 'Verify'}
            </Button>
            <Button type="button" variant="ghost" disabled={busy || resendIn > 0} onClick={resend}>
              {resendIn > 0 ? `Resend code in ${resendIn}s` : 'Resend code'}
            </Button>
          </form>
        ) : null}

        {step === 'profile' ? (
          <form className="flex flex-col gap-4" onSubmit={submitProfile} aria-label="Your account">
            <PhotoField name={name} photo={photo} disabled={busy} onChange={setPhoto} />
            <div className="flex flex-col gap-2">
              <Label htmlFor="join-name">Your name</Label>
              <Input
                id="join-name"
                autoComplete="name"
                required
                maxLength={80}
                disabled={busy}
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="join-password">Password</Label>
              <Input
                id="join-password"
                type="password"
                autoComplete="new-password"
                minLength={MIN_PASSWORD}
                maxLength={128}
                required
                disabled={busy}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="join-confirm">Confirm password</Label>
              <Input
                id="join-confirm"
                type="password"
                autoComplete="new-password"
                minLength={MIN_PASSWORD}
                maxLength={128}
                required
                disabled={busy}
                value={confirm}
                onChange={(event) => setConfirm(event.target.value)}
              />
            </div>
            <Button type="submit" disabled={busy} className="w-full">
              {submitting ? 'Please wait…' : 'Finish'}
            </Button>
          </form>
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
        <div className="text-center text-sm">
          <Link href="/login" className="text-primary underline underline-offset-4">
            Already have an account? Sign in
          </Link>
        </div>
      </CardContent>
    </Card>
  );
}

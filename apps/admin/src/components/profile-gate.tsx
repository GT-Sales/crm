'use client';

import { useState, type FormEvent, type ReactNode } from 'react';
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

import { updateStaffProfile } from '../lib/api';
import { describeError } from '../lib/error-text';
import { AuthFrame } from './auth-frame';
import { PhotoField } from './photo-field';
import { useStaffPhotos } from './staff-photos';
import { useStaffSession } from './staff-session-provider';

/**
 * Asks a signed-in person for the name and photo they have not given yet,
 * before any page of the admin opens. The page they came for opens once both
 * are saved. When the CRM sends no profile, nobody is asked.
 */
export function ProfileGate({ children }: { children: ReactNode }) {
  const { profile } = useStaffSession();
  if (!profile || (profile.displayName && profile.hasPhoto)) return children;
  return <CompleteProfile known={profile.displayName ?? ''} hasPhoto={profile.hasPhoto} />;
}

function CompleteProfile({ known, hasPhoto }: { known: string; hasPhoto: boolean }) {
  const { accessToken, setProfile, signOut } = useStaffSession();
  const { own, reload } = useStaffPhotos();
  const [name, setName] = useState(known);
  const [chosen, setChosen] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string>();

  async function submit(event: FormEvent) {
    event.preventDefault();
    const displayName = name.trim();
    if (!accessToken || saving) return;
    if (!displayName) return setMessage('Enter your name.');
    if (!chosen && !hasPhoto) return setMessage('Add your photo to continue.');
    setSaving(true);
    setMessage(undefined);
    try {
      await updateStaffProfile(accessToken, {
        ...(displayName === known ? {} : { displayName }),
        ...(chosen ? { photo: chosen } : {}),
      });
      reload();
      setProfile({ displayName, hasPhoto: true });
    } catch (error) {
      setMessage(describeError(error, 'save your name and photo'));
      setSaving(false);
    }
  }

  return (
    <AuthFrame>
      <Card className="w-full max-w-sm">
        <CardHeader>
          <p className="auth-progress">Staff profile</p>
          <CardTitle asChild>
            <h1>Add your name and photo</h1>
          </CardTitle>
          <CardDescription>
            Your team sees these beside your work. You only do this once.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form
            className="flex flex-col gap-5"
            aria-label="Your name and photo"
            noValidate
            onSubmit={(event) => void submit(event)}
          >
            <PhotoField name={name} photo={chosen ?? own} disabled={saving} onChange={setChosen} />
            <div className="flex flex-col gap-2">
              <Label htmlFor="profile-name">Your name</Label>
              <Input
                id="profile-name"
                autoComplete="name"
                required
                maxLength={80}
                disabled={saving}
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </div>
            {message ? (
              <p role="alert" className="text-sm text-destructive">
                {message}
              </p>
            ) : null}
            <Button type="submit" disabled={saving} className="w-full">
              {saving ? 'Saving…' : 'Save and continue'}
            </Button>
            <Button type="button" variant="ghost" disabled={saving} onClick={() => void signOut()}>
              Sign out
            </Button>
          </form>
        </CardContent>
      </Card>
    </AuthFrame>
  );
}

'use client';

import { useEffect, useId, useState } from 'react';
import { Button } from '@gt-sales/ui';
import {
  getPendingSignInAuth,
  isStaffAuthConfigured,
  isStaffGoogleSignInEnabled,
  staffGoogleCallbackPath,
} from '../lib/supabase-auth';

function GoogleMark() {
  return (
    <svg viewBox="0 0 24 24" className="size-[18px]" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.76h3.57c2.09-1.92 3.27-4.75 3.27-8.09Z"
      />
      <path
        fill="#34A853"
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.76c-.99.66-2.26 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84A11 11 0 0 0 12 23Z"
      />
      <path
        fill="#FBBC05"
        d="M5.84 14.11a6.61 6.61 0 0 1 0-4.22V7.05H2.18a11 11 0 0 0 0 9.9l3.66-2.84Z"
      />
      <path
        fill="#EA4335"
        d="M12 5.36c1.62 0 3.06.56 4.2 1.64l3.15-3.15A10.56 10.56 0 0 0 12 1a11 11 0 0 0-9.82 6.05l3.66 2.84C6.71 7.29 9.14 5.36 12 5.36Z"
      />
    </svg>
  );
}

export function useGoogleSignIn(busy: boolean, setMessage: (message?: string) => void) {
  const [opening, setOpening] = useState(false);
  const googleEnabled = isStaffGoogleSignInEnabled();
  const previewOnly = !googleEnabled && process.env['NEXT_PUBLIC_DEPLOYMENT_ENV'] === 'preview';
  const hintId = useId();
  const configured = isStaffAuthConfigured();
  useEffect(() => {
    function restore(event: PageTransitionEvent) {
      if (event.persisted) setOpening(false);
    }
    window.addEventListener('pageshow', restore);
    return () => window.removeEventListener('pageshow', restore);
  }, []);
  async function signInWithGoogle() {
    if (!configured || !googleEnabled || busy || opening) return;
    setOpening(true);
    setMessage(undefined);

    try {
      const { data, error } = await getPendingSignInAuth().signInWithOAuth({
        provider: 'google',
        options: { redirectTo: `${window.location.origin}${staffGoogleCallbackPath}` },
      });
      if (error || !data.url) throw error ?? new Error('Google sign-in URL is missing.');
    } catch {
      setMessage('Google sign-in could not be completed. Try again or sign in with your password.');
      setOpening(false);
    }
  }

  return {
    opening,
    previewOnly,
    button:
      googleEnabled || previewOnly ? (
        <div className="flex flex-col gap-2">
          <Button
            type="button"
            variant="outline"
            className="min-h-[2.625rem] w-full rounded-lg disabled:text-muted-foreground disabled:opacity-100"
            disabled={!googleEnabled || !configured || busy || opening}
            aria-describedby={previewOnly ? hintId : undefined}
            onClick={googleEnabled ? signInWithGoogle : undefined}
          >
            <GoogleMark />
            {opening ? 'Opening Google…' : 'Continue with Google'}
          </Button>
          {previewOnly && (
            <p id={hintId} className="text-center text-xs text-muted-foreground">
              Google sign-in is disabled in this preview.
            </p>
          )}
        </div>
      ) : null,
  };
}

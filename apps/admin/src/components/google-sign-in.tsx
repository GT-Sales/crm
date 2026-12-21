'use client';

import { useEffect, useState } from 'react';
import { Button } from '@gt-sales/ui';
import {
  getPendingSignInAuth,
  isStaffAuthConfigured,
  isStaffGoogleSignInEnabled,
  staffGoogleCallbackPath,
} from '../lib/supabase-auth';

export function useGoogleSignIn(busy: boolean, setMessage: (message?: string) => void) {
  const [opening, setOpening] = useState(false);
  const googleEnabled = isStaffGoogleSignInEnabled();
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
    button: googleEnabled ? (
      <Button
        type="button"
        variant="outline"
        disabled={!configured || busy || opening}
        onClick={signInWithGoogle}
      >
        {opening ? 'Opening Google…' : 'Continue with Google'}
      </Button>
    ) : null,
  };
}

'use client';

import { createClient } from '@supabase/supabase-js';

export const staffGoogleCallbackPath = '/login/google/callback';

let cachedAuth: ReturnType<typeof createAuth> | undefined;
let cachedGoogleAuth: ReturnType<typeof createAuth> | undefined;

function createAuth(google = false) {
  const url = process.env['NEXT_PUBLIC_SUPABASE_URL'];
  const publishableKey = process.env['NEXT_PUBLIC_SUPABASE_ANON_KEY'];
  if (!url || !publishableKey) throw new Error('Staff authentication is not configured.');

  const googleStorageKey = 'gt-sales-staff-google';
  const { auth } = createClient(url, publishableKey, {
    auth: {
      autoRefreshToken: !google,
      detectSessionInUrl:
        !google &&
        ((callbackUrl, params) =>
          callbackUrl.pathname !== staffGoogleCallbackPath &&
          Boolean(
            params.access_token || params.error || params.error_description || params.error_code,
          )),
      persistSession: true,
      ...(google && {
        flowType: 'pkce',
        storageKey: googleStorageKey,
        // Keep the verifier across redirects in this tab. The staff client
        // owns the persisted session, so discard the OAuth client's copy.
        storage: {
          getItem: (key) => (key === googleStorageKey ? null : sessionStorage.getItem(key)),
          setItem: (key, value) => {
            if (key !== googleStorageKey) sessionStorage.setItem(key, value);
          },
          removeItem: (key) => sessionStorage.removeItem(key),
        },
      }),
    },
  });
  return auth;
}

export function isStaffAuthConfigured(): boolean {
  return Boolean(
    process.env['NEXT_PUBLIC_SUPABASE_URL'] && process.env['NEXT_PUBLIC_SUPABASE_ANON_KEY'],
  );
}

export function isStaffGoogleSignInEnabled(): boolean {
  return process.env['NEXT_PUBLIC_GOOGLE_SIGN_IN'] === 'true';
}

export function getStaffAuth(): ReturnType<typeof createAuth> {
  cachedAuth ??= createAuth();
  return cachedAuth;
}

export function getStaffGoogleAuth(): ReturnType<typeof createAuth> {
  cachedGoogleAuth ??= createAuth(true);
  return cachedGoogleAuth;
}

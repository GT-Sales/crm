'use client';

import { createClient } from '@supabase/supabase-js';

export const staffGoogleCallbackPath = '/login/google/callback';

let cachedAuth: ReturnType<typeof createAuth> | undefined;
let cachedPendingAuth: ReturnType<typeof createAuth> | undefined;

function createAuth(pending = false) {
  const url = process.env['NEXT_PUBLIC_SUPABASE_URL'];
  const publishableKey = process.env['NEXT_PUBLIC_SUPABASE_ANON_KEY'];
  if (!url || !publishableKey) throw new Error('Staff authentication is not configured.');

  const googleStorageKey = 'gt-sales-staff-google';
  const { auth } = createClient(url, publishableKey, {
    auth: {
      autoRefreshToken: !pending,
      detectSessionInUrl:
        !pending &&
        ((callbackUrl, params) =>
          callbackUrl.pathname === '/recovery' &&
          callbackUrl.searchParams.get('mode') === 'update' &&
          Boolean(
            (params.type === 'recovery' && params.access_token && params.refresh_token) ||
            params.error ||
            params.error_description ||
            params.error_code,
          )),
      persistSession: true,
      ...(pending && {
        flowType: 'pkce',
        storageKey: googleStorageKey,
        // Keep the verifier across redirects in this tab. The staff client
        // owns the persisted session, so discard the pending client's copy.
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

export function getPendingSignInAuth(): ReturnType<typeof createAuth> {
  cachedPendingAuth ??= createAuth(true);
  return cachedPendingAuth;
}

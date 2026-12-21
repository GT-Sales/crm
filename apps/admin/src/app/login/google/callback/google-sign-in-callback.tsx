'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef } from 'react';
import { Card, CardDescription, CardHeader, CardTitle } from '@gt-sales/ui';

import { AuthFrame } from '../../../../components/auth-frame';
import { destinationAfterPrimarySignIn } from '../../../../lib/auth-navigation';
import {
  getStaffAuth,
  getStaffGoogleAuth,
  isStaffAuthConfigured,
  isStaffGoogleSignInEnabled,
  staffGoogleCallbackPath,
} from '../../../../lib/supabase-auth';

async function completeGoogleSignIn(callback: URL): Promise<string> {
  if (!isStaffGoogleSignInEnabled()) return '/login';
  if (!isStaffAuthConfigured()) return '/login?google=failed';

  const query = callback.searchParams;
  const fragment = new URLSearchParams(callback.hash.slice(1));
  for (const params of [query, fragment]) {
    if (params.get('error') === 'access_denied' || params.get('error_code') === 'access_denied') {
      return '/login?google=cancelled';
    }
    if (params.has('error') || params.has('error_code') || params.has('error_description')) {
      return '/login?google=failed';
    }
  }

  const code = query.get('code');
  if (!code) return '/login?google=failed';

  let accessToken: string;
  try {
    const { data, error } = await getStaffGoogleAuth().exchangeCodeForSession(code);
    if (error || !data.session) return '/login?google=failed';

    const staff = await getStaffAuth().setSession({
      access_token: data.session.access_token,
      refresh_token: data.session.refresh_token,
    });
    if (staff.error || !staff.data.session) return '/login?google=failed';
    accessToken = staff.data.session.access_token;
  } catch {
    return '/login?google=failed';
  }

  try {
    return await destinationAfterPrimarySignIn(accessToken);
  } catch {
    return '/login?google=crm_unavailable';
  }
}

export function GoogleSignInCallback() {
  const router = useRouter();
  const completion = useRef<Promise<string>>(undefined);

  useEffect(() => {
    if (!completion.current) {
      const callback = new URL(window.location.href);
      window.history.replaceState(null, '', staffGoogleCallbackPath);
      completion.current = completeGoogleSignIn(callback);
    }

    let current = true;
    void completion.current.then((destination) => {
      if (current) router.replace(destination);
    });
    return () => {
      current = false;
    };
  }, [router]);

  return (
    <AuthFrame>
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle asChild>
            <h1>Completing Google sign-in</h1>
          </CardTitle>
          <CardDescription role="status">Checking your staff access…</CardDescription>
        </CardHeader>
      </Card>
    </AuthFrame>
  );
}

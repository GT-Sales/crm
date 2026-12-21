import type { Metadata } from 'next';

import { GoogleSignInCallback } from './google-sign-in-callback';

export const metadata: Metadata = { referrer: 'no-referrer' };

export default function GoogleCallbackPage() {
  return <GoogleSignInCallback />;
}

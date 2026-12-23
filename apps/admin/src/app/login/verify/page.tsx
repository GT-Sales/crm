'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle } from '@gt-sales/ui';

import { AuthFrame } from '../../../components/auth-frame';
import { SecondStep } from '../../../components/second-step';
import { useStaffSession } from '../../../components/staff-session-provider';
import { getStaffWorkspaces } from '../../../lib/api';
import { firstWorkspacePath } from '../../../lib/auth-navigation';

/**
 * The authenticator-code step after signing in. Someone already signed in may
 * open it too, to set up their app before the CRM starts asking for codes.
 */
export default function VerifyPage() {
  const router = useRouter();
  const staff = useStaffSession();
  const signedOut = staff.status === 'signed_out' || staff.status === 'configuration_missing';
  useEffect(() => {
    if (signedOut) router.replace('/login');
  }, [router, signedOut]);

  async function finish(accessToken: string) {
    const { workspaces } = await getStaffWorkspaces(accessToken);
    if (workspaces.length === 0) await staff.signOut();
    router.replace(firstWorkspacePath(workspaces));
  }

  return (
    <AuthFrame>
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle asChild>
            <h1>Confirm it’s you</h1>
          </CardTitle>
          <CardDescription>
            The CRM asks for a code from your phone as well as your password.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {signedOut ? null : <SecondStep onVerified={finish} />}
          <Button type="button" variant="ghost" onClick={() => void staff.signOut()}>
            Use another account
          </Button>
        </CardContent>
      </Card>
    </AuthFrame>
  );
}

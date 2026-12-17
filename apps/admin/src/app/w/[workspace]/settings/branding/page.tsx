import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@gt-sales/ui';

import { BrandingSettingsScreen } from '../../../../../components/branding/branding-settings';

export default async function BrandingSettingsPage({
  params,
}: {
  params: Promise<{ workspace: string }>;
}) {
  const { workspace } = await params;
  return (
    <Card>
      <CardHeader>
        <CardTitle asChild>
          <h1>Branding</h1>
        </CardTitle>
        <CardDescription>
          This site’s colour and logo in the CRM, so staff can tell at a glance which site they are
          working in. Customer emails keep their own look, set under Email.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <BrandingSettingsScreen workspaceSlug={workspace} />
      </CardContent>
    </Card>
  );
}

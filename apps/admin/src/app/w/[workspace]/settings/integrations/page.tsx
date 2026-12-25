import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@gt-sales/ui';

import { ConnectedApps } from '../../../../../components/connected-apps';
import { ServiceCredentialsManager } from '../../../../../components/service-credentials-manager';

export default async function IntegrationsSettingsPage({
  params,
}: {
  params: Promise<{ workspace: string }>;
}) {
  const { workspace } = await params;
  return (
    <Card>
      <CardHeader>
        <CardTitle asChild>
          <h1>Integrations</h1>
        </CardTitle>
        <CardDescription>Connect other apps and this website to your CRM.</CardDescription>
      </CardHeader>
      <CardContent className="crm-settings-sections flex flex-col gap-10">
        <ConnectedApps workspaceSlug={workspace} />
        <ServiceCredentialsManager workspaceSlug={workspace} />
      </CardContent>
    </Card>
  );
}

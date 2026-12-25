import { ConnectedApps } from '../../../../../components/connected-apps';
import { PageHeader } from '../../../../../components/page-header';
import { ServiceCredentialsManager } from '../../../../../components/service-credentials-manager';

export default async function IntegrationsSettingsPage({
  params,
}: {
  params: Promise<{ workspace: string }>;
}) {
  const { workspace } = await params;
  return (
    <div className="crm-settings-page">
      <PageHeader
        title="Integrations"
        description="Connect other apps and this website to your CRM."
      />
      <div className="crm-settings-stack">
        <ConnectedApps workspaceSlug={workspace} />
        <ServiceCredentialsManager workspaceSlug={workspace} />
      </div>
    </div>
  );
}

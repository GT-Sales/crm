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
        description="Issue and manage credentials for the websites that send leads to this site."
      />
      <div className="crm-settings-stack">
        <ServiceCredentialsManager workspaceSlug={workspace} />
      </div>
    </div>
  );
}

import Link from 'next/link';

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
        description="The keys this website uses to send leads to your CRM."
      />
      <div className="crm-settings-stack">
        <ServiceCredentialsManager workspaceSlug={workspace} />
        <p className="text-sm text-muted-foreground">
          To connect n8n, Zapier or another app, open{' '}
          <Link
            className="underline"
            href={`/central/developers/apps?site=${encodeURIComponent(workspace)}`}
          >
            Connected apps
          </Link>{' '}
          in Central admin.
        </p>
      </div>
    </div>
  );
}

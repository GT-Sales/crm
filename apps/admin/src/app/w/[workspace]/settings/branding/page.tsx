import { PageHeader } from '../../../../../components/page-header';
import { BrandingSettingsScreen } from '../../../../../components/branding/branding-settings';

export default async function BrandingSettingsPage({
  params,
}: {
  params: Promise<{ workspace: string }>;
}) {
  const { workspace } = await params;
  return (
    <div className="crm-settings-page">
      <PageHeader
        title="Branding"
        description="Set this site’s logo and accent colour in the CRM."
      />
      <BrandingSettingsScreen workspaceSlug={workspace} />
    </div>
  );
}

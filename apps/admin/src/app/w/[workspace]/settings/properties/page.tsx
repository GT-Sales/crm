import { PageHeader } from '../../../../../components/page-header';
import { PropertiesSettings } from '../../../../../components/properties/properties-settings';

export default async function PropertiesSettingsPage({
  params,
}: {
  params: Promise<{ workspace: string }>;
}) {
  const { workspace } = await params;
  return (
    <div className="crm-settings-page">
      <PageHeader
        title="Fields and layouts"
        description="Manage lead fields and how they’re grouped on each record type."
      />
      <PropertiesSettings workspaceSlug={workspace} />
    </div>
  );
}

import { PageHeader } from '../../../../components/page-header';
import { DisplayNameForm } from '../../../../components/display-name-form';

export default async function SettingsPage({ params }: { params: Promise<{ workspace: string }> }) {
  const { workspace } = await params;
  return (
    <div className="crm-settings-page">
      <PageHeader
        title="General settings"
        description="Manage your profile and security settings."
      />
      <div className="crm-settings-stack">
        <DisplayNameForm workspaceSlug={workspace} />
      </div>
    </div>
  );
}

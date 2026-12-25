import { PageHeader } from '../../../../../components/page-header';
import { PendingInvitations } from '../../../../../components/pending-invitations';
import { StaffInviteForm } from '../../../../../components/staff-invite-form';
import { TeamList } from '../../../../../components/team-list';

export default async function TeamSettingsPage({
  params,
}: {
  params: Promise<{ workspace: string }>;
}) {
  const { workspace } = await params;
  return (
    <div className="crm-settings-page">
      <PageHeader
        title="Team settings"
        description="Manage teammates, invitations and access to this site."
      />
      <div className="crm-settings-stack">
        <StaffInviteForm workspaceSlug={workspace} />
        <PendingInvitations workspaceSlug={workspace} />
        <TeamList workspaceSlug={workspace} />
      </div>
    </div>
  );
}

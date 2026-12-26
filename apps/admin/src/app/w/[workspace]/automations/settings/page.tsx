import { CampaignSettingsPage } from '../../../../../components/automations/campaign-settings-page';

export default async function AutomationSettingsPage({
  params,
}: {
  params: Promise<{ workspace: string }>;
}) {
  const { workspace } = await params;
  return <CampaignSettingsPage workspaceSlug={workspace} />;
}

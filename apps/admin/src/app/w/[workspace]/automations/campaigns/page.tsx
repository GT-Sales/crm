import { CampaignsPage } from '../../../../../components/automations/campaigns-page';

export default async function AutomationCampaignsPage({
  params,
}: {
  params: Promise<{ workspace: string }>;
}) {
  const { workspace } = await params;
  return <CampaignsPage workspaceSlug={workspace} />;
}

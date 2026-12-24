import { SiteAutomations } from '../../../../components/automations/automations-list';

export default async function AutomationsPage({
  params,
}: {
  params: Promise<{ workspace: string }>;
}) {
  const { workspace } = await params;
  return <SiteAutomations workspaceSlug={workspace} />;
}

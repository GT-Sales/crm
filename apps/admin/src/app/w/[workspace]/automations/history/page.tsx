import { HistoryPage } from '../../../../../components/automations/history-page';

export default async function AutomationHistoryPage({
  params,
}: {
  params: Promise<{ workspace: string }>;
}) {
  const { workspace } = await params;
  return <HistoryPage workspaceSlug={workspace} />;
}

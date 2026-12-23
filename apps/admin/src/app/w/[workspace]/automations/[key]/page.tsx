import { FlowPage } from '../../../../../components/automations/flow-page';

export default async function AutomationFlowPage({
  params,
}: {
  params: Promise<{ workspace: string; key: string }>;
}) {
  const { workspace, key } = await params;
  return <FlowPage workspaceSlug={workspace} flowKey={key} />;
}

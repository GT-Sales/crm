import { TemplatesPage } from '../../../../../components/automations/templates-page';

export default async function AutomationTemplatesPage({
  params,
}: {
  params: Promise<{ workspace: string }>;
}) {
  const { workspace } = await params;
  return <TemplatesPage workspaceSlug={workspace} />;
}

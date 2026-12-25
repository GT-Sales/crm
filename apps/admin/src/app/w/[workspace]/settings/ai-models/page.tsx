import { PageHeader } from '../../../../../components/page-header';
import { AiModelsScreen } from '../../../../../components/ai-models/ai-models-screen';

export default async function AiModelsSettingsPage({
  params,
}: {
  params: Promise<{ workspace: string }>;
}) {
  const { workspace } = await params;
  return (
    <div className="crm-settings-page">
      <PageHeader
        title="AI models"
        description="Set the models staff can use in Ask AI and choose the default for this site."
      />
      <AiModelsScreen workspaceSlug={workspace} />
    </div>
  );
}

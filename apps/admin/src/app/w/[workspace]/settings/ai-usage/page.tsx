import { PageHeader } from '../../../../../components/page-header';
import { AiUsageScreen } from '../../../../../components/ai-usage/ai-usage-screen';

export default async function AiUsageSettingsPage({
  params,
}: {
  params: Promise<{ workspace: string }>;
}) {
  const { workspace } = await params;
  return (
    <div className="crm-settings-page">
      <PageHeader
        title="AI usage"
        description="Track Ask AI activity and cost across this site. Conversations stay private."
      />
      <AiUsageScreen workspaceSlug={workspace} />
    </div>
  );
}

import { PageHeader } from '../../../../../components/page-header';
import { TagsSettings } from '../../../../../components/tags/tags-settings';

export default async function TagsSettingsPage({
  params,
}: {
  params: Promise<{ workspace: string }>;
}) {
  const { workspace } = await params;
  return (
    <div className="crm-settings-page">
      <PageHeader
        title="Tags"
        description="The tags your team puts on leads. Only the owner and managers create or delete them."
      />
      <TagsSettings workspaceSlug={workspace} />
    </div>
  );
}

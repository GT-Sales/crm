import { PageHeader } from '../../../../../components/page-header';
import { JobsStatus } from '../../../../../components/jobs-status';

export default async function JobsSettingsPage({
  params,
}: {
  params: Promise<{ workspace: string }>;
}) {
  const { workspace } = await params;
  return (
    <div className="crm-settings-page">
      <PageHeader
        title="Background jobs"
        description="Monitor pending deliveries and resolve delivery failures for this site."
      />
      <JobsStatus workspaceSlug={workspace} />
    </div>
  );
}

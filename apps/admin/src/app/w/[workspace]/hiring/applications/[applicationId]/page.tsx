import { HiringPage } from '../../../../../../components/hiring/hiring-page';

export default async function ApplicationRoute({
  params,
}: {
  params: Promise<{ workspace: string; applicationId: string }>;
}) {
  const { workspace, applicationId } = await params;
  return <HiringPage workspaceSlug={workspace} applicationId={applicationId} />;
}

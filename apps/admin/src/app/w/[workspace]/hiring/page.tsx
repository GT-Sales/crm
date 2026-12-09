import { HiringPage } from '../../../../components/hiring/hiring-page';

export default async function HiringRoute({ params }: { params: Promise<{ workspace: string }> }) {
  const { workspace } = await params;
  return <HiringPage workspaceSlug={workspace} />;
}

import { ReportingScreen } from '../../../../components/reporting/reporting-screen';

export default async function ReportingPage({
  params,
}: {
  params: Promise<{ workspace: string }>;
}) {
  const { workspace } = await params;
  return <ReportingScreen workspaceSlug={workspace} />;
}

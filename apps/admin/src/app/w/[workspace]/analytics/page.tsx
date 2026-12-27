import { WebAnalytics } from '../../../../components/web-analytics/web-analytics';

export default async function AnalyticsPage({
  params,
}: {
  params: Promise<{ workspace: string }>;
}) {
  const { workspace } = await params;
  return (
    <>
      <h1 className="sr-only">Analytics</h1>
      <WebAnalytics workspaceSlug={workspace} />
    </>
  );
}

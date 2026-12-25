import { DeveloperApps } from '../../../../components/developers';

export default async function DeveloperAppsPage({
  searchParams,
}: {
  searchParams: Promise<{ site?: string | string[] }>;
}) {
  const { site } = await searchParams;
  return <DeveloperApps site={typeof site === 'string' ? site : undefined} />;
}

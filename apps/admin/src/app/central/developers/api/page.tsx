import { DeveloperApi } from '../../../../components/developers';

export default async function DeveloperApiPage({
  searchParams,
}: {
  searchParams: Promise<{ site?: string | string[] }>;
}) {
  const { site } = await searchParams;
  return <DeveloperApi site={typeof site === 'string' ? site : undefined} />;
}

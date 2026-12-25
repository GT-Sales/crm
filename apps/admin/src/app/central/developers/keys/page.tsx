import { DeveloperKeys } from '../../../../components/developers';

export default async function DeveloperKeysPage({
  searchParams,
}: {
  searchParams: Promise<{ site?: string | string[] }>;
}) {
  const { site } = await searchParams;
  return <DeveloperKeys site={typeof site === 'string' ? site : undefined} />;
}

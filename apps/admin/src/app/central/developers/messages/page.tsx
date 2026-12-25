import { DeveloperMessages } from '../../../../components/developers';

export default async function DeveloperMessagesPage({
  searchParams,
}: {
  searchParams: Promise<{ site?: string | string[] }>;
}) {
  const { site } = await searchParams;
  return <DeveloperMessages site={typeof site === 'string' ? site : undefined} />;
}

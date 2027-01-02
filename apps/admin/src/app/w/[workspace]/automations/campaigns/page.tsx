import { redirect } from 'next/navigation';

/** Campaigns are part of Automations now; old links land on the list. */
export default async function AutomationCampaignsPage({
  params,
}: {
  params: Promise<{ workspace: string }>;
}) {
  const { workspace } = await params;
  redirect(`/w/${encodeURIComponent(workspace)}/automations`);
}

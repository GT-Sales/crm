import type { ReactNode } from 'react';
import './settings.css';
import { SettingsNavigation } from '../../../../components/settings-navigation';

export default async function SettingsLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ workspace: string }>;
}) {
  const { workspace } = await params;
  return (
    <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:gap-8">
      <SettingsNavigation workspaceSlug={workspace} />
      <div className="crm-settings-content @container/settings min-w-0 flex-1">{children}</div>
    </div>
  );
}

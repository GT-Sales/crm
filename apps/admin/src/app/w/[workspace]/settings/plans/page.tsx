import { Button } from '@gt-sales/ui';
import Link from 'next/link';
import { PageHeader } from '../../../../../components/page-header';

import { PlansSettings } from '../../../../../components/plans/plans-settings';

export default async function PlansSettingsPage({
  params,
}: {
  params: Promise<{ workspace: string }>;
}) {
  const { workspace } = await params;
  return (
    <div className="crm-settings-page">
      <PageHeader
        title="Plans"
        description="Manage pricing, billing, payments and document requirements for this site’s plans."
        actions={
          <nav aria-label="Plan settings">
            <Button variant="outline" size="sm" asChild>
              <Link href={`/w/${workspace}/settings/plans/properties`}>Plan properties</Link>
            </Button>
          </nav>
        }
      />
      <PlansSettings workspaceSlug={workspace} />
    </div>
  );
}

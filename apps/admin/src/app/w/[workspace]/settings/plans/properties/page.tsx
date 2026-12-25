import { Button } from '@gt-sales/ui';
import Link from 'next/link';
import { PageHeader } from '../../../../../../components/page-header';

import { PropertiesSettings } from '../../../../../../components/properties/properties-settings';

export default async function PlanPropertiesSettingsPage({
  params,
}: {
  params: Promise<{ workspace: string }>;
}) {
  const { workspace } = await params;
  return (
    <div className="crm-settings-page">
      <PageHeader
        title="Plan properties"
        description="Manage the extra details on plans and choose which ones the website shows."
        actions={
          <nav aria-label="Plan settings">
            <Button variant="outline" size="sm" asChild>
              <Link href={`/w/${workspace}/settings/plans`}>Back to plans</Link>
            </Button>
          </nav>
        }
      />
      <PropertiesSettings workspaceSlug={workspace} object="plan" />
    </div>
  );
}

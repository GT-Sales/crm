import { emailTemplateKeySchema } from '@gt-sales/contracts';
import { PageHeader } from '../../../../../components/page-header';

import { EmailSettingsScreen } from '../../../../../components/email/email-settings';

export default async function EmailSettingsPage({
  params,
  searchParams,
}: {
  params: Promise<{ workspace: string }>;
  searchParams: Promise<{ template?: string | string[] }>;
}) {
  const { workspace } = await params;
  // `?template=<key>` (the Automations page links with it) opens that email's editor.
  const template = emailTemplateKeySchema.safeParse((await searchParams).template);
  return (
    <div className="crm-settings-page">
      <PageHeader
        title="Email"
        description="Manage customer email senders, appearance and message templates."
      />
      <EmailSettingsScreen
        key={template.success ? template.data : ''}
        workspaceSlug={workspace}
        {...(template.success ? { initialTemplate: template.data } : {})}
      />
    </div>
  );
}

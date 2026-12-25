'use client';

import { ConnectedApps } from '../connected-apps';
import { ServiceCredentialsManager } from '../service-credentials-manager';
import { ApiGuide } from './api-guide';
import { DeveloperPage } from './developer-page';
import { MessageLog } from './message-log';

interface PageProps {
  /** The slug a link asked for (`?site=`). */
  site?: string | undefined;
}

export function DeveloperApps({ site }: PageProps) {
  return (
    <DeveloperPage
      title="Connected apps"
      description="Link a site’s leads with n8n, Zapier or any other app."
      site={site}
    >
      {({ slug }) => <ConnectedApps workspaceSlug={slug} />}
    </DeveloperPage>
  );
}

export function DeveloperMessages({ site }: PageProps) {
  return (
    <DeveloperPage
      title="Message log"
      description="What the CRM told your apps, and whether it arrived."
      site={site}
    >
      {(chosen) => <MessageLog site={chosen} />}
    </DeveloperPage>
  );
}

export function DeveloperApi({ site }: PageProps) {
  return (
    <DeveloperPage
      title="API guide"
      description="Everything a developer needs to connect an app to the CRM."
      site={site}
    >
      {(chosen) => <ApiGuide site={chosen} />}
    </DeveloperPage>
  );
}

export function DeveloperKeys({ site }: PageProps) {
  return (
    <DeveloperPage
      title="Website keys"
      description="The keys each website uses to send its leads to the CRM."
      site={site}
    >
      {({ slug }) => <ServiceCredentialsManager workspaceSlug={slug} />}
    </DeveloperPage>
  );
}

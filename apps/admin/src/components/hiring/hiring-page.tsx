'use client';

import { useState, type JSX } from 'react';
import { ApplicationRecord } from './application-record';
import { BriefcaseBusinessIcon } from 'lucide-react';
import { EmptyState, Tabs, TabsContent } from '@gt-sales/ui';

import { holdsHiringRole } from '../nav-items';
import { PageHeader } from '../page-header';
import { useStaffSession } from '../staff-session-provider';
import { ApplicationsView } from './applications-view';
import { HiringToolbar, type ApplicationFilters, type ApplicationView } from './hiring-toolbar';
import { JobsView } from './jobs-view';

/**
 * Hiring: the careers page's applications and the job posts it shows. Owners
 * and the Hiring role only; the backend checks `hiring.manage` again on every call, so this gate
 * only spares other roles a page that would refuse them.
 */
export function HiringPage({
  workspaceSlug,
  applicationId,
}: {
  workspaceSlug: string;
  applicationId?: string;
}): JSX.Element {
  const [tab, setTab] = useState('applications');
  const [filters, setFilters] = useState<ApplicationFilters>({});
  const [view, setView] = useState<ApplicationView>('table');
  const staff = useStaffSession();
  const workspace = staff.workspaces.find((item) => item.slug === workspaceSlug);
  const canHire = holdsHiringRole(workspace?.roles);

  if (applicationId && workspace && canHire) {
    return (
      <ApplicationRecord
        key={applicationId}
        workspaceId={workspace.id}
        workspaceSlug={workspaceSlug}
        applicationId={applicationId}
      />
    );
  }
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        title="Hiring"
        description="Job posts on the careers page and the applications they bring in."
      />
      {!workspace || !canHire ? (
        <EmptyState
          icon={<BriefcaseBusinessIcon />}
          title="Only owners and the Hiring role can see hiring"
          description="Applications hold applicants' CVs and contact details, so only site owners and members with the Hiring role can open them."
        />
      ) : (
        <Tabs value={tab} onValueChange={setTab}>
          <HiringToolbar
            workspaceId={workspace.id}
            showApplicationControls={tab === 'applications'}
            filters={filters}
            onFiltersChange={setFilters}
            view={view}
            onViewChange={setView}
          />
          <TabsContent value="applications" className="pt-4">
            <ApplicationsView
              workspaceId={workspace.id}
              workspaceSlug={workspaceSlug}
              filters={filters}
              view={view}
            />
          </TabsContent>
          <TabsContent value="jobs" className="pt-4">
            <JobsView
              workspaceId={workspace.id}
              onApplications={(id) => {
                setFilters({ job: id });
                setView('table');
                setTab('applications');
              }}
            />
          </TabsContent>
        </Tabs>
      )}
    </div>
  );
}

'use client';

import { useState, type JSX } from 'react';
import { ApplicationRecord } from './application-record';
import { BriefcaseBusinessIcon } from 'lucide-react';
import { Tabs, TabsContent } from '@gt-sales/ui';

import { EmptyState } from '../affect/empty-state-clean';
import { holdsHiringRole } from '../nav-items';
import { useStaffSession } from '../staff-session-provider';
import { ApplicationsView } from './applications-view';
import { HiringToolbar, type ApplicationFilters, type ApplicationView } from './hiring-toolbar';
import { JobsView } from './jobs-view';

/**
 * Hiring: the careers page's applications and the job posts it shows. Owners
 * managers and agents; the backend checks `hiring.manage` again on every call, so this gate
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
      {!workspace || !canHire ? (
        <EmptyState
          icon={<BriefcaseBusinessIcon />}
          title="Your role can't see hiring"
          text="Applications hold applicants' CVs and contact details, so only owners, managers and agents can open them."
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
              onClearFilters={() => setFilters({})}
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

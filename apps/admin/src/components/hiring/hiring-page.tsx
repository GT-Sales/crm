'use client';

import { useState, type JSX } from 'react';
import { ApplicationRecord } from './application-record';
import { BriefcaseBusinessIcon } from 'lucide-react';
import { EmptyState, Tabs, TabsContent, TabsList, TabsTrigger } from '@gt-sales/ui';

import { PageHeader } from '../page-header';
import { useStaffSession } from '../staff-session-provider';
import { ApplicationsView } from './applications-view';
import { JobsView } from './jobs-view';

/**
 * Hiring: the careers page's applications and the job posts it shows. Owner
 * only; the backend checks `hiring.manage` again on every call, so this gate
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
  const [job, setJob] = useState('');
  const staff = useStaffSession();
  const workspace = staff.workspaces.find((item) => item.slug === workspaceSlug);
  const isOwner = workspace?.roles.includes('owner') ?? false;

  if (applicationId && workspace && isOwner) {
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
      {!workspace || !isOwner ? (
        <EmptyState
          icon={<BriefcaseBusinessIcon />}
          title="Only owners can see hiring"
          description="Applications hold applicants' CVs and contact details, so only site owners can open them."
        />
      ) : (
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList>
            <TabsTrigger value="applications">Applications</TabsTrigger>
            <TabsTrigger value="jobs">Job posts</TabsTrigger>
          </TabsList>
          <TabsContent value="applications" className="pt-4">
            <ApplicationsView
              workspaceId={workspace.id}
              workspaceSlug={workspaceSlug}
              job={job}
              setJob={setJob}
            />
          </TabsContent>
          <TabsContent value="jobs" className="pt-4">
            <JobsView
              workspaceId={workspace.id}
              onApplications={(id) => {
                setJob(id);
                setTab('applications');
              }}
            />
          </TabsContent>
        </Tabs>
      )}
    </div>
  );
}

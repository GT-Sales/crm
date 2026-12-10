'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeftIcon } from 'lucide-react';
import { ApplicationDetail } from './application-detail';

export function ApplicationRecord({
  workspaceId,
  workspaceSlug,
  applicationId,
}: {
  workspaceId: string;
  workspaceSlug: string;
  applicationId: string;
}) {
  const router = useRouter();
  const hiring = `/w/${workspaceSlug}/hiring`;
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <Link
        href={hiring}
        className="inline-flex items-center gap-2 self-start text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeftIcon className="size-4" />
        Back to applications
      </Link>
      <ApplicationDetail
        fullPage
        workspaceId={workspaceId}
        applicationId={applicationId}
        onOpen={(id) => router.push(`${hiring}/applications/${id}`)}
        onErased={() => router.replace(hiring)}
      />
    </div>
  );
}

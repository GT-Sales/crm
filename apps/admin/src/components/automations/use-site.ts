'use client';

import { useMemo } from 'react';
import type { FlowDraft } from '@gt-sales/contracts';
import { useRouter } from 'next/navigation';

import { createAutomation, getAutomationCatalog, saveAutomationDraft } from '../../lib/api';
import { toast } from '../../lib/toast';
import { useResource } from '../../lib/use-resource';
import { useStaffSession } from '../staff-session-provider';
import { SIGNED_OUT, changeError } from './change-error';

/** The signed-in person on one website, as every page of the module needs them. */
export function useAutomationSite(workspaceSlug: string) {
  const staff = useStaffSession();
  const workspace = staff.workspaces.find((item) => item.slug === workspaceSlug);
  return { accessToken: staff.accessToken, workspaceId: workspace?.id, workspace };
}

/** The website's choices: lead types, statuses, details, emails, people. */
export function useCatalog(workspaceSlug: string) {
  const { accessToken, workspaceId } = useAutomationSite(workspaceSlug);
  const load = useMemo(
    () =>
      accessToken && workspaceId ? () => getAutomationCatalog(accessToken, workspaceId) : undefined,
    [accessToken, workspaceId],
  );
  return useResource(load);
}

/** Makes an automation (off), fills it in and opens it; answers why when it could not. */
export function useCreateAutomation(
  workspaceSlug: string,
): (name: string, draft: FlowDraft | null) => Promise<string | undefined> {
  const router = useRouter();
  const { accessToken, workspaceId } = useAutomationSite(workspaceSlug);
  return async (name, draft) => {
    if (!accessToken || !workspaceId) return SIGNED_OUT;
    try {
      const created = await createAutomation(accessToken, workspaceId, { name });
      const { key } = created.automation;
      if (draft) {
        try {
          await saveAutomationDraft(accessToken, workspaceId, key, {
            expectedRevision: created.revision,
            definition: draft,
          });
        } catch {
          // It exists, so open it rather than making a second one on the next try.
          toast('It was created, but empty. Fill it in here.', { tone: 'warning' });
        }
      }
      router.push(`/w/${workspaceSlug}/automations/${key}`);
      return undefined;
    } catch (caught) {
      return changeError(caught, 'create the automation');
    }
  };
}

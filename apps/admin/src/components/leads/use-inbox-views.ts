'use client';

import { useEffect, useMemo, useRef, type RefObject } from 'react';
import { SAVED_VIEW_LIMIT, type SavedView } from '@gt-sales/contracts';

import { createSavedView, deleteSavedView, listSavedViews, updateSavedView } from '../../lib/api';
import { describeError } from '../../lib/error-text';
import { errorReason, useResource } from '../../lib/use-resource';
import type { InboxQuery } from './inbox-query';
import { inboxQueryToViewState } from './view-state';

/** What a failed saved-view call says to the person who made it. */
function savedViewFailure(error: unknown): string {
  const reason = errorReason(error);
  if (reason === 'saved_view_name_taken') {
    return 'You already have a view with that name. Choose a different name.';
  }
  if (reason === 'saved_view_limit') {
    return `You already have ${SAVED_VIEW_LIMIT} views. Delete one you no longer use first.`;
  }
  if (reason === 'version_conflict') {
    return 'This view was changed in another tab or window. Reload the page and try again.';
  }
  if (reason === 'saved_view_not_found') {
    return 'This view no longer exists. Reload the page to see your views.';
  }
  return describeError(error, 'save the view');
}

export function useInboxViews(
  accessToken: string | undefined,
  workspaceId: string | undefined,
  latestQuery: RefObject<InboxQuery>,
  update: (patch: Partial<InboxQuery>) => void,
) {
  // The viewer's own saved views, once loaded (`undefined` until then).
  const loadViews = useMemo(
    () => (accessToken && workspaceId ? () => listSavedViews(accessToken, workspaceId) : undefined),
    [accessToken, workspaceId],
  );
  const savedViews = useResource(loadViews);
  const views = useMemo(() => savedViews.data?.views ?? [], [savedViews.data]);
  const viewsRef = useRef<readonly SavedView[] | undefined>(undefined);
  useEffect(() => {
    viewsRef.current = savedViews.data?.views;
  }, [savedViews.data]);
  /** Keeps the list, and the copy `update` reads, in step with a change that just landed. */
  function commitViews(next: readonly SavedView[]) {
    viewsRef.current = next;
    if (savedViews.data) savedViews.mutate((current) => ({ ...current, views: [...next] }));
    else void savedViews.reload();
  }

  async function saveView(): Promise<string | undefined> {
    const view = viewsRef.current?.find((entry) => entry.id === latestQuery.current.view);
    if (!view || !accessToken || !workspaceId) return undefined;
    try {
      const result = await updateSavedView(accessToken, workspaceId, view.id, {
        expectedVersion: view.version,
        state: inboxQueryToViewState(latestQuery.current),
      });
      commitViews(
        (viewsRef.current ?? []).map((entry) => (entry.id === view.id ? result.view : entry)),
      );
      return undefined;
    } catch (error) {
      return savedViewFailure(error);
    }
  }
  async function saveViewAs(name: string): Promise<string | undefined> {
    if (!accessToken || !workspaceId) return undefined;
    try {
      const result = await createSavedView(accessToken, workspaceId, {
        object: 'lead',
        name,
        state: inboxQueryToViewState(latestQuery.current),
      });
      commitViews([...(viewsRef.current ?? []), result.view]);
      update({ view: result.view.id });
      return undefined;
    } catch (error) {
      return savedViewFailure(error);
    }
  }
  async function renameView(view: SavedView, name: string): Promise<string | undefined> {
    if (!accessToken || !workspaceId) return undefined;
    try {
      const result = await updateSavedView(accessToken, workspaceId, view.id, {
        expectedVersion: view.version,
        name,
      });
      commitViews(
        (viewsRef.current ?? []).map((entry) => (entry.id === view.id ? result.view : entry)),
      );
      return undefined;
    } catch (error) {
      return savedViewFailure(error);
    }
  }
  async function removeView(view: SavedView): Promise<string | undefined> {
    if (!accessToken || !workspaceId) return undefined;
    try {
      await deleteSavedView(accessToken, workspaceId, view.id);
      commitViews((viewsRef.current ?? []).filter((entry) => entry.id !== view.id));
      // The filters stay as they are; only the link to the deleted view goes.
      if (latestQuery.current.view === view.id) update({ view: undefined });
      return undefined;
    } catch (error) {
      return savedViewFailure(error);
    }
  }

  return { savedViews, views, viewsRef, saveView, saveViewAs, renameView, removeView };
}

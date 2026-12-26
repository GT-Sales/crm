'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { SiteBranding, StaffProfile, StaffWorkspace } from '@gt-sales/contracts';

import { BackendError, getStaffWorkspaces } from '../lib/api';
import { clearKeptAnswers } from '../lib/kept-answers';
import { clearReferenceReads } from '../lib/reference-reads';
import { e2eStaffBearer } from '../lib/e2e-session';
import { getStaffAuth, isStaffAuthConfigured } from '../lib/supabase-auth';

type SessionStatus = 'loading' | 'signed_out' | 'signed_in' | 'configuration_missing' | 'error';

interface StaffSessionState {
  status: SessionStatus;
  accessToken?: string;
  email?: string;
  workspaces: readonly StaffWorkspace[];
  /** The name and photo they have given; absent when the CRM did not say. */
  profile?: StaffProfile;
  reason?: string;
  /** The error that put the session in `error`, for `describeError` and `isRetryable`. */
  failure?: unknown;
  refreshWorkspaces(): Promise<void>;
  /** After Settings → Branding saves: the one site's branding, changed in place (no reload). */
  setWorkspaceBranding(workspaceId: string, branding: SiteBranding): void;
  /** After the person saved their name or photo, changed in place (no reload). */
  setProfile(profile: StaffProfile): void;
  /** After `error`: ask for the sites again with the same sign-in. */
  retry(): Promise<void>;
  signOut(): Promise<void>;
}

function emailFromToken(token: string | undefined): string | undefined {
  if (!token) return undefined;
  const parts = token.split('.');
  const payload = parts[1];
  if (!payload || typeof atob !== 'function') return undefined;
  try {
    const normalized = payload.replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');
    const decoded: unknown = JSON.parse(atob(padded));
    if (
      typeof decoded === 'object' &&
      decoded !== null &&
      'email' in decoded &&
      typeof decoded.email === 'string' &&
      decoded.email.length > 0
    ) {
      return decoded.email;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

const StaffSessionContext = createContext<StaffSessionState | undefined>(undefined);

export function StaffSessionProvider({ children }: { children: ReactNode }) {
  const [status, setStatusState] = useState<SessionStatus>('loading');
  const [accessToken, setAccessToken] = useState<string>();
  useEffect(() => clearReferenceReads, [accessToken]);
  const [email, setEmail] = useState<string>();
  const [workspaces, setWorkspaces] = useState<readonly StaffWorkspace[]>([]);
  const [profile, setProfile] = useState<StaffProfile>();
  const [reason, setReason] = useState<string>();
  const [failure, setFailure] = useState<unknown>();
  const generation = useRef(0);
  // getSession and the initial auth event can announce the same session
  // while its workspace request is still waiting for the server.
  const pending = useRef<{
    token: string;
    userId: string | undefined;
    generation: number;
  }>(undefined);
  // The sign-in of a site check that failed, so `retry` can ask again with it.
  const failedLoad = useRef<{ token: string; userId?: string; userEmail?: string }>(undefined);
  // The signed-in user, so a token refresh for the same person only swaps the
  // token instead of reloading (and resetting) every screen.
  const signedInUser = useRef<string | undefined>(undefined);
  // Mirrored synchronously (not in an effect) so an auth event that fires
  // before React flushes effects still sees the status that was just set.
  const statusRef = useRef<SessionStatus>('loading');
  const setStatus = useCallback((next: SessionStatus) => {
    statusRef.current = next;
    setStatusState(next);
  }, []);
  const invalidate = useCallback(() => {
    ++generation.current;
  }, []);

  const load = useCallback(
    async (token: string, userId?: string, userEmail?: string) => {
      const requestGeneration = ++generation.current;
      pending.current = { token, userId, generation: requestGeneration };
      signedInUser.current = undefined;
      clearKeptAnswers();
      setAccessToken(undefined);
      setEmail(undefined);
      setWorkspaces([]);
      setStatus('loading');
      failedLoad.current = undefined;
      try {
        const result = await getStaffWorkspaces(token);
        if (requestGeneration !== generation.current) return;
        setAccessToken(token);
        setEmail(userEmail ?? emailFromToken(token));
        setWorkspaces(result.workspaces);
        setProfile(result.profile);
        setReason(undefined);
        setFailure(undefined);
        signedInUser.current = userId;
        setStatus('signed_in');
      } catch (error) {
        if (requestGeneration !== generation.current) return;
        setAccessToken(undefined);
        setEmail(undefined);
        setWorkspaces([]);
        setReason(error instanceof BackendError ? error.code : 'internal_error');
        setFailure(error);
        failedLoad.current = {
          token,
          ...(userId !== undefined ? { userId } : {}),
          ...(userEmail !== undefined ? { userEmail } : {}),
        };
        setStatus('error');
      } finally {
        if (pending.current?.generation === requestGeneration) pending.current = undefined;
      }
    },
    [setStatus],
  );

  useEffect(() => {
    // CQ-01: only the separate e2e build has this; see lib/e2e-session.ts.
    const e2eBearer = e2eStaffBearer();
    if (e2eBearer) {
      void load(e2eBearer);
      return () => invalidate();
    }
    if (!isStaffAuthConfigured()) {
      setStatus('configuration_missing');
      return;
    }
    const auth = getStaffAuth();
    let current = true;
    const initialGeneration = generation.current;
    void auth.getSession().then(({ data }) => {
      if (!current || initialGeneration !== generation.current) return;
      if (data.session) {
        void load(data.session.access_token, data.session.user?.id, data.session.user?.email);
      } else setStatus('signed_out');
    });
    const listener = auth.onAuthStateChange((_event, nextSession) => {
      if (!current) return;
      const active = pending.current;
      if (
        nextSession &&
        active &&
        active.generation === generation.current &&
        active.token === nextSession.access_token &&
        active.userId === nextSession.user?.id
      ) {
        return;
      }
      const sameUser =
        nextSession?.user?.id !== undefined &&
        statusRef.current === 'signed_in' &&
        nextSession.user.id === signedInUser.current;
      if (nextSession && sameUser) {
        // TOKEN_REFRESHED / tab refocus for the same person: keep the screen.
        setAccessToken(nextSession.access_token);
        if (nextSession.user?.email) setEmail(nextSession.user.email);
        return;
      }
      ++generation.current;
      if (nextSession) {
        void load(nextSession.access_token, nextSession.user?.id, nextSession.user?.email);
      } else {
        signedInUser.current = undefined;
        clearKeptAnswers();
        setAccessToken(undefined);
        setEmail(undefined);
        setWorkspaces([]);
        setReason(undefined);
        setFailure(undefined);
        failedLoad.current = undefined;
        setStatus('signed_out');
      }
    });
    return () => {
      current = false;
      invalidate();
      listener.data.subscription.unsubscribe();
    };
  }, [load, invalidate, setStatus]);

  const refreshWorkspaces = useCallback(async () => {
    if (accessToken) await load(accessToken, signedInUser.current, email);
  }, [accessToken, email, load]);
  const setWorkspaceBranding = useCallback((workspaceId: string, branding: SiteBranding) => {
    setWorkspaces((current) =>
      current.map((site) => (site.id === workspaceId ? { ...site, branding } : site)),
    );
  }, []);
  const retry = useCallback(async () => {
    const failed = failedLoad.current;
    if (failed) await load(failed.token, failed.userId, failed.userEmail);
  }, [load]);
  const signOut = useCallback(async () => {
    ++generation.current;
    signedInUser.current = undefined;
    clearKeptAnswers();
    setAccessToken(undefined);
    setEmail(undefined);
    setWorkspaces([]);
    setReason(undefined);
    setFailure(undefined);
    failedLoad.current = undefined;
    setStatus('signed_out');
    if (isStaffAuthConfigured()) await getStaffAuth().signOut();
  }, [setStatus]);
  const value = useMemo<StaffSessionState>(
    () => ({
      status,
      accessToken,
      ...(email !== undefined ? { email } : {}),
      workspaces,
      ...(profile !== undefined ? { profile } : {}),
      reason,
      failure,
      refreshWorkspaces,
      setWorkspaceBranding,
      setProfile,
      retry,
      signOut,
    }),
    [
      status,
      accessToken,
      email,
      workspaces,
      profile,
      reason,
      failure,
      refreshWorkspaces,
      setWorkspaceBranding,
      retry,
      signOut,
    ],
  );

  return <StaffSessionContext.Provider value={value}>{children}</StaffSessionContext.Provider>;
}

export function useStaffSession(): StaffSessionState {
  const value = useContext(StaffSessionContext);
  if (!value) throw new Error('useStaffSession must be used inside StaffSessionProvider');
  return value;
}

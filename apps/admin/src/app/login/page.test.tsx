import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { GoogleSignInCallback } from './google/callback/google-sign-in-callback';
import LoginPage from './page';

const mocks = vi.hoisted(() => ({
  router: { replace: vi.fn() },
  configured: vi.fn(),
  enabled: vi.fn(),
  signInWithOAuth: vi.fn(),
  exchangeCodeForSession: vi.fn(),
  setSession: vi.fn(),
  getStaffWorkspaces: vi.fn(),
}));

vi.mock('next/navigation', () => ({ useRouter: () => mocks.router }));
vi.mock('../../lib/api', () => ({ getStaffWorkspaces: mocks.getStaffWorkspaces }));
vi.mock('../../lib/supabase-auth', () => ({
  staffGoogleCallbackPath: '/login/google/callback',
  isStaffAuthConfigured: mocks.configured,
  isStaffGoogleSignInEnabled: mocks.enabled,
  getStaffGoogleAuth: () => ({
    signInWithOAuth: mocks.signInWithOAuth,
    exchangeCodeForSession: mocks.exchangeCodeForSession,
  }),
  getStaffAuth: () => ({ setSession: mocks.setSession }),
}));

beforeEach(() => {
  vi.resetAllMocks();
  mocks.configured.mockReturnValue(true);
  mocks.enabled.mockReturnValue(true);
  window.history.replaceState(null, '', '/login');
});

describe('Google sign-in', () => {
  it('keeps password recovery available when Google is disabled', () => {
    mocks.enabled.mockReturnValue(false);
    render(<LoginPage />);
    expect(screen.queryByRole('button', { name: 'Continue with Google' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Sign in' })).toHaveProperty('disabled', false);
    expect(screen.getByRole('link', { name: 'Recover access' }).getAttribute('href')).toBe(
      '/recovery',
    );
  });

  it('starts Google OAuth with a fixed same-origin callback and recovers from a startup failure', async () => {
    window.history.replaceState(null, '', '/login?next=https://other.example');
    mocks.signInWithOAuth.mockRejectedValue(new Error('internal details'));
    render(<LoginPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Continue with Google' }));
    expect(mocks.signInWithOAuth).toHaveBeenCalledWith({
      provider: 'google',
      options: { redirectTo: `${window.location.origin}/login/google/callback` },
    });
    expect((await screen.findByRole('status')).textContent).toContain(
      'Google sign-in could not be completed.',
    );
    expect(screen.getByRole('button', { name: 'Sign in' })).toHaveProperty('disabled', false);
  });

  it('reenables sign-in when the browser restores the page after leaving Google', async () => {
    mocks.signInWithOAuth.mockResolvedValue({ data: { url: 'https://auth.example' }, error: null });
    render(<LoginPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Continue with Google' }));
    expect(screen.getByRole('button', { name: 'Opening Google…' })).toHaveProperty(
      'disabled',
      true,
    );

    fireEvent(window, new PageTransitionEvent('pageshow', { persisted: true }));

    expect(screen.getByRole('button', { name: 'Continue with Google' })).toHaveProperty(
      'disabled',
      false,
    );
    expect(screen.getByRole('button', { name: 'Sign in' })).toHaveProperty('disabled', false);
  });

  it.each([
    ['?error=access_denied&error_description=internal', 'cancelled'],
    ['#error=server_error&error_description=internal', 'failed'],
    ['?next=https://other.example', 'failed'],
  ])('returns %s to login without exchanging a code', async (suffix, outcome) => {
    window.history.replaceState(null, '', `/login/google/callback${suffix}`);
    render(<GoogleSignInCallback />);
    await waitFor(() =>
      expect(mocks.router.replace).toHaveBeenCalledWith(`/login?google=${outcome}`),
    );
    expect(mocks.exchangeCodeForSession).not.toHaveBeenCalled();
    expect(mocks.setSession).not.toHaveBeenCalled();
    expect(`${window.location.search}${window.location.hash}`).toBe('');
  });

  it('checks staff membership with the adopted session after one exchange in Strict Mode', async () => {
    window.history.replaceState(null, '', '/login/google/callback?code=one-time-code');
    mocks.exchangeCodeForSession.mockResolvedValue({
      data: { session: { access_token: 'oauth-access', refresh_token: 'oauth-refresh' } },
      error: null,
    });
    mocks.setSession.mockResolvedValue({
      data: { session: { access_token: 'staff-access' } },
      error: null,
    });
    mocks.getStaffWorkspaces.mockResolvedValue({ workspaces: [] });

    render(
      <StrictMode>
        <GoogleSignInCallback />
      </StrictMode>,
    );

    await waitFor(() =>
      expect(mocks.router.replace).toHaveBeenCalledExactlyOnceWith(
        '/denied?reason=membership_missing',
      ),
    );
    expect(mocks.exchangeCodeForSession).toHaveBeenCalledExactlyOnceWith('one-time-code');
    expect(mocks.setSession).toHaveBeenCalledExactlyOnceWith({
      access_token: 'oauth-access',
      refresh_token: 'oauth-refresh',
    });
    expect(mocks.getStaffWorkspaces).toHaveBeenCalledExactlyOnceWith('staff-access');
    expect(window.location.search).toBe('');
  });

  it('never uses a previous staff session when an exchange fails', async () => {
    window.history.replaceState(null, '', '/login/google/callback?code=used-code');
    mocks.exchangeCodeForSession.mockResolvedValue({ data: { session: null }, error: new Error() });
    render(<GoogleSignInCallback />);
    await waitFor(() => expect(mocks.router.replace).toHaveBeenCalledWith('/login?google=failed'));
    expect(mocks.setSession).not.toHaveBeenCalled();
    expect(mocks.getStaffWorkspaces).not.toHaveBeenCalled();
  });
});

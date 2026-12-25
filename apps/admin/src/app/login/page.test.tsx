import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { GoogleSignInCallback } from './google/callback/google-sign-in-callback';
import LoginPage from './page';

const mocks = vi.hoisted(() => ({
  router: { replace: vi.fn() },
  staff: vi.fn(),
  signInWithPassword: vi.fn(),
  configured: vi.fn(),
  enabled: vi.fn(),
  signInWithOAuth: vi.fn(),
  exchangeCodeForSession: vi.fn(),
  setSession: vi.fn(),
  getStaffWorkspaces: vi.fn(),
}));

vi.mock('../../components/staff-session-provider', () => ({ useStaffSession: mocks.staff }));
vi.mock('next/navigation', () => ({ useRouter: () => mocks.router }));
vi.mock('../../lib/api', () => ({ getStaffWorkspaces: mocks.getStaffWorkspaces }));
vi.mock('../../lib/supabase-auth', () => ({
  staffGoogleCallbackPath: '/login/google/callback',
  isStaffAuthConfigured: mocks.configured,
  isStaffGoogleSignInEnabled: mocks.enabled,
  getPendingSignInAuth: () => ({
    signInWithPassword: mocks.signInWithPassword,
    signInWithOAuth: mocks.signInWithOAuth,
    exchangeCodeForSession: mocks.exchangeCodeForSession,
  }),
  getStaffAuth: () => ({ setSession: mocks.setSession }),
}));

beforeEach(() => {
  vi.resetAllMocks();
  mocks.staff.mockReturnValue({ status: 'signed_out', workspaces: [] });
  mocks.configured.mockReturnValue(true);
  mocks.enabled.mockReturnValue(true);
  window.history.replaceState(null, '', '/login');
});

describe('Returning staff', () => {
  it.each([
    ['viewer', 'dashboard'],
    ['hiring', 'hiring'],
  ])('routes %s to their permitted home', (role, home) => {
    window.history.replaceState(null, '', '/login?next=https://other.example');
    mocks.staff.mockReturnValue({
      status: 'signed_in',
      workspaces: [{ slug: 'gt-sales', roles: [role] }],
    });
    render(<LoginPage />);
    expect(mocks.router.replace).toHaveBeenCalledWith('/w/gt-sales/' + home);
    expect(screen.queryByLabelText('Password')).toBeNull();
  });
  it('waits for verification and allows switching accounts after loss of access', () => {
    mocks.staff.mockReturnValue({ status: 'loading', workspaces: [] });
    const view = render(<LoginPage />);
    expect(screen.queryByLabelText('Password')).toBeNull();
    mocks.staff.mockReturnValue({ status: 'signed_in', workspaces: [] });
    view.rerender(<LoginPage />);
    expect(screen.getByLabelText('Password')).toBeTruthy();
    expect(mocks.router.replace).not.toHaveBeenCalled();
  });
  it('can check the typed password without submitting the sign-in form', () => {
    render(<LoginPage />);
    const field = screen.getByLabelText('Password');
    fireEvent.change(field, { target: { value: 'example only' } });
    expect(field.getAttribute('type')).toBe('password');
    fireEvent.click(screen.getByRole('button', { name: 'Show password' }));
    expect(field.getAttribute('type')).toBe('text');
    fireEvent.click(screen.getByRole('button', { name: 'Hide password' }));
    expect(field.getAttribute('type')).toBe('password');
    expect(field).toHaveProperty('value', 'example only');
    expect(mocks.signInWithPassword).not.toHaveBeenCalled();
  });
  it('does not persist a password login without membership', async () => {
    mocks.signInWithPassword.mockResolvedValue({
      data: { session: { access_token: 'test', refresh_token: 'refresh' } },
    });
    mocks.getStaffWorkspaces.mockResolvedValue({ workspaces: [] });
    render(<LoginPage />);
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'staff@example.test' } });
    fireEvent.change(screen.getByLabelText('Password'), {
      target: { value: 'synthetic-password' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() =>
      expect(mocks.router.replace).toHaveBeenCalledWith('/denied?reason=membership_missing'),
    );
    expect(mocks.setSession).not.toHaveBeenCalled();
  });
});

describe('Google sign-in', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('shows the disabled Google option on preview without starting OAuth', () => {
    vi.stubEnv('NEXT_PUBLIC_DEPLOYMENT_ENV', 'preview');
    mocks.enabled.mockReturnValue(false);
    render(<LoginPage />);
    const google = screen.getByRole('button', {
      name: 'Continue with Google',
      description: 'Google sign-in is disabled in this preview.',
    });
    expect(google).toHaveProperty('disabled', true);
    fireEvent.click(google);
    expect(mocks.signInWithOAuth).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Sign in' })).toHaveProperty('disabled', false);
  });

  it('keeps password recovery available when Google is disabled', () => {
    vi.stubEnv('NEXT_PUBLIC_DEPLOYMENT_ENV', 'production');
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

  it('rejects nonmembers before adopting the session after one exchange in Strict Mode', async () => {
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
    expect(mocks.setSession).not.toHaveBeenCalled();
    expect(mocks.getStaffWorkspaces).toHaveBeenCalledExactlyOnceWith('oauth-access');
    expect(window.location.search).toBe('');
  });

  it('adopts the session once the backend accepts an invitation', async () => {
    window.history.replaceState(null, '', '/login/google/callback?code=one-time-code');
    mocks.exchangeCodeForSession.mockResolvedValue({
      data: { session: { access_token: 'oauth-access', refresh_token: 'oauth-refresh' } },
    });
    mocks.setSession.mockResolvedValue({ data: { session: {} } });
    mocks.getStaffWorkspaces.mockResolvedValue({
      workspaces: [{ slug: 'test', roles: ['viewer'] }],
    });
    render(<GoogleSignInCallback />);
    await waitFor(() => expect(mocks.router.replace).toHaveBeenCalledWith('/w/test/dashboard'));
    expect(mocks.setSession).toHaveBeenCalledExactlyOnceWith({
      access_token: 'oauth-access',
      refresh_token: 'oauth-refresh',
    });
    expect(mocks.getStaffWorkspaces).toHaveBeenCalledExactlyOnceWith('oauth-access');
    expect(window.location.search).toBe('');
  });

  it('keeps the session and asks for the authenticator code when the CRM needs it', async () => {
    window.history.replaceState(null, '', '/login/google/callback?code=one-time-code');
    mocks.exchangeCodeForSession.mockResolvedValue({
      data: { session: { access_token: 'oauth-access', refresh_token: 'oauth-refresh' } },
    });
    mocks.setSession.mockResolvedValue({ data: { session: {} } });
    mocks.getStaffWorkspaces.mockRejectedValue(
      Object.assign(new Error('mfa'), { code: 'mfa_required' }),
    );
    render(<GoogleSignInCallback />);
    await waitFor(() => expect(mocks.router.replace).toHaveBeenCalledWith('/login/verify'));
    expect(mocks.setSession).toHaveBeenCalledOnce();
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

import { CentralSites } from '../../components/central-sites';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import CentralLayout from './layout';
import CentralHome from './page';
import { BackendError } from '../../lib/api';

const mocks = vi.hoisted(() => ({
  check: vi.fn(),
  token: 'a',
  status: 'signed_in',
  route: '/central',
}));
vi.mock('next/navigation', () => ({ usePathname: () => mocks.route }));
vi.mock('../../lib/api', () => ({
  getCentralSession: mocks.check,
  getCentralSites: async () => ({
    workspaces: [{ name: 'North', id: '1', slug: 'north', roles: ['owner'] }],
  }),
  BackendError: class extends Error {
    constructor(
      code: string,
      readonly status: number,
    ) {
      super(code);
    }
  },
}));
vi.mock('../../components/staff-session-provider', () => ({
  useStaffSession: () => ({
    status: mocks.status,
    accessToken: mocks.token,
    workspaces: [{ name: 'Former site', id: '2', slug: 'former', roles: ['owner'] }],
  }),
}));
const allowed = { capabilities: { centralAccess: true } };
const view = () => (
  <CentralLayout>
    <CentralHome />
  </CentralLayout>
);
beforeEach(() => {
  mocks.status = 'signed_in';
  mocks.route = '/central';
  mocks.token = 'a';
  mocks.check.mockReset();
});
afterEach(cleanup);
it('keeps a direct visit private before sign-in', () => {
  mocks.status = 'signed_out';
  render(view());
  expect(screen.getByText('Sign in to continue').getAttribute('href')).toBe('/login');
  expect(mocks.check).not.toHaveBeenCalled();
  expect(screen.queryByText('North')).toBeNull();
});
it('denies a site owner without a central grant', async () => {
  mocks.check.mockRejectedValue(new BackendError('permission_denied', 403, 'id'));
  render(view());
  expect((await screen.findByRole('alert')).textContent).toContain('doesn’t have');
  expect(screen.queryByText('North')).toBeNull();
});
it('allows retry and links to the site details', async () => {
  mocks.check.mockRejectedValueOnce(new Error()).mockResolvedValue(allowed);
  render(view());
  fireEvent.click(await screen.findByText('Try again'));
  expect((await screen.findByText('North')).closest('a')?.getAttribute('href')).toBe(
    '/central/sites/north',
  );
  expect(screen.getByRole('button', { name: 'Switch site' })).toBeTruthy();
});
it('switches only to live memberships even when the session lists an old site', async () => {
  mocks.check.mockResolvedValue(allowed);
  render(view());
  fireEvent.pointerDown(await screen.findByRole('button', { name: 'Switch site' }), {
    button: 0,
    ctrlKey: false,
  });
  const site = await screen.findByRole('menuitem', { name: /North/ });
  expect(site.getAttribute('href')).toBe('/w/north/dashboard');
  expect(screen.queryByText('Former site')).toBeNull();
});
it('hides content immediately on token change and ignores an old grant', async () => {
  let release: () => void = () => {};
  mocks.check
    .mockResolvedValueOnce(allowed)
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve(allowed);
        }),
    )
    .mockRejectedValue(new BackendError('permission_denied', 403, 'id'));
  const ui = render(view());
  await screen.findByText('North');
  mocks.token = 'b';
  ui.rerender(view());
  expect(screen.queryByText('North')).toBeNull();
  mocks.token = 'c';
  ui.rerender(view());
  await screen.findByRole('alert');
  release();
  await waitFor(() => expect(screen.queryByText('North')).toBeNull());
});
it('rechecks access on window focus after revocation', async () => {
  mocks.check
    .mockResolvedValueOnce(allowed)
    .mockRejectedValue(new BackendError('permission_denied', 403, 'id'));
  render(view());
  await screen.findByText('North');
  fireEvent.focus(window);
  await screen.findByRole('alert');
  expect(screen.queryByText('North')).toBeNull();
});

it('filters assigned sites by name and clears an empty search', async () => {
  mocks.check.mockResolvedValue(allowed);
  render(view());
  const search = await screen.findByRole('searchbox');
  fireEvent.change(search, { target: { value: 'other' } });
  expect(screen.getByText('No sites match your search.')).toBeTruthy();
  fireEvent.change(search, { target: { value: 'NOR' } });
  expect(screen.getByText('North')).toBeTruthy();
});

it('links only to the assigned workspace and its management screens', async () => {
  const ui = render(<CentralSites slug="north" />);
  expect((await screen.findByText('Open workspace')).closest('a')?.getAttribute('href')).toBe(
    '/w/north/dashboard',
  );
  expect(screen.getByText('Manage team').closest('a')?.getAttribute('href')).toBe(
    '/w/north/settings/team',
  );
  ui.rerender(<CentralSites slug="foreign" />);
  expect(screen.getByText('This site is unavailable.')).toBeTruthy();
  expect(screen.queryByText('Manage team')).toBeNull();
});

it('keeps navigation mounted while checking the next route and removes it on denial', async () => {
  let deny = () => {};
  mocks.check.mockResolvedValueOnce(allowed).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        deny = () => resolve({ capabilities: { centralAccess: false } });
      }),
  );
  const ui = render(view());
  const nav = await screen.findByRole('navigation');
  mocks.route = '/central/staff';
  ui.rerender(view());
  expect(mocks.check).toHaveBeenCalledTimes(2);
  expect(screen.getByRole('navigation')).toBe(nav);
  expect(screen.queryByText('Checking access…')).toBeNull();
  deny();
  await screen.findByRole('alert');
  expect(screen.queryByRole('navigation')).toBeNull();
});

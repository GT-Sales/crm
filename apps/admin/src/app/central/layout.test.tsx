import type { ReactNode } from 'react';
import { useCentralResource, type CentralAnswers } from '../../components/central-context';
import { useSiteSettings, type SiteAnswer } from '../../components/central-settings';
import { CentralSites, useCentralSites } from '../../components/central-sites';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import CentralLayout from './layout';
import CentralHome from './page';
import CentralSitesPage from './sites/page';
import { BackendError } from '../../lib/api';

const mocks = vi.hoisted(() => ({
  check: vi.fn(),
  overview: vi.fn(),
  token: 'a',
  status: 'signed_in',
  route: '/central',
}));
vi.mock('next/navigation', () => ({ usePathname: () => mocks.route }));
vi.mock('../../lib/api', () => ({
  getCentralSites: mocks.check,
  centralOverview: mocks.overview,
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
const allowed = {
  workspaces: [{ name: 'North', id: '1', slug: 'north', roles: ['owner'] }],
};
const view = () => (
  <CentralLayout>
    <CentralSitesPage />
  </CentralLayout>
);
beforeEach(() => {
  mocks.status = 'signed_in';
  mocks.route = '/central';
  mocks.token = 'a';
  mocks.check.mockReset();
  mocks.overview.mockReset();
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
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
  mocks.check.mockResolvedValue(allowed);
  const site = (slug: string) => (
    <CentralLayout>
      <CentralSites slug={slug} />
    </CentralLayout>
  );
  const ui = render(site('north'));
  expect((await screen.findByText('Open workspace')).closest('a')?.getAttribute('href')).toBe(
    '/w/north/dashboard',
  );
  expect(screen.getByText('Manage team').closest('a')?.getAttribute('href')).toBe(
    '/w/north/settings/team',
  );
  ui.rerender(site('foreign'));
  expect(screen.getByText('This site is unavailable.')).toBeTruthy();
  expect(screen.queryByText('Manage team')).toBeNull();
});

it('keeps navigation mounted while checking the next route and removes it on denial', async () => {
  let deny = () => {};
  mocks.check.mockResolvedValueOnce(allowed).mockImplementationOnce(
    () =>
      new Promise((_resolve, reject) => {
        deny = () => reject(new BackendError('permission_denied', 403, 'id'));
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

it('opens a page again with its last answer and refreshes it behind', async () => {
  mocks.check.mockResolvedValue(allowed);
  const load = vi.fn().mockResolvedValueOnce('first answer').mockResolvedValue('second answer');
  const answers: CentralAnswers<string> = new WeakMap();
  function Page() {
    const { data } = useCentralResource(answers, 'page', load);
    return <p>{data ?? 'Loading page'}</p>;
  }
  const at = (page: ReactNode) => <CentralLayout>{page}</CentralLayout>;
  const ui = render(at(<Page />));
  await screen.findByText('first answer');
  ui.rerender(at(<p>Elsewhere</p>));
  ui.rerender(at(<Page />));
  expect(screen.getByText('first answer')).toBeTruthy();
  expect(await screen.findByText('second answer')).toBeTruthy();
  // Another sign-in starts empty.
  load.mockReturnValue(new Promise(() => {}));
  mocks.token = 'b';
  ui.rerender(at(<Page />));
  expect(await screen.findByText('Loading page')).toBeTruthy();
});

it('does not load a page again when a recheck returns the same sites', async () => {
  mocks.check.mockImplementation(async () => structuredClone(allowed));
  const seen = new Set<unknown>();
  function Page() {
    seen.add(useCentralSites().data?.workspaces);
    return <p>Page</p>;
  }
  render(
    <CentralLayout>
      <Page />
    </CentralLayout>,
  );
  await screen.findByText('Page');
  fireEvent.focus(window);
  await waitFor(() => expect(mocks.check).toHaveBeenCalledTimes(2));
  await act(async () => {});
  expect(seen.size).toBe(1);
});

it('reads each site once for a shared setting, not again on every render', async () => {
  mocks.check.mockImplementation(async () => structuredClone(allowed));
  const answers: CentralAnswers<SiteAnswer<string>[]> = new WeakMap();
  const roles = allowed.workspaces.flatMap((site) => site.roles);
  const read = vi.fn(async (_token: string, id: string) => `plans of ${id}`);
  function Page() {
    const { rows } = useSiteSettings(answers, 'plans', roles, read);
    return <p>{rows?.length ? 'Loaded' : 'Loading'}</p>;
  }
  render(
    <CentralLayout>
      <Page />
    </CentralLayout>,
  );
  await screen.findByText('Loaded');
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
  expect(read).toHaveBeenCalledTimes(allowed.workspaces.length);
});

const figures = {
  workspaceId: '1',
  leads: 12,
  staff: 3,
  pendingInvites: 1,
  expiredInvites: 0,
  jobProblems: 0,
  unpricedPlans: 0,
  ownModels: false,
};
const home = () => (
  <CentralLayout>
    <CentralHome />
  </CentralLayout>
);

it('lists what needs attention with a link to where it is fixed', async () => {
  mocks.check.mockResolvedValue(allowed);
  mocks.overview.mockResolvedValue({
    days: 30,
    sites: [
      { ...figures, unpricedPlans: 7, expiredInvites: 1, jobProblems: 2 },
      // A site the live list no longer holds is not shown or counted.
      { ...figures, workspaceId: '2', leads: 500, jobProblems: 4 },
    ],
  });
  render(home());
  const attention = await screen.findByRole('region', { name: 'Needs attention' });
  expect(attention.textContent).toContain('7 plans have no price');
  expect(attention.textContent).toContain('1 invite expired');
  expect(attention.textContent).toContain('2 background jobs failed');
  expect(screen.getByRole('link', { name: 'Review, North' }).getAttribute('href')).toBe(
    '/central/jobs',
  );
  expect(screen.getByRole('link', { name: 'Open plans, North' }).getAttribute('href')).toBe(
    '/central/plans?show=unpriced',
  );
  expect(screen.getByRole('link', { name: 'Open people, North' }).getAttribute('href')).toBe(
    '/central/staff',
  );
  const totals = screen.getByRole('region', { name: 'Overview totals' });
  expect(within(totals).getByText('New leads, last 30 days')).toBeTruthy();
  expect(within(totals).getByText('12')).toBeTruthy();
  expect(screen.queryByText('Former site')).toBeNull();
});

it('says so when nothing needs attention, and retries a failed overview', async () => {
  mocks.check.mockResolvedValue(allowed);
  mocks.overview
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue({ days: 30, sites: [figures] });
  render(home());
  fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
  expect(await screen.findByText('Nothing needs your attention.')).toBeTruthy();
  expect(screen.getByRole('table', { name: 'Sites' }).textContent).toContain('OK');
});

it('marks the current page in the menu, with a site under Sites', async () => {
  mocks.check.mockResolvedValue(allowed);
  mocks.route = '/central/sites/north';
  render(view());
  const current = await screen.findByRole('link', { current: 'page' });
  expect(current.textContent).toBe('Sites');
});

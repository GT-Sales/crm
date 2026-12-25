import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

import { CentralBranding } from './central-branding';
import { CentralEmail } from './central-email';
import { CentralPlans } from './central-plans';

const api = vi.hoisted(() => ({
  getEmailSettings: vi.fn(),
  updateEmailSettings: vi.fn(),
  listPlans: vi.fn(),
  createPlan: vi.fn(),
  updatePlan: vi.fn(),
  updateSiteBranding: vi.fn(),
}));
const FakeBackendError = vi.hoisted(
  () =>
    class extends Error {
      constructor(
        readonly status: number,
        readonly code: string,
      ) {
        super(code);
      }
    },
);
const workspaces = vi.hoisted(() =>
  ['North', 'South', 'West', 'East'].map((name) => ({
    id: name.toLowerCase(),
    slug: name.toLowerCase(),
    name,
    roles: [name === 'East' ? 'viewer' : 'owner'],
  })),
);
const session = vi.hoisted(() => ({ setWorkspaceBranding: vi.fn() }));
vi.mock('./staff-session-provider', () => ({
  useStaffSession: () => ({ accessToken: 'token', workspaces, ...session }),
}));
vi.mock('./central-sites', () => {
  const answer = { data: { workspaces } };
  return { useCentralSites: () => answer };
});
vi.mock('../lib/api', () => ({ ...api, BackendError: FakeBackendError }));
vi.mock('./properties/use-property-model', () => ({
  usePropertyModel: () => ({ model: {}, catalog: { forType: () => [] } }),
}));

const email = (name: string, extra = {}) => ({
  fromName: name,
  fromAddress: `hello@${name.toLowerCase()}.example`,
  replyTo: null,
  logoUrl: null,
  brandColor: '#111111',
  footerText: `${name} footer`,
  siteUrl: null,
  style: 'classic',
  accentColor: null,
  updatedAt: '2026-12-01T00:00:00.000Z',
  updatedBy: '10000000-0000-4000-8000-000000000001',
  ...extra,
});
const plan = (id: string, name: string, extra = {}) => ({
  id,
  leadType: 'sim_order',
  name,
  priceMinor: 2500,
  currency: 'CAD',
  billingPeriod: 'month',
  paymentRequired: false,
  active: true,
  requiredDocuments: ['passport'],
  customValues: { custom_website_slug: 'basic' },
  position: 0,
  commission: { type: 'fixed', amountMinor: 500 },
  version: 3,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  ...extra,
});

beforeEach(() => {
  vi.resetAllMocks();
});

it('copies only the chosen parts of an email look onto what the other site has now', async () => {
  const saved: Record<string, unknown> = {
    north: email('North', { style: 'hero', brandColor: '#222222' }),
    south: email('South'),
    west: null,
  };
  api.getEmailSettings.mockImplementation(async (_token: string, id: string) => ({
    settings: saved[id],
  }));
  render(<CentralEmail />);
  const table = await screen.findByRole('table', { name: 'Email by site' });
  expect(within(table).getByText('Not set up, no emails sent')).toBeTruthy();
  expect(screen.queryByText('East')).toBeNull();

  fireEvent.click(screen.getByRole('button', { name: 'Copy the look of North' }));
  const dialog = await screen.findByRole('dialog');
  // A site with no settings has no sender to keep, so it is no target.
  expect(within(dialog).queryByLabelText('West')).toBeNull();
  // Changed by someone else since the page loaded: the copy must keep it.
  saved['south'] = email('South', { fromName: 'South Team' });
  fireEvent.click(within(dialog).getByLabelText('South'));
  fireEvent.click(within(dialog).getByRole('button', { name: 'Copy' }));
  await waitFor(() => expect(api.updateEmailSettings).toHaveBeenCalledTimes(1));
  const { updatedAt: _at, updatedBy: _by, ...form } = email('South', { fromName: 'South Team' });
  expect(api.updateEmailSettings).toHaveBeenCalledWith('token', 'south', {
    ...form,
    style: 'hero',
  });
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});

it('copies a plan turned off, without its properties or commission, and keeps a refused site', async () => {
  api.listPlans.mockImplementation(async (_token: string, id: string) => {
    if (id === 'west') throw new Error('down');
    return { plans: id === 'north' ? [plan('p1', 'Basic')] : [] };
  });
  render(<CentralPlans />);
  expect((await screen.findByRole('alert')).textContent).toContain('Couldn’t load West');
  fireEvent.click(screen.getByRole('button', { name: 'Copy Basic, North' }));
  const dialog = await screen.findByRole('dialog');
  expect(within(dialog).queryByLabelText('West')).toBeNull();
  fireEvent.click(within(dialog).getByLabelText('South'));
  api.createPlan.mockRejectedValueOnce(new FakeBackendError(409, 'plan_name_taken'));
  fireEvent.click(within(dialog).getByRole('button', { name: 'Copy plan' }));
  expect((await within(dialog).findByRole('alert')).textContent).toBe(
    'South: a plan with that name already exists.',
  );
  expect(api.createPlan).toHaveBeenCalledWith('token', 'south', {
    leadType: 'sim_order',
    name: 'Basic',
    priceMinor: 2500,
    currency: 'CAD',
    billingPeriod: 'month',
    paymentRequired: false,
    requiredDocuments: ['passport'],
    active: false,
  });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Copy plan' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});

it('opens on unpriced active plans and saves a price with the version it read', async () => {
  api.listPlans.mockImplementation(async (_token: string, id: string) => ({
    plans:
      id === 'south'
        ? [
            plan('p1', 'Free', { priceMinor: 0 }),
            plan('p2', 'Priced'),
            plan('p3', 'Old', { priceMinor: 0, active: false }),
          ]
        : [],
  }));
  render(<CentralPlans unpriced />);
  const table = await screen.findByRole('table', { name: 'Plans' });
  expect(within(table).getByText('Free')).toBeTruthy();
  expect(within(table).queryByText('Priced')).toBeNull();
  expect(within(table).queryByText('Old')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Edit Free, South' }));
  const dialog = await screen.findByRole('dialog');
  fireEvent.change(within(dialog).getByLabelText('Price'), { target: { value: '40' } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Save plan' }));
  await waitFor(() =>
    expect(api.updatePlan).toHaveBeenCalledWith('token', 'south', 'p1', {
      expectedVersion: 3,
      priceMinor: 4000,
    }),
  );
});

it('points out sites sharing a colour and saves one site’s branding', async () => {
  api.updateSiteBranding.mockResolvedValue({ branding: { accentColor: '#0f766e', logo: null } });
  render(<CentralBranding />);
  const table = screen.getByRole('table', { name: 'Branding by site' });
  expect(within(table).getByText('Same colour as South, West')).toBeTruthy();
  expect(within(table).queryByText('East')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Edit branding, South' }));
  const dialog = await screen.findByRole('dialog');
  fireEvent.click(within(dialog).getByRole('radio', { name: 'Teal' }));
  fireEvent.click(within(dialog).getByRole('button', { name: 'Save branding' }));
  await waitFor(() =>
    expect(session.setWorkspaceBranding).toHaveBeenCalledWith('south', {
      accentColor: '#0f766e',
      logo: null,
    }),
  );
});

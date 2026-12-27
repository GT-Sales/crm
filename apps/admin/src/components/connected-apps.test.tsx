import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ConnectedApps } from './connected-apps';

const WORKSPACE = '10000000-0000-4000-8000-000000000001';
const CONNECTION = '30000000-0000-4000-8000-000000000001';
const KEY = '40000000-0000-4000-8000-000000000001';

const mocks = vi.hoisted(() => ({
  getConnectedApps: vi.fn(),
  listAutomationConnections: vi.fn(),
  saveAppSubscription: vi.fn(),
  createAppKey: vi.fn(),
  revokeAppKey: vi.fn(),
}));

vi.mock('../lib/api', () => ({
  ...mocks,
  API_BASE_URL: 'https://api.example.test',
  BackendError: class extends Error {},
}));

vi.mock('./staff-session-provider', () => ({
  useStaffSession: () => ({
    accessToken: 'staff-token',
    workspaces: [{ id: WORKSPACE, slug: 'site-1', roles: ['owner'] }],
  }),
}));

const connection = {
  id: CONNECTION,
  name: 'n8n',
  format: 'json',
  url: 'https://hooks.example.com/webhook/abc',
  auth: 'none',
  headerName: null,
  hasSecret: false,
  lastSentAt: null,
  lastErrorCode: 'http_401',
  lastErrorAt: null,
};
const key = {
  id: KEY,
  name: 'n8n key',
  permissions: ['leads:read', 'emails:send'],
  createdAt: '2026-12-25T00:00:00.000Z',
  lastUsedAt: null,
  revokedAt: null,
};

describe('ConnectedApps', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getConnectedApps.mockResolvedValue({
      ready: true,
      subscriptions: [{ connectionId: CONNECTION, events: ['lead.replied'] }],
      keys: [key],
    });
    mocks.listAutomationConnections.mockResolvedValue({ connections: [connection] });
  });

  it('saves what an app is told as soon as it is ticked', async () => {
    mocks.saveAppSubscription.mockResolvedValue({
      subscription: { connectionId: CONNECTION, events: ['lead.status_changed', 'lead.replied'] },
    });
    render(<ConnectedApps workspaceSlug="site-1" />);
    const status = await screen.findByRole('checkbox', { name: 'A status changes' });
    expect(status.getAttribute('aria-checked')).toBe('false');
    expect(screen.getByText(/The app refused the key/)).toBeTruthy();
    fireEvent.click(status);
    await waitFor(() =>
      expect(mocks.saveAppSubscription).toHaveBeenCalledWith('staff-token', WORKSPACE, CONNECTION, {
        events: ['lead.status_changed', 'lead.replied'],
      }),
    );
    await waitFor(() => expect(status.getAttribute('aria-checked')).toBe('true'));
  });

  it('puts the tick back and says so when it could not be saved', async () => {
    mocks.saveAppSubscription.mockRejectedValue(new Error('no'));
    render(<ConnectedApps workspaceSlug="site-1" />);
    const status = await screen.findByRole('checkbox', { name: 'A status changes' });
    fireEvent.click(status);
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(status.getAttribute('aria-checked')).toBe('false');
  });

  it('makes a key with only what was ticked, and shows it once', async () => {
    mocks.createAppKey.mockResolvedValue({
      key: { ...key, id: '40000000-0000-4000-8000-000000000002', name: 'Zapier' },
      secret: 'gtak_example',
    });
    render(<ConnectedApps workspaceSlug="site-1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Make a key' }));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.click(dialog.getByRole('button', { name: 'Make the key' }));
    expect(dialog.getByRole('alert').textContent).toBe('Give the key a name.');
    fireEvent.change(dialog.getByLabelText('Name'), { target: { value: ' Zapier ' } });
    fireEvent.click(dialog.getByRole('checkbox', { name: 'Send emails' }));
    fireEvent.click(dialog.getByRole('button', { name: 'Make the key' }));
    expect(await screen.findByText('gtak_example')).toBeTruthy();
    expect(mocks.createAppKey).toHaveBeenCalledWith('staff-token', WORKSPACE, {
      name: 'Zapier',
      permissions: ['leads:read', 'emails:send'],
    });
    fireEvent.click(screen.getByRole('button', { name: 'I saved it' }));
    expect(screen.queryByText('gtak_example')).toBeNull();
    expect(screen.getByText('Zapier')).toBeTruthy();
  });

  it('removes a key only after a second yes', async () => {
    mocks.revokeAppKey.mockResolvedValue({
      key: { ...key, revokedAt: '2026-12-25T01:00:00.000Z' },
    });
    render(<ConnectedApps workspaceSlug="site-1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Remove the key n8n key' }));
    expect(mocks.revokeAppKey).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Remove the key' }));
    expect(await screen.findByText('No app has a key yet.')).toBeTruthy();
  });

  it('says when the database update is still to come', async () => {
    mocks.getConnectedApps.mockResolvedValue({ ready: false, subscriptions: [], keys: [] });
    render(<ConnectedApps workspaceSlug="site-1" />);
    expect(await screen.findByText(/not switched on yet/)).toBeTruthy();
  });
});

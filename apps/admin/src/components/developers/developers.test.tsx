import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

import { DeveloperApi, DeveloperMessages } from '.';

const api = vi.hoisted(() => ({
  listAppMessages: vi.fn(),
  retryWorkspaceJob: vi.fn(),
  getConnectedAppOptions: vi.fn(),
}));
const workspaces = vi.hoisted(() =>
  ['North', 'South', 'East'].map((name) => ({
    id: name.toLowerCase(),
    slug: name.toLowerCase(),
    name,
    roles: [name === 'East' ? 'leads' : 'owner'],
  })),
);
vi.mock('../staff-session-provider', () => ({
  useStaffSession: () => ({ accessToken: 'token', workspaces }),
}));
vi.mock('../central-sites', () => {
  const answer = { data: { workspaces } };
  return { useCentralSites: () => answer };
});
vi.mock('../../lib/api', () => ({
  ...api,
  API_BASE_URL: 'https://api.example.test',
  BackendError: class extends Error {},
}));

beforeEach(() => {
  vi.resetAllMocks();
});

const message = (id: string, extra = {}) => ({
  id,
  app: 'n8n',
  event: 'lead.replied',
  leadId: 'lead-1',
  status: 'sent',
  attempts: 1,
  errorCode: null,
  createdAt: '2026-12-25T00:00:00.000Z',
  lastTriedAt: '2026-12-25T00:00:01.000Z',
  ...extra,
});

it('offers only owned sites, says why a message failed, and sends it again', async () => {
  api.listAppMessages.mockResolvedValue({
    messages: [
      message('a'),
      message('b', { status: 'failed', errorCode: 'http_404', app: null }),
      message('c', { status: 'skipped' }),
    ],
  });
  render(<DeveloperMessages site="south" />);
  const table = await screen.findByRole('table', { name: 'Messages to apps' });
  expect(api.listAppMessages).toHaveBeenCalledWith('token', 'south');
  const site = screen.getByRole('combobox', { name: 'Site' });
  expect(within(site).getAllByRole('option')).toHaveLength(2);
  expect(table.textContent).toContain('The app has nothing at this web address');
  expect(table.textContent).toContain('Removed app');
  expect(screen.getAllByRole('button', { name: 'Send again' })).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: 'Send again' }));
  await waitFor(() => expect(api.retryWorkspaceJob).toHaveBeenCalledWith('token', 'south', 'b'));

  fireEvent.change(site, { target: { value: 'north' } });
  await waitFor(() => expect(api.listAppMessages).toHaveBeenLastCalledWith('token', 'north'));
});

it('shows the names of the chosen site and an example for each event', async () => {
  api.getConnectedAppOptions.mockResolvedValue({
    website: 'North',
    leadTypes: [
      {
        key: 'internet',
        label: 'Internet',
        statuses: [{ key: 'won', label: 'Won' }],
        fields: [
          {
            key: 'custom_follow_up',
            label: 'Follow-up type',
            kind: 'choice',
            canChange: true,
            options: [{ key: 'router', label: 'Router' }],
          },
        ],
      },
      { key: 'mobility', label: 'Mobility', statuses: [], fields: [] },
    ],
    emails: [{ key: 'tpl_1', name: 'Router reminder' }],
  });
  render(<DeveloperApi site="north" />);
  expect(await screen.findByRole('table', { name: 'Statuses' })).toBeTruthy();
  const details = screen.getByRole('table', { name: 'Details' });
  expect(details.textContent).toContain('An app can change it. One of: router');
  expect(screen.getByRole('table', { name: 'Saved emails' }).textContent).toContain('tpl_1');
  expect(screen.getByLabelText('Example message').textContent).toContain('"toKey": "won"');
  fireEvent.change(screen.getByRole('combobox', { name: 'Example of' }), {
    target: { value: 'lead.replied' },
  });
  expect(screen.getByLabelText('Example message').textContent).toContain('"reply"');
  fireEvent.change(screen.getByRole('combobox', { name: 'Lead type' }), {
    target: { value: 'mobility' },
  });
  expect(screen.queryByRole('table', { name: 'Statuses' })).toBeNull();
});

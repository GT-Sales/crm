import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

import { CentralPeople } from './central-people';

const api = vi.hoisted(() => {
  class BackendError extends Error {
    constructor(readonly status: number) {
      super('refused');
    }
  }
  return {
    BackendError,
    centralPeople: vi.fn(),
    centralInvite: vi.fn(),
    resendInvitation: vi.fn(),
    revokeStaff: vi.fn(),
    setMemberRoles: vi.fn(),
  };
});
vi.mock('../lib/api', () => api);
vi.mock('./central-sites', () => ({
  useCentralSites: () => ({
    data: {
      workspaces: [
        { id: 'a', slug: 'north', name: 'North', roles: ['owner'] },
        { id: 'b', slug: 'east', name: 'East', roles: ['viewer'] },
        { id: 'c', slug: 'west', name: 'West', roles: ['owner'] },
      ],
    },
  }),
}));
const session = { accessToken: 'token', workspaces: [] };
vi.mock('./staff-session-provider', () => ({ useStaffSession: () => session }));

const member = (membershipId: string, actorId: string, name: string | null, roles: string[]) => ({
  membershipId,
  actorId,
  displayName: name,
  roles,
  isSelf: actorId === 'me',
});
const invite = (membershipId: string, email: string, expired: boolean) => ({
  membershipId,
  email,
  roles: ['leads'],
  invitedAt: '2026-10-27T10:00:00.000Z',
  expiresAt: '2026-11-10T10:00:00.000Z',
  expired,
});

const off = (element: HTMLElement) => element.hasAttribute('disabled');

beforeEach(() => {
  vi.clearAllMocks();
  api.centralPeople.mockResolvedValue({
    requestId: 'one',
    sites: [
      {
        workspaceId: 'a',
        members: [member('m1', 'me', 'Bo Lee', ['owner']), member('m2', 'ana', null, ['viewer'])],
        invitations: [invite('i1', 'late@example.test', true)],
      },
      {
        workspaceId: 'c',
        members: [member('m3', 'ana', 'Ana Silva', ['leads'])],
        invitations: [invite('i2', 'soon@example.test', false)],
      },
    ],
  });
});

it('shows each person once with their role on every site', async () => {
  render(<CentralPeople />);
  const table = within(await screen.findByRole('table', { name: 'Active people' }));
  expect(table.getAllByRole('row')).toHaveLength(3);
  const ana = table.getByRole('row', { name: /Ana Silva/ });
  expect(ana.textContent).toContain('North');
  expect(ana.textContent).toContain('West');
  // Nobody changes their own access here.
  expect(table.queryByRole('button', { name: 'Manage Bo Lee' })).toBeNull();

  fireEvent.change(screen.getByLabelText('Filter by site'), { target: { value: 'c' } });
  expect(table.queryByText(/Bo Lee/)).toBeNull();
  expect(screen.queryByText('late@example.test')).toBeNull();
  expect(screen.getByText('soon@example.test')).toBeTruthy();
});

it('sends an invite again with one request, live or expired', async () => {
  api.centralInvite.mockResolvedValue({ sites: [{ workspaceId: 'a', outcome: 'invited' }] });
  render(<CentralPeople />);
  fireEvent.click(
    await screen.findByRole('button', {
      name: 'Send the invite to late@example.test again, North',
    }),
  );
  expect(api.centralInvite).toHaveBeenCalledWith('token', {
    email: 'late@example.test',
    roles: ['leads'],
    workspaceIds: ['a'],
  });
  const live = screen.getByRole('button', {
    name: 'Send the invite to soon@example.test again, West',
  });
  await waitFor(() => expect(off(live)).toBe(false));
  fireEvent.click(live);
  expect(api.centralInvite).toHaveBeenLastCalledWith('token', {
    email: 'soon@example.test',
    roles: ['leads'],
    workspaceIds: ['c'],
  });
  await waitFor(() => expect(off(live)).toBe(false));
});

it('shows an invite to several sites as one row, sent again and cancelled as one', async () => {
  api.centralInvite.mockResolvedValue({ sites: [] });
  api.revokeStaff.mockResolvedValue({});
  api.centralPeople.mockResolvedValue({
    requestId: 'one',
    sites: [
      { workspaceId: 'a', members: [], invitations: [invite('i1', 'both@example.test', false)] },
      { workspaceId: 'c', members: [], invitations: [invite('i2', 'both@example.test', false)] },
    ],
  });
  render(<CentralPeople />);
  const again = await screen.findByRole('button', {
    name: 'Send the invite to both@example.test again, North, West',
  });
  expect(screen.getAllByText('both@example.test')).toHaveLength(1);
  fireEvent.click(again);
  expect(api.centralInvite).toHaveBeenCalledTimes(1);
  expect(api.centralInvite.mock.calls[0]?.[1]).toMatchObject({ workspaceIds: ['a', 'c'] });
  await waitFor(() => expect(off(again)).toBe(false));
  fireEvent.click(
    screen.getByRole('button', {
      name: 'Cancel the invite for both@example.test, North, West',
    }),
  );
  fireEvent.click(screen.getByRole('button', { name: /^Confirm cancelling/ }));
  expect(api.revokeStaff.mock.calls).toEqual([
    ['token', 'a', 'i1'],
    ['token', 'c', 'i2'],
  ]);
  await waitFor(() => expect(off(again)).toBe(false));
});

it('asks before cancelling an invite', async () => {
  api.revokeStaff.mockResolvedValue({});
  render(<CentralPeople />);
  fireEvent.click(
    await screen.findByRole('button', { name: 'Cancel the invite for late@example.test, North' }),
  );
  expect(api.revokeStaff).not.toHaveBeenCalled();
  fireEvent.click(
    screen.getByRole('button', {
      name: 'Confirm cancelling the invite for late@example.test, North',
    }),
  );
  expect(api.revokeStaff).toHaveBeenCalledWith('token', 'a', 'i1');
  await waitFor(() => expect(api.centralPeople).toHaveBeenCalledTimes(2));
});

it('changes one site and asks before removing', async () => {
  api.setMemberRoles.mockResolvedValue({});
  api.revokeStaff.mockResolvedValue({});
  render(<CentralPeople />);
  fireEvent.click(await screen.findByRole('button', { name: 'Manage Ana Silva' }));
  const west = within(await screen.findByRole('region', { name: 'West' }));
  const save = west.getByRole('button', { name: 'Save role' });
  expect(off(save)).toBe(true);
  fireEvent.click(west.getByLabelText('Manager'));
  fireEvent.click(save);
  expect(api.setMemberRoles).toHaveBeenCalledWith('token', 'c', 'm3', ['manager']);
  await waitFor(() => expect(off(west.getByRole('button', { name: 'Remove' }))).toBe(false));
  fireEvent.click(west.getByRole('button', { name: 'Remove' }));
  expect(api.revokeStaff).not.toHaveBeenCalled();
  fireEvent.click(west.getByRole('button', { name: 'Remove access' }));
  expect(api.revokeStaff).toHaveBeenCalledWith('token', 'c', 'm3');
  await waitFor(() => expect(off(west.getByRole('button', { name: 'Remove' }))).toBe(false));
});

it('offers someone already on a site only the sites they are missing', async () => {
  api.centralPeople.mockResolvedValue({
    requestId: 'one',
    sites: [
      {
        workspaceId: 'a',
        members: [member('m2', 'ana', 'Ana Silva', ['viewer'])],
        invitations: [],
      },
      { workspaceId: 'c', members: [], invitations: [] },
    ],
  });
  render(<CentralPeople />);
  fireEvent.click(await screen.findByRole('button', { name: 'Manage Ana Silva' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Add to another site' }));
  const dialog = within(
    await screen.findByRole('dialog', { name: 'Add Ana Silva to another site' }),
  );
  expect(dialog.queryByLabelText('North')).toBeNull();
  expect(dialog.getByRole('checkbox', { name: 'West', checked: true })).toBeTruthy();
});

it('invites to several sites and keeps only the refused ones for a retry', async () => {
  api.centralInvite.mockResolvedValue({
    sites: [
      { workspaceId: 'a', outcome: 'invited' },
      { workspaceId: 'c', outcome: 'conflict' },
    ],
  });
  render(<CentralPeople />);
  fireEvent.click(await screen.findByRole('button', { name: 'Invite person' }));
  const dialog = within(await screen.findByRole('dialog'));
  // Only sites this person may manage are offered.
  expect(dialog.queryByLabelText('East')).toBeNull();
  fireEvent.change(dialog.getByLabelText('Email'), { target: { value: 'New@Example.test' } });
  fireEvent.click(dialog.getByLabelText('North'));
  fireEvent.click(dialog.getByLabelText('West'));
  fireEvent.click(dialog.getByRole('button', { name: 'Send invite' }));
  expect((await dialog.findByRole('alert')).textContent).toContain(
    'West: this person already has access',
  );
  expect(api.centralInvite.mock.calls).toEqual([
    ['token', { email: 'new@example.test', roles: ['leads'], workspaceIds: ['a', 'c'] }],
  ]);
  expect(dialog.getByRole('checkbox', { name: 'North', checked: false })).toBeTruthy();
  expect(dialog.getByRole('checkbox', { name: 'West', checked: true })).toBeTruthy();
});

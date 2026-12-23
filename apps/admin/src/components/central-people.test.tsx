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
    centralStaff: vi.fn(),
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

it('replaces an expired invite and resends a live one', async () => {
  api.centralStaff.mockResolvedValue({});
  api.resendInvitation.mockResolvedValue({});
  render(<CentralPeople />);
  fireEvent.click(
    await screen.findByRole('button', {
      name: 'Send the invite to late@example.test again, North',
    }),
  );
  expect(api.centralStaff).toHaveBeenCalledWith('token', {
    operation: 'invite',
    workspaceId: 'a',
    email: 'late@example.test',
    roles: ['leads'],
  });
  const live = screen.getByRole('button', {
    name: 'Send the invite to soon@example.test again, West',
  });
  await waitFor(() => expect(off(live)).toBe(false));
  fireEvent.click(live);
  expect(api.resendInvitation).toHaveBeenCalledWith('token', 'c', 'i2');
  await waitFor(() => expect(off(live)).toBe(false));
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
  const save = west.getByRole('button', { name: 'Save roles' });
  expect(off(save)).toBe(true);
  fireEvent.click(west.getByLabelText('Orders'));
  fireEvent.click(save);
  expect(api.setMemberRoles).toHaveBeenCalledWith('token', 'c', 'm3', ['leads', 'orders']);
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
  api.centralStaff.mockImplementation((_token: string, body: { workspaceId: string }) =>
    body.workspaceId === 'c' ? Promise.reject(new api.BackendError(409)) : Promise.resolve({}),
  );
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
  expect(api.centralStaff).toHaveBeenCalledTimes(2);
  expect(api.centralStaff).toHaveBeenCalledWith('token', {
    operation: 'invite',
    workspaceId: 'a',
    email: 'new@example.test',
    roles: ['viewer'],
  });
  expect(dialog.getByRole('checkbox', { name: 'North', checked: false })).toBeTruthy();
  expect(dialog.getByRole('checkbox', { name: 'West', checked: true })).toBeTruthy();
});

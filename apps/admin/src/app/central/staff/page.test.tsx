import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import CentralStaff from './page';

const call = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/api', () => ({
  centralStaff: call,
  centralDirectory: async (_token: string, id: string) => ({
    members: [
      {
        actorId: 'user',
        membershipId: id,
        displayName: 'Ana Silva',
        roles: [id === 'a' ? 'owner' : 'viewer'],
      },
    ],
  }),
}));
vi.mock('../../../components/central-sites', () => ({
  useCentralSites: () => ({
    data: {
      workspaces: [
        { id: 'a', name: 'North', roles: ['owner'] },
        { id: 'b', name: 'East', roles: ['viewer'] },
        { id: 'c', name: 'West', roles: ['owner'] },
      ],
    },
  }),
}));
vi.mock('../../../components/staff-session-provider', () => ({
  useStaffSession: () => ({ accessToken: 'token' }),
}));
it('looks up owner sites only and sends changes to the selected site', async () => {
  call.mockResolvedValue({ membership: null, requestId: 'one' });
  render(<CentralStaff />);
  expect(await screen.findAllByText('Ana Silva')).toHaveLength(2);
  fireEvent.change(screen.getByLabelText('Filter by role'), { target: { value: 'viewer' } });
  expect(screen.getAllByText('Ana Silva')).toHaveLength(1);
  fireEvent.change(screen.getByLabelText('Staff email'), {
    target: { value: 'User@example.test' },
  });
  fireEvent.click(screen.getByText('Find staff'));
  const north = within(await screen.findByRole('region', { name: 'North' }));
  const invite = await north.findByText('Send invitation');
  expect(call).toHaveBeenCalledTimes(2);
  expect(screen.queryByText('East')).toBeNull();
  fireEvent.click(north.getByLabelText('leads'));
  fireEvent.click(invite);
  expect(call).toHaveBeenLastCalledWith('token', {
    operation: 'invite',
    email: 'user@example.test',
    workspaceId: 'a',
    roles: ['viewer', 'leads'],
  });
});

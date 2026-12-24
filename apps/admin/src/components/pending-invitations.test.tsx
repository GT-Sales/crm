import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { INVITATIONS_CHANGED_EVENT, PendingInvitations } from './pending-invitations';

const WORKSPACE = '10000000-0000-4000-8000-000000000001';
const INVITE = {
  membershipId: '40000000-0000-4000-8000-0000000000a1',
  email: 'ana@example.test',
  roles: ['leads'],
  invitedAt: '2026-12-13T15:00:00.000Z',
  expiresAt: '2026-12-27T15:00:00.000Z',
};

const mocks = vi.hoisted(() => ({
  listInvitations: vi.fn(),
  resendInvitation: vi.fn(),
  revokeStaff: vi.fn(),
  roles: ['owner'],
}));

vi.mock('../lib/api', () => ({
  listInvitations: mocks.listInvitations,
  resendInvitation: mocks.resendInvitation,
  revokeStaff: mocks.revokeStaff,
  BackendError: class extends Error {},
}));

vi.mock('./staff-session-provider', () => ({
  useStaffSession: () => ({
    accessToken: 'staff-token',
    workspaces: [{ id: WORKSPACE, slug: 'canadawide', roles: mocks.roles }],
  }),
}));

beforeEach(() => {
  mocks.listInvitations.mockReset().mockResolvedValue({ invitations: [INVITE], requestId: 'r' });
  mocks.resendInvitation.mockReset();
  mocks.revokeStaff.mockReset();
  mocks.roles = ['owner'];
});

describe('PendingInvitations', () => {
  it('lists pending invitations with their roles, sent date and expiry', async () => {
    render(<PendingInvitations workspaceSlug="canadawide" />);
    expect(await screen.findByText('ana@example.test')).toBeTruthy();
    expect(screen.getByText('Agent')).toBeTruthy();
    expect(screen.getByText(/Sent Dec 13, 2026 · Expires Dec 27, 2026/)).toBeTruthy();
    expect(mocks.listInvitations).toHaveBeenCalledWith('staff-token', WORKSPACE);
  });

  it("gives a manager the buttons on agents' invitations only", async () => {
    mocks.roles = ['manager'];
    mocks.listInvitations.mockResolvedValue({
      invitations: [
        INVITE,
        { ...INVITE, membershipId: 'other', email: 'boss@example.test', roles: ['owner'] },
      ],
      requestId: 'r',
    });
    render(<PendingInvitations workspaceSlug="canadawide" />);
    expect(await screen.findByText('boss@example.test')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: /ana@example.test/ })).toHaveLength(2);
    expect(screen.queryByRole('button', { name: /boss@example.test/ })).toBeNull();
  });

  it('says so when nothing is waiting', async () => {
    mocks.listInvitations.mockResolvedValue({ invitations: [], requestId: 'r' });
    render(<PendingInvitations workspaceSlug="canadawide" />);
    expect(await screen.findByText('No invitations waiting.')).toBeTruthy();
  });

  it('resends and confirms it', async () => {
    mocks.resendInvitation.mockResolvedValue({ membershipId: INVITE.membershipId });
    render(<PendingInvitations workspaceSlug="canadawide" />);
    fireEvent.click(
      await screen.findByRole('button', { name: 'Resend invitation to ana@example.test' }),
    );
    expect(await screen.findByText('Invitation sent again to ana@example.test.')).toBeTruthy();
    expect(mocks.resendInvitation).toHaveBeenCalledWith(
      'staff-token',
      WORKSPACE,
      INVITE.membershipId,
    );
  });

  it('revokes and removes the row', async () => {
    mocks.revokeStaff.mockResolvedValue({});
    render(<PendingInvitations workspaceSlug="canadawide" />);
    fireEvent.click(
      await screen.findByRole('button', { name: 'Revoke invitation to ana@example.test' }),
    );
    await waitFor(() => expect(screen.queryByText('ana@example.test')).toBeNull());
    expect(mocks.revokeStaff).toHaveBeenCalledWith('staff-token', WORKSPACE, INVITE.membershipId);
  });

  it('reloads when the invite form sends', async () => {
    render(<PendingInvitations workspaceSlug="canadawide" />);
    await screen.findByText('ana@example.test');
    await act(async () => {
      window.dispatchEvent(new Event(INVITATIONS_CHANGED_EVENT));
    });
    await waitFor(() => expect(mocks.listInvitations).toHaveBeenCalledTimes(2));
  });

  it('is hidden, and loads nothing, for a non-owner', () => {
    mocks.roles = ['leads'];
    const { container } = render(<PendingInvitations workspaceSlug="canadawide" />);
    expect(container.innerHTML).toBe('');
    expect(mocks.listInvitations).not.toHaveBeenCalled();
  });
});

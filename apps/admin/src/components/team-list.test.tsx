import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AssignableMember } from '@gt-sales/contracts';

import { TeamList } from './team-list';

const WORKSPACE = '10000000-0000-4000-8000-000000000001';

const mocks = vi.hoisted(() => ({
  listWorkspaceMembers: vi.fn(),
  revokeStaff: vi.fn(),
  setMemberRoles: vi.fn(),
  roles: ['owner'],
}));

vi.mock('../lib/api', () => ({
  listWorkspaceMembers: mocks.listWorkspaceMembers,
  revokeStaff: mocks.revokeStaff,
  setMemberRoles: mocks.setMemberRoles,
  BackendError: class extends Error {
    constructor(readonly code: string) {
      super(code);
    }
  },
}));

vi.mock('./staff-session-provider', () => ({
  useStaffSession: () => ({
    accessToken: 'staff-token',
    workspaces: [{ id: WORKSPACE, slug: 'canadawide', roles: mocks.roles }],
  }),
}));

const members: AssignableMember[] = [
  {
    membershipId: '30000000-0000-4000-8000-000000000001',
    actorId: '20000000-0000-4000-8000-000000000001',
    displayName: 'Takib',
    roles: ['owner'],
    isSelf: true,
  },
  {
    membershipId: '30000000-0000-4000-8000-000000000002',
    actorId: '20000000-0000-4000-8000-000000000002',
    displayName: null,
    roles: ['leads'],
    isSelf: false,
  },
];

describe('TeamList', () => {
  beforeEach(() => {
    mocks.listWorkspaceMembers.mockReset();
    mocks.revokeStaff.mockReset();
    mocks.setMemberRoles.mockReset();
    mocks.roles = ['owner'];
    mocks.listWorkspaceMembers.mockResolvedValue({ members, requestId: 'r' });
  });

  it('lists each member by the name they set, or as unnamed, with their roles', async () => {
    render(<TeamList workspaceSlug="canadawide" />);
    const list = await screen.findByRole('list', { name: 'Team' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows[0]?.textContent).toContain('Takib');
    expect(rows[0]?.textContent).toContain('You');
    expect(rows[1]?.textContent).toContain('Unnamed agent');
    expect(rows[1]?.textContent).toContain('Agent');
    expect(mocks.listWorkspaceMembers).toHaveBeenCalledWith('staff-token', WORKSPACE);
  });

  it('lets the owner remove someone else, only after confirming', async () => {
    mocks.revokeStaff.mockResolvedValue({ status: 'revoked' });
    render(<TeamList workspaceSlug="canadawide" />);
    expect(screen.queryByRole('button', { name: 'Remove Takib' })).toBeNull();

    fireEvent.click(await screen.findByRole('button', { name: 'Remove Unnamed agent' }));
    expect(mocks.revokeStaff).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: 'Remove access' }));

    await waitFor(() =>
      expect(mocks.revokeStaff).toHaveBeenCalledWith(
        'staff-token',
        WORKSPACE,
        '30000000-0000-4000-8000-000000000002',
      ),
    );
    expect(mocks.revokeStaff).toHaveBeenCalledTimes(1);
    expect(
      await screen.findByText('Unnamed agent no longer has access to this site.'),
    ).toBeTruthy();
    expect(
      within(screen.getByRole('list', { name: 'Team' })).getAllByRole('listitem'),
    ).toHaveLength(1);
  });

  it('lets a manager remove agents, never an owner or a manager, and change no role', async () => {
    mocks.roles = ['manager'];
    mocks.listWorkspaceMembers.mockResolvedValue({
      members: [
        { ...members[0], isSelf: false },
        members[1],
        { ...members[1], membershipId: 'm3', displayName: 'Mo', roles: ['manager'] },
      ],
      requestId: 'r',
    });
    render(<TeamList workspaceSlug="canadawide" />);
    await screen.findByRole('list', { name: 'Team' });
    expect(
      screen.getAllByRole('button', { name: /^Remove/ }).map((b) => b.getAttribute('aria-label')),
    ).toEqual(['Remove Unnamed agent']);
    expect(screen.queryByRole('button', { name: /^Edit access/ })).toBeNull();
  });

  it('offers no removal to an agent', async () => {
    mocks.roles = ['leads'];
    render(<TeamList workspaceSlug="canadawide" />);
    await screen.findByRole('list', { name: 'Team' });
    expect(screen.queryByRole('button', { name: /^Remove/ })).toBeNull();
  });

  it('shows the role as a chip on phones', async () => {
    render(<TeamList workspaceSlug="canadawide" />);
    const list = await screen.findByRole('list', { name: 'Team' });
    const second = within(list).getAllByRole('listitem')[1] ?? list;
    expect(within(second).getByText('Agent').className).toContain(
      '@max-[640px]/settings:rounded-md',
    );
    expect(within(second).getByText('Agent').className).toContain('@max-[640px]/settings:border');
  });

  it('lines the Access header up with its cells', async () => {
    render(<TeamList workspaceSlug="canadawide" />);
    const list = await screen.findByRole('list', { name: 'Team' });
    const header = screen.getByText('Access');
    const columns = (element: Element) =>
      element.className
        .split(' ')
        .find((name) => name.startsWith('@min-[640px]/settings:grid-cols-'));
    const headerRow = header.parentElement ?? header;
    const row = within(list).getAllByRole('listitem')[1] ?? list;
    // Fixed track widths, so every row and the header share the same columns.
    expect(columns(row)).toBe(columns(headerRow));
    expect(columns(row)).not.toContain('auto');
    expect(header.className).toContain('text-right');
    expect(
      within(row).getByRole('button', { name: 'Remove Unnamed agent' }).parentElement?.className,
    ).toContain('justify-end');
  });

  it('keeps Remove and Edit access plain buttons, not a menu', async () => {
    render(<TeamList workspaceSlug="canadawide" />);
    await screen.findByRole('list', { name: 'Team' });
    const remove = screen.getByRole('button', { name: 'Remove Unnamed agent' });
    expect(remove.getAttribute('aria-haspopup')).toBeNull();
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it("lets the owner change someone else's role, never their own", async () => {
    mocks.setMemberRoles.mockResolvedValue({ roles: ['manager'] });
    render(<TeamList workspaceSlug="canadawide" />);
    await screen.findByRole('list', { name: 'Team' });
    expect(screen.queryByRole('button', { name: 'Edit access for Takib' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Edit access for Unnamed agent' }));
    const dialog = await screen.findByRole('dialog');
    expect(
      within(dialog)
        .getAllByRole('radio')
        .map((radio) => radio.getAttribute('aria-label')),
    ).toEqual(['Owner', 'Manager', 'Agent']);
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Manager' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save access' }));

    await waitFor(() =>
      expect(mocks.setMemberRoles).toHaveBeenCalledWith(
        'staff-token',
        WORKSPACE,
        '30000000-0000-4000-8000-000000000002',
        ['manager'],
      ),
    );
    const list = screen.getByRole('list', { name: 'Team' });
    await waitFor(() =>
      expect(within(list).getAllByRole('listitem')[1]?.textContent).toContain('Manager'),
    );
  });

  it('makes someone with only a retired role get one of the three', async () => {
    mocks.listWorkspaceMembers.mockResolvedValue({
      members: members.map((member) => (member.isSelf ? member : { ...member, roles: ['viewer'] })),
      requestId: 'r',
    });
    render(<TeamList workspaceSlug="canadawide" />);
    await screen.findByRole('list', { name: 'Team' });
    fireEvent.click(screen.getByRole('button', { name: 'Edit access for Unnamed viewer' }));
    const dialog = await screen.findByRole('dialog');
    const save = within(dialog).getByRole('button', { name: 'Save access' });
    expect(save.hasAttribute('disabled')).toBe(true);
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Agent' }));
    expect(save.hasAttribute('disabled')).toBe(false);
    expect(mocks.setMemberRoles).not.toHaveBeenCalled();
  });

  it('offers no role editing to anyone but the owner', async () => {
    mocks.roles = ['leads'];
    render(<TeamList workspaceSlug="canadawide" />);
    await screen.findByRole('list', { name: 'Team' });
    expect(screen.queryByRole('button', { name: /^Edit access/ })).toBeNull();
  });
});

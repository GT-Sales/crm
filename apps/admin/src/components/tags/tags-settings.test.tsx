import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { TagsSettings } from './tags-settings';

const api = vi.hoisted(() => ({
  listLeadTags: vi.fn(),
  createLeadTag: vi.fn(),
  deleteLeadTag: vi.fn(),
}));
const session = vi.hoisted((): { roles: string[] } => ({ roles: ['owner'] }));

vi.mock('../../lib/api', async (original) => ({ ...(await original()), ...api }));
vi.mock('../staff-session-provider', () => ({
  useStaffSession: () => ({
    accessToken: 'staff-token',
    workspaces: [{ id: 'site', slug: 'canadawide', roles: session.roles }],
  }),
}));

beforeEach(() => {
  session.roles = ['owner'];
  api.listLeadTags.mockResolvedValue({
    tags: [
      { tag: 'Call back', leads: 1, automations: [], usedBy: ['Offer'] },
      { tag: 'VIP', leads: 2, automations: [] },
    ],
  });
  api.createLeadTag.mockResolvedValue({ tag: 'Hot' });
  api.deleteLeadTag.mockResolvedValue({ leads: 2 });
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe('Settings, Tags', () => {
  it('creates a tag and reads the list again', async () => {
    render(<TagsSettings workspaceSlug="canadawide" />);
    fireEvent.change(await screen.findByLabelText('New tag name'), { target: { value: ' Hot ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create tag' }));
    await waitFor(() =>
      expect(api.createLeadTag).toHaveBeenCalledWith('staff-token', 'site', 'Hot'),
    );
    await waitFor(() => expect(api.listLeadTags).toHaveBeenCalledTimes(2));
  });

  it('asks before it deletes, and keeps a tag an automation uses', async () => {
    render(<TagsSettings workspaceSlug="canadawide" />);
    expect(await screen.findByText(/Used by Offer/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Delete Call back' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Delete VIP' }));
    expect(screen.getByText(/It comes off 2 leads/)).toBeTruthy();
    expect(api.deleteLeadTag).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Delete tag' }));
    await waitFor(() =>
      expect(api.deleteLeadTag).toHaveBeenCalledWith('staff-token', 'site', 'VIP'),
    );
  });

  it('gives an agent nothing to change', async () => {
    session.roles = ['leads'];
    render(<TagsSettings workspaceSlug="canadawide" />);
    expect(await screen.findByText('VIP')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Create tag|Delete/ })).toBeNull();
  });
});

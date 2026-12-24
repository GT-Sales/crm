import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { JoinFlow, NOT_INVITED_MESSAGE } from './join-flow';

const mocks = vi.hoisted(() => ({
  replace: vi.fn(),
  checkJoin: vi.fn(),
  getStaffWorkspaces: vi.fn(),
  updateStaffProfile: vi.fn(),
  signInWithOtp: vi.fn(),
  verifyOtp: vi.fn(),
  updateUser: vi.fn(),
  setProfile: vi.fn(),
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: mocks.replace }) }));
vi.mock('../lib/api', () => ({
  checkJoin: mocks.checkJoin,
  getStaffWorkspaces: mocks.getStaffWorkspaces,
  updateStaffProfile: mocks.updateStaffProfile,
  listStaffPhotos: vi.fn(),
}));
vi.mock('../lib/staff-photo', () => ({
  PHOTO_ACCEPT: 'image/jpeg',
  photoFromFile: async () => 'data:image/jpeg;base64,AAAA',
}));
vi.mock('./staff-session-provider', () => ({
  useStaffSession: () => ({ setProfile: mocks.setProfile }),
}));
vi.mock('../lib/supabase-auth', () => ({
  isStaffGoogleSignInEnabled: () => true,
  isStaffAuthConfigured: () => true,
  getStaffAuth: () => ({
    signInWithOtp: mocks.signInWithOtp,
    verifyOtp: mocks.verifyOtp,
    updateUser: mocks.updateUser,
  }),
}));

const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

async function addPhoto() {
  fireEvent.change(screen.getByLabelText('Your photo'), {
    target: { files: [new File(['x'], 'me.jpg', { type: 'image/jpeg' })] },
  });
  await screen.findByRole('button', { name: 'Change photo' });
}

async function reachCode() {
  mocks.checkJoin.mockResolvedValue({ invited: true });
  mocks.signInWithOtp.mockResolvedValue({ error: null });
  render(<JoinFlow />);
  type('Email', 'ana@example.test');
  click('Send code');
  await screen.findByLabelText('6-digit code');
}

async function reachProfile() {
  await reachCode();
  mocks.verifyOtp.mockResolvedValue({
    data: { session: { access_token: 'new-token' } },
    error: null,
  });
  type('6-digit code', '123456');
  click('Verify');
  await screen.findByLabelText('Your name');
}

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
});

describe('JoinFlow', () => {
  it('shows the not-invited message and sends no code', async () => {
    mocks.checkJoin.mockResolvedValue({ invited: false });
    render(<JoinFlow />);
    type('Email', 'someone@example.test');
    click('Send code');
    expect(await screen.findByText(NOT_INVITED_MESSAGE)).toBeTruthy();
    expect(NOT_INVITED_MESSAGE).toBe(
      'No invitation found for this email. Ask your admin to invite you.',
    );
    expect(mocks.signInWithOtp).not.toHaveBeenCalled();
  });

  it('trims and lowercases the email before checking', async () => {
    mocks.checkJoin.mockResolvedValue({ invited: false });
    render(<JoinFlow />);
    type('Email', '  Ana@Example.TEST ');
    click('Send code');
    await waitFor(() => expect(mocks.checkJoin).toHaveBeenCalledWith('ana@example.test'));
  });

  it('sends a code to an invited address and moves to the code step', async () => {
    await reachCode();
    expect(mocks.signInWithOtp).toHaveBeenCalledWith({
      email: 'ana@example.test',
      options: { shouldCreateUser: true },
    });
    expect(screen.getByText(/We sent a 6-digit code to ana@example.test/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Resend code in \d+s/ })).toHaveProperty(
      'disabled',
      true,
    );
  });

  it('shows the reason when a code is wrong and stays on the code step', async () => {
    await reachCode();
    mocks.verifyOtp.mockResolvedValue({
      data: { session: null },
      error: new Error('Token has expired or is invalid'),
    });
    type('6-digit code', '000000');
    click('Verify');
    expect(await screen.findByText('Token has expired or is invalid')).toBeTruthy();
    expect(screen.getByLabelText('6-digit code')).toBeTruthy();
  });

  it('refuses passwords that do not match', async () => {
    await reachProfile();
    type('Your name', 'Ana');
    type('Password', 'long-enough-1');
    type('Confirm password', 'long-enough-2');
    click('Finish');
    expect(await screen.findByText('The passwords do not match.')).toBeTruthy();
    expect(mocks.updateUser).not.toHaveBeenCalled();
  });

  it('sets the password, accepts the invitation, saves the name and photo and lands on the site', async () => {
    await reachProfile();
    mocks.updateUser.mockResolvedValue({ error: null });
    mocks.getStaffWorkspaces.mockResolvedValue({
      workspaces: [{ id: 'w1', slug: 'getcanadasim', name: 'Get Canada Sim', roles: ['leads'] }],
    });
    mocks.updateStaffProfile.mockResolvedValue({});
    type('Your name', '  Ana Silva ');
    type('Password', 'long-enough-1');
    type('Confirm password', 'long-enough-1');
    click('Finish');
    expect(await screen.findByText('Add your photo to continue.')).toBeTruthy();
    expect(mocks.updateUser).not.toHaveBeenCalled();
    await addPhoto();
    click('Finish');
    await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith('/w/getcanadasim/dashboard'));
    expect(mocks.updateUser).toHaveBeenCalledWith({ password: 'long-enough-1' });
    expect(mocks.getStaffWorkspaces).toHaveBeenCalledWith('new-token');
    expect(mocks.updateStaffProfile).toHaveBeenCalledWith('new-token', {
      displayName: 'Ana Silva',
      photo: 'data:image/jpeg;base64,AAAA',
    });
    expect(mocks.setProfile).toHaveBeenCalledWith({ displayName: 'Ana Silva', hasPhoto: true });
  });

  it('still opens the site when the name and photo could not be saved', async () => {
    await reachProfile();
    mocks.updateUser.mockResolvedValue({ error: null });
    mocks.getStaffWorkspaces.mockResolvedValue({
      workspaces: [{ id: 'w1', slug: 'getcanadasim', name: 'Get Canada Sim', roles: ['leads'] }],
    });
    mocks.updateStaffProfile.mockRejectedValue(new Error('offline'));
    type('Your name', 'Ana');
    type('Password', 'long-enough-1');
    type('Confirm password', 'long-enough-1');
    await addPhoto();
    click('Finish');
    await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith('/w/getcanadasim/dashboard'));
    // The site asks for them again before it opens.
    expect(mocks.setProfile).not.toHaveBeenCalled();
  });
});

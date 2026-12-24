import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const session: { profile?: { displayName: string | null; hasPhoto: boolean } } = {};
  return { session, updateStaffProfile: vi.fn(), setProfile: vi.fn(), signOut: vi.fn() };
});
vi.mock('../lib/api', () => ({
  BackendError: class extends Error {},
  updateStaffProfile: mocks.updateStaffProfile,
  listStaffPhotos: vi.fn(),
}));
vi.mock('../lib/staff-photo', () => ({
  PHOTO_ACCEPT: 'image/jpeg',
  photoFromFile: async () => 'data:image/jpeg;base64,AAAA',
}));
vi.mock('./staff-session-provider', () => ({
  useStaffSession: () => ({
    accessToken: 'token',
    setProfile: mocks.setProfile,
    signOut: mocks.signOut,
    ...mocks.session,
  }),
}));

import { ProfileGate } from './profile-gate';

const show = (profile?: { displayName: string | null; hasPhoto: boolean }) => {
  mocks.session = profile ? { profile } : {};
  render(<ProfileGate>the page</ProfileGate>);
};
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save and continue' }));
const choosePhoto = async () => {
  fireEvent.change(screen.getByLabelText('Your photo'), {
    target: { files: [new File(['x'], 'me.jpg', { type: 'image/jpeg' })] },
  });
  await screen.findByRole('button', { name: 'Change photo' });
};

beforeEach(() => {
  mocks.updateStaffProfile.mockReset().mockResolvedValue({});
  mocks.setProfile.mockReset();
});

describe('ProfileGate', () => {
  it('opens the page for a complete profile, and when the CRM sends none', () => {
    show({ displayName: 'Ana', hasPhoto: true });
    show();
    expect(screen.getAllByText('the page')).toHaveLength(2);
  });

  it('keeps the page closed until both a name and a photo are given', async () => {
    show({ displayName: null, hasPhoto: false });
    expect(screen.queryByText('the page')).toBeNull();
    save();
    expect(screen.getByRole('alert').textContent).toBe('Enter your name.');
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: ' Ana ' } });
    save();
    expect(screen.getByRole('alert').textContent).toBe('Add your photo to continue.');
    expect(mocks.updateStaffProfile).not.toHaveBeenCalled();
    await choosePhoto();
    save();
    await waitFor(() =>
      expect(mocks.setProfile).toHaveBeenCalledWith({ displayName: 'Ana', hasPhoto: true }),
    );
    expect(mocks.updateStaffProfile).toHaveBeenCalledWith('token', {
      displayName: 'Ana',
      photo: 'data:image/jpeg;base64,AAAA',
    });
  });

  it('sends only what was missing, and stays when it could not be saved', async () => {
    mocks.updateStaffProfile.mockRejectedValue(new Error('no'));
    show({ displayName: 'Ana', hasPhoto: false });
    await choosePhoto();
    save();
    await screen.findByRole('alert');
    expect(mocks.updateStaffProfile).toHaveBeenCalledWith('token', {
      photo: 'data:image/jpeg;base64,AAAA',
    });
    expect(mocks.setProfile).not.toHaveBeenCalled();
    expect(screen.queryByText('the page')).toBeNull();
  });
});

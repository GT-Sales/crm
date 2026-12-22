import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { SecondStep } from './second-step';

const mfa = vi.hoisted(() => ({
  listFactors: vi.fn(),
  unenroll: vi.fn(),
  enroll: vi.fn(),
  challengeAndVerify: vi.fn(),
}));
vi.mock('../lib/supabase-auth', () => ({ getStaffAuth: () => ({ mfa }) }));

const onVerified = vi.fn();
async function enter(code: string) {
  fireEvent.change(await screen.findByLabelText('6-digit code from your app'), {
    target: { value: code },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
}

beforeEach(() => {
  vi.resetAllMocks();
});

describe('SecondStep', () => {
  it('sets up a new app once, dropping an unfinished setup first', async () => {
    mfa.listFactors.mockResolvedValue({
      data: { all: [{ id: 'old', factor_type: 'totp', status: 'unverified' }], totp: [] },
      error: null,
    });
    mfa.unenroll.mockResolvedValue({ error: null });
    mfa.enroll.mockResolvedValue({
      data: { id: 'new', totp: { qr_code: 'data:image/svg+xml;utf-8,qr', secret: 'KEY' } },
      error: null,
    });
    mfa.challengeAndVerify.mockResolvedValue({ data: { access_token: 'token-2' }, error: null });
    render(
      <StrictMode>
        <SecondStep onVerified={onVerified} />
      </StrictMode>,
    );
    expect(await screen.findByAltText('QR code for your authenticator app')).toBeTruthy();
    expect(screen.getByText('KEY')).toBeTruthy();
    expect(mfa.unenroll).toHaveBeenCalledExactlyOnceWith({ factorId: 'old' });
    expect(mfa.enroll).toHaveBeenCalledOnce();
    await enter('123456');
    await waitFor(() => expect(onVerified).toHaveBeenCalledExactlyOnceWith('token-2'));
    expect(mfa.challengeAndVerify).toHaveBeenCalledWith({ factorId: 'new', code: '123456' });
  });

  it('asks only for the code of an app already set up, and says when it is wrong', async () => {
    mfa.listFactors.mockResolvedValue({
      data: { all: [{ id: 'app' }], totp: [{ id: 'app' }] },
      error: null,
    });
    mfa.challengeAndVerify.mockResolvedValue({ data: null, error: new Error('invalid') });
    render(<SecondStep onVerified={onVerified} />);
    await enter('000000');
    expect((await screen.findByRole('alert')).textContent).toContain('did not work');
    expect(mfa.enroll).not.toHaveBeenCalled();
    expect(onVerified).not.toHaveBeenCalled();
  });
});

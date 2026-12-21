import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import CentralSettingsPage from './page';

const settings = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/api', () => ({ centralSettings: settings }));
vi.mock('../../../components/staff-session-provider', () => ({
  useStaffSession: () => ({ accessToken: 'staff' }),
}));
it('saves only shared report preferences with the revision read', async () => {
  settings
    .mockResolvedValueOnce({ days: 30, status: 'all', revision: 2 })
    .mockResolvedValueOnce({ days: 7, status: 'submitted', revision: 3 });
  render(<CentralSettingsPage />);
  fireEvent.click(await screen.findByLabelText('Last 7 days'));
  fireEvent.click(screen.getByLabelText('submitted'));
  fireEvent.click(screen.getByText('Save shared defaults'));
  await waitFor(() =>
    expect(settings).toHaveBeenLastCalledWith('staff', {
      operation: 'save',
      days: 7,
      status: 'submitted',
      revision: 2,
    }),
  );
});

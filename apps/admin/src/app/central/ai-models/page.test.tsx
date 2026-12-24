import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import CentralModels from './page';

const save = vi.hoisted(() => vi.fn());
const workspaces = [
  { id: 'a', name: 'North', roles: ['owner'] },
  { id: 'b', name: 'South', roles: ['owner'] },
  { id: 'c', name: 'East', roles: ['viewer'] },
];
vi.mock('../../../components/staff-session-provider', () => ({
  useStaffSession: () => ({ accessToken: 'token', workspaces: [] }),
}));
vi.mock('../../../components/central-sites', () => ({
  useCentralSites: () => ({ data: { workspaces } }),
}));
vi.mock('../../../lib/api', () => ({
  centralModels: async (_token: string, id: string) => ({
    saved:
      id === 'b'
        ? { defaultModel: 'old', allowedModels: [{ id: 'old', label: 'Old model' }] }
        : null,
    storage: true,
    assistant: { enabled: true, configuredModel: 'vendor/model' },
    catalogue: {
      available: true,
      models: [
        {
          id: 'vendor/model',
          name: 'One',
          vendor: 'Vendor',
          description: null,
          inputPricePerMillion: null,
          outputPricePerMillion: null,
        },
      ],
    },
    maxAllowed: 8,
  }),
  saveCentralModels: save,
  BackendError: class extends Error {},
}));
it('requires confirmation, skips nonowners and keeps only unsuccessful sites selected for retry', async () => {
  save
    .mockResolvedValueOnce({
      saved: { allowedModels: [{ id: 'vendor/model' }], defaultModel: 'vendor/model' },
    })
    .mockRejectedValueOnce(new Error());
  render(<CentralModels />);
  fireEvent.click(await screen.findByText('Select all eligible'));
  expect(screen.queryByText('East')).toBeNull();
  fireEvent.click(screen.getByText('Configure selected sites'));
  fireEvent.click(screen.getByText('Review changes'));
  expect(save).not.toHaveBeenCalled();
  expect(await screen.findByText('Removing Old model')).toBeTruthy();
  fireEvent.click(await screen.findByText('Apply to 2 sites'));
  await waitFor(() =>
    expect(screen.getByRole('status').textContent).toContain('Saved on 1 of 2 sites'),
  );
  expect(save).toHaveBeenCalledTimes(2);
  expect(save).toHaveBeenCalledWith('token', 'a', {
    defaultModel: 'vendor/model',
    allowedModels: ['vendor/model'],
  });
  expect(screen.getByLabelText('South')).toHaveProperty('checked', true);
  expect(screen.getByLabelText('North')).toHaveProperty('checked', false);
});

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import SalesPage from './page';

const fixtures = vi.hoisted(() => ({
  sales: vi.fn(),
  sites: [
    { id: '00000000-0000-4000-8000-000000000001', name: 'North' },
    { id: '00000000-0000-4000-8000-000000000002', name: 'East' },
  ],
}));
vi.mock('../../../lib/api', () => ({
  centralSales: fixtures.sales,
  centralSettings: async () => ({ days: 7, status: 'all', revision: 1 }),
}));
vi.mock('../../../components/central-sites', () => ({
  useCentralSites: () => ({ data: { workspaces: fixtures.sites } }),
}));
vi.mock('../../../components/staff-session-provider', () => ({
  useStaffSession: () => ({ accessToken: 'staff', workspaces: fixtures.sites }),
}));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
it('changes scope, hides stale totals and refuses an empty selection', async () => {
  const totals = { leads: 10, orders: 6, won: 4, sales: 3 };
  fixtures.sales.mockResolvedValue({
    totals,
    sites: [{ ...totals, workspaceId: fixtures.sites[0]?.id }],
  });
  render(<SalesPage />);
  await screen.findByRole('table');
  fireEvent.click(screen.getByText('Export CSV'));
  expect(fixtures.sales).toHaveBeenLastCalledWith(
    'staff',
    expect.objectContaining({ exportCsv: true }),
  );
  fireEvent.click(screen.getByLabelText('East'));
  fireEvent.change(screen.getByLabelText('Form status'), { target: { value: 'submitted' } });
  await waitFor(() =>
    expect(fixtures.sales).toHaveBeenLastCalledWith(
      'staff',
      expect.objectContaining({ status: 'submitted', workspaceIds: [fixtures.sites[0]?.id] }),
    ),
  );
  fireEvent.click(screen.getByLabelText('North'));
  expect(screen.queryByRole('table')).toBeNull();
  expect(screen.getByRole('alert')).toBeTruthy();
});

it('does not download a late CSV after leaving the report', async () => {
  const createObjectURL = vi.fn(() => 'blob:test');
  vi.stubGlobal(
    'URL',
    Object.assign(class extends URL {}, { createObjectURL, revokeObjectURL: vi.fn() }),
  );
  const totals = { leads: 1, orders: 1, won: 0, sales: 0 };
  let finish!: () => void;
  fixtures.sales.mockResolvedValueOnce({ totals, sites: [] }).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = () => resolve({ csv: 'old scope' });
      }),
  );
  const ui = render(<SalesPage />);
  fireEvent.click(await screen.findByText('Export CSV'));
  ui.unmount();
  await act(async () => finish());
  expect(createObjectURL).not.toHaveBeenCalled();
});

import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { LeadImportDialog } from './lead-import-dialog';

const api = vi.hoisted(() => ({
  previewLeadImport: vi.fn(),
  startLeadImport: vi.fn(),
  processLeadImport: vi.fn(),
  listLeadImports: vi.fn(),
  getLeadImport: vi.fn(),
}));
vi.mock('../../lib/api', () => ({
  leadImportClient: () => api,
  BackendError: class extends Error {},
}));
vi.mock('./import-workbook', () => ({
  openWorkbook: () => ({
    sheets: [{ path: 'leads', name: 'Leads' }],
    read: () =>
      [2, 3, 4].map((rowNumber) => ({
        rowNumber,
        firstName: 'Test',
        lastName: 'Example',
        phone: '403555010' + rowNumber,
      })),
  }),
}));
const workspace = '10000000-0000-4000-8000-000000000001';
const id = '20000000-0000-4000-8000-000000000002';
const summary = { total: 3, unique: 1, duplicateExisting: 1, duplicateInFile: 1, invalid: 0 };
const batch = {
  id,
  fileName: 'sample.xlsx',
  actorId: workspace,
  createdAt: '2026-12-01T00:00:00.000Z',
  counts: summary,
  processed: 2,
  imported: 0,
  status: 'pending',
};
const refresh = vi.fn();
function show() {
  render(
    <LeadImportDialog
      workspaceId={workspace}
      workspaceSlug="demo"
      members={[]}
      accessToken="test"
      refresh={refresh}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Import leads' }));
}
async function preview(unique: boolean) {
  api.previewLeadImport.mockResolvedValueOnce({
    counts: unique ? summary : { ...summary, duplicateExisting: 2, unique: 0 },
    rows: [
      { rowNumber: 2, status: unique ? 'unique' : 'duplicate_existing', messages: [] },
      { rowNumber: 3, status: 'duplicate_in_file', messages: ['Same phone in worksheet'] },
      { rowNumber: 4, status: 'duplicate_existing', messages: ['CRM match'] },
    ],
  });
  show();
  fireEvent.change(screen.getByLabelText('Excel file'), {
    target: {
      files: [{ name: 'sample.xlsx', size: 24, arrayBuffer: async () => new ArrayBuffer(1) }],
    },
  });
  await screen.findByText('sample.xlsx');
  fireEvent.click(screen.getByRole('button', { name: 'Review leads' }));
  await screen.findByText('CRM match');
}
describe('Owner lead import', () => {
  it('shows unique and duplicate counts, confirms explicitly and reflects a new CRM match during processing', async () => {
    api.startLeadImport.mockResolvedValueOnce({ batch });
    api.processLeadImport.mockResolvedValueOnce({
      batch: {
        ...batch,
        processed: 3,
        status: 'completed',
        counts: { ...summary, duplicateExisting: 2, unique: 0 },
      },
    });
    await preview(true);
    expect(api.startLeadImport).not.toHaveBeenCalled();
    expect(screen.getByText(/1 already in CRM · 1 repeated/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Show rows'), { target: { value: 'duplicates' } });
    expect(within(screen.getByRole('table')).getAllByRole('row')).toHaveLength(3);
    fireEvent.click(screen.getByRole('button', { name: 'Import 1 unique lead' }));
    await screen.findByText(/2 already in CRM · 1 repeated/);
    expect(api.processLeadImport).toHaveBeenCalledWith(workspace, id);
    expect(refresh).toHaveBeenCalled();
  });
  it('does not allow confirmation of an all-duplicate file', async () => {
    api.startLeadImport.mockClear();
    await preview(false);
    expect(screen.getByRole('button', { name: 'Import 0 unique leads' })).toHaveProperty(
      'disabled',
      true,
    );
    expect(api.startLeadImport).not.toHaveBeenCalled();
  });
  it('resumes an interrupted batch from history without starting another one', async () => {
    api.startLeadImport.mockClear();
    api.listLeadImports.mockResolvedValueOnce({ batches: [batch] });
    api.processLeadImport.mockResolvedValueOnce({
      batch: { ...batch, processed: 3, imported: 1, status: 'completed' },
    });
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Import history' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Resume import' }));
    const link = await screen.findByRole('link', { name: 'View leads' });
    expect(link.getAttribute('href')).toContain('importBatchId=' + id);
    expect(api.startLeadImport).not.toHaveBeenCalled();
  });
});

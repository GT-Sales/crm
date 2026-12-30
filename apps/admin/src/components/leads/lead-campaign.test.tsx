import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CampaignLead, LeadCampaignResponse } from '@gt-sales/contracts';

import { LeadCampaigns, useLeadCampaign } from './lead-campaign';

const WORKSPACE = '10000000-0000-4000-8000-000000000001';
const LEAD = '90000000-0000-4000-8000-000000000001';

const mocks = vi.hoisted(() => ({ getLeadCampaign: vi.fn(), pickLeadCampaign: vi.fn() }));
vi.mock('../../lib/api', () => ({
  ...mocks,
  BackendError: class extends Error {
    constructor(
      readonly code: string,
      readonly status?: number,
      readonly requestId?: string,
      readonly details?: Record<string, unknown>,
    ) {
      super(code);
    }
  },
}));

const choices = [
  { key: 'flow_aaaaaaaaaaaaaaaa', name: 'Didn’t answer' },
  { key: 'flow_bbbbbbbbbbbbbbbb', name: 'Offer' },
];
const active: CampaignLead = {
  id: '91000000-0000-4000-8000-000000000001',
  campaignKey: 'flow_aaaaaaaaaaaaaaaa',
  campaignName: 'Didn’t answer',
  leadId: LEAD,
  leadName: 'Sample Customer',
  leadStage: 'qualified',
  leadType: 'internet',
  status: 'active',
  source: 'staff',
  reason: null,
  emailsSent: 2,
  runStatus: 'waiting',
  nextAt: '2026-12-30T17:00:00.000Z',
  paused: false,
  startedAt: '2026-12-26T17:00:00.000Z',
  endedAt: null,
};
const answer = (patch: Partial<LeadCampaignResponse> = {}): LeadCampaignResponse => ({
  current: null,
  past: [],
  choices,
  canPick: true,
  requestId: 'req-1',
  ...patch,
});

function Lines() {
  const resource = useLeadCampaign('token', WORKSPACE, LEAD, 'stamp');
  return (
    <LeadCampaigns resource={resource} accessToken="token" workspaceId={WORKSPACE} leadId={LEAD} />
  );
}

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const offer: CampaignLead = {
  ...active,
  id: '91000000-0000-4000-8000-000000000002',
  campaignKey: 'flow_bbbbbbbbbbbbbbbb',
  campaignName: 'Offer',
  emailsSent: 0,
};

describe('the campaigns of a lead', () => {
  it('shows every campaign that runs, side by side', async () => {
    mocks.getLeadCampaign.mockResolvedValue(answer({ current: active, running: [active, offer] }));
    render(<Lines />);
    expect(await screen.findByText(/Didn’t answer: .*2 emails sent/)).toBeTruthy();
    expect(screen.getByText(/^Offer: /)).toBeTruthy();
  });

  it('asks before it stops the emails', async () => {
    mocks.getLeadCampaign.mockResolvedValue(answer({ current: active, running: [active, offer] }));
    mocks.pickLeadCampaign.mockResolvedValue(answer({ running: [] }));
    render(<Lines />);
    fireEvent.click(await screen.findByRole('button', { name: 'Stop these emails' }));
    const dialog = await screen.findByRole('dialog', { name: 'Stop these emails?' });
    expect(within(dialog).getByText(/“Didn’t answer” and “Offer”/)).toBeTruthy();
    expect(mocks.pickLeadCampaign).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Stop' }));
    await waitFor(() =>
      expect(mocks.pickLeadCampaign).toHaveBeenCalledWith('token', WORKSPACE, LEAD, null),
    );
    await waitFor(() => expect(screen.queryByRole('group', { name: 'Campaigns' })).toBeNull());
  });

  it('only reads for someone who may not change leads', async () => {
    mocks.getLeadCampaign.mockResolvedValue(
      answer({ current: active, running: [active], canPick: false }),
    );
    render(<Lines />);
    expect(await screen.findByText(/Didn’t answer/)).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('shows nothing on a lead that was never in one', async () => {
    mocks.getLeadCampaign.mockResolvedValue(answer({ running: [] }));
    const { container } = render(<Lines />);
    await waitFor(() => expect(mocks.getLeadCampaign).toHaveBeenCalled());
    expect(container.textContent).toBe('');
  });
});

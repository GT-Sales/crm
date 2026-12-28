import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CampaignLead, LeadCampaignResponse } from '@gt-sales/contracts';

import { LeadCampaignField, hasCampaigns, useLeadCampaign } from './lead-campaign';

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

function Field() {
  const resource = useLeadCampaign('token', WORKSPACE, LEAD, 'stamp');
  return (
    <LeadCampaignField
      resource={resource}
      accessToken="token"
      workspaceId={WORKSPACE}
      leadId={LEAD}
    />
  );
}

beforeEach(() => {
  mocks.getLeadCampaign.mockResolvedValue(answer());
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe('the Campaign field of a lead', () => {
  it('asks before it starts a campaign, then shows it', async () => {
    mocks.pickLeadCampaign.mockResolvedValue(answer({ current: active }));
    render(<Field />);
    const field = await screen.findByRole('combobox', { name: 'Campaign' });
    fireEvent.change(field, { target: { value: 'flow_aaaaaaaaaaaaaaaa' } });
    const dialog = await screen.findByRole('dialog', {
      name: 'Start “Didn’t answer” for this lead?',
    });
    expect(mocks.pickLeadCampaign).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Start' }));
    await waitFor(() =>
      expect(mocks.pickLeadCampaign).toHaveBeenCalledWith(
        'token',
        WORKSPACE,
        LEAD,
        'flow_aaaaaaaaaaaaaaaa',
      ),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByText(/2 emails sent/)).toBeTruthy();
  });

  it('changes nothing when the question is cancelled', async () => {
    mocks.getLeadCampaign.mockResolvedValue(answer({ current: active }));
    render(<Field />);
    const field = await screen.findByRole('combobox', { name: 'Campaign' });
    fireEvent.change(field, { target: { value: '' } });
    const dialog = await screen.findByRole('dialog', { name: 'Stop the campaign?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(mocks.pickLeadCampaign).not.toHaveBeenCalled();
    expect(screen.getByRole('combobox', { name: 'Campaign' })).toHaveProperty(
      'value',
      'flow_aaaaaaaaaaaaaaaa',
    );
  });

  it('only reads for someone who may not change leads', async () => {
    mocks.getLeadCampaign.mockResolvedValue(answer({ current: active, canPick: false }));
    render(<Field />);
    expect(await screen.findByText('Didn’t answer')).toBeTruthy();
    expect(screen.queryByRole('combobox')).toBeNull();
  });

  it('stays away from a lead with no campaign to pick', () => {
    expect(hasCampaigns(undefined)).toBe(false);
    expect(hasCampaigns(answer({ choices: [] }))).toBe(false);
    expect(hasCampaigns(answer())).toBe(true);
  });
});

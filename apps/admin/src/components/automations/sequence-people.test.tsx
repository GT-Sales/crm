import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_CAMPAIGN_RULES,
  DEFAULT_CAMPAIGN_SETTINGS,
  automationKeySchema,
  type CampaignListResponse,
} from '@gt-sales/contracts';

import { SequencePeople } from './sequence-people';

const WORKSPACE = '10000000-0000-4000-8000-000000000001';
const KEY = 'flow_abcdefghij012345';
const LEAD = '30000000-0000-4000-8000-000000000001';

const mocks = vi.hoisted(() => ({
  listCampaigns: vi.fn(),
  listCampaignLeads: vi.fn(),
  pickLeadCampaign: vi.fn(),
}));
vi.mock('../../lib/api', () => mocks);
vi.mock('../staff-session-provider', () => ({
  useStaffSession: () => ({
    accessToken: 'staff-token',
    workspaces: [{ id: WORKSPACE, slug: 'canadawide', roles: ['owner'] }],
  }),
}));

const summary: CampaignListResponse = {
  campaigns: [
    {
      key: automationKeySchema.parse(KEY),
      name: 'Winter offer',
      description: null,
      enabled: true,
      paused: false,
      activeVersion: 1,
      hasDraft: false,
      leadTypes: ['internet'],
      stages: null,
      triggerKind: 'tag_added',
      rules: DEFAULT_CAMPAIGN_RULES,
      emails: 3,
      counts: {
        scheduled: 0,
        active: 1,
        finished: 0,
        stopped: 0,
        replied: 1,
        emailsSent: 61,
      },
    },
  ],
  settings: DEFAULT_CAMPAIGN_SETTINGS,
  canManage: true,
  canPick: true,
  requestId: '70000000-0000-4000-8000-000000000001',
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.listCampaigns.mockResolvedValue(summary);
  mocks.listCampaignLeads.mockResolvedValue({
    leads: [
      {
        id: '40000000-0000-4000-8000-000000000001',
        campaignKey: KEY,
        campaignName: 'Winter offer',
        leadId: LEAD,
        leadName: 'Sam Sample',
        leadStage: 'qualified',
        leadType: 'internet',
        status: 'active',
        source: 'auto',
        reason: null,
        emailsSent: 1,
        runStatus: 'waiting',
        nextAt: null,
        paused: false,
        startedAt: '2026-12-28T12:00:00.000Z',
        endedAt: null,
      },
    ],
    total: 1,
  });
  mocks.pickLeadCampaign.mockResolvedValue({});
});

describe('SequencePeople', () => {
  it('lists who is in this sequence and takes a lead out of it', async () => {
    const onChanged = vi.fn();
    render(
      <SequencePeople
        workspaceSlug="canadawide"
        flowKey={automationKeySchema.parse(KEY)}
        catalog={undefined}
        onChanged={onChanged}
      />,
    );
    expect(await screen.findByRole('link', { name: 'Sam Sample' })).toBeTruthy();
    expect(screen.getByText('61 emails sent, 1 reply')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Take Sam Sample out' }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(mocks.pickLeadCampaign.mock.calls[0]).toEqual([
      'staff-token',
      WORKSPACE,
      LEAD,
      null,
      KEY,
    ]);
  });
});

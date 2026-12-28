import { render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_CAMPAIGN_RULES,
  DEFAULT_CAMPAIGN_SETTINGS,
  automationKeySchema,
  type CampaignListResponse,
  type CampaignSummary,
} from '@gt-sales/contracts';

import { CampaignsPage } from './campaigns-page';
import { leadCounts, leadCountsAnswer } from './lead-counts.fixture';

const WORKSPACE = '10000000-0000-4000-8000-000000000001';
const BUSY = 'flow_abcdefghij012345';
const CALM = 'flow_abcdefghij012346';

const mocks = vi.hoisted(() => {
  class FakeBackendError extends Error {
    constructor(readonly code: string) {
      super(code);
    }
  }
  return {
    FakeBackendError,
    listCampaigns: vi.fn(),
    listCampaignLeads: vi.fn(),
    getAutomationCatalog: vi.fn(),
    getAutomationLeadCounts: vi.fn(),
    pickLeadCampaign: vi.fn(),
    updateAutomation: vi.fn(),
  };
});
vi.mock('../../lib/api', () => ({ ...mocks, BackendError: mocks.FakeBackendError }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('./ask-ai-button', () => ({ AskAiButton: () => null }));
vi.mock('../staff-session-provider', () => ({
  useStaffSession: () => ({
    accessToken: 'staff-token',
    workspaces: [{ id: WORKSPACE, slug: 'canadawide', roles: ['owner'] }],
  }),
}));

const campaign = (
  key: string,
  name: string,
  counts: Partial<CampaignSummary['counts']>,
): CampaignSummary => ({
  key: automationKeySchema.parse(key),
  name,
  description: null,
  enabled: true,
  paused: false,
  activeVersion: 1,
  hasDraft: false,
  leadTypes: ['internet'],
  stages: null,
  triggerKind: 'campaign_picked',
  rules: DEFAULT_CAMPAIGN_RULES,
  emails: 3,
  counts: {
    scheduled: 0,
    active: 0,
    finished: 0,
    finishedNoEmail: 0,
    stopped: 0,
    switchedOff: 0,
    replied: 0,
    emailsSent: 0,
    ...counts,
  },
});

const answer: CampaignListResponse = {
  campaigns: [
    campaign(BUSY, 'Winter offer', {
      active: 24,
      scheduled: 40,
      finished: 8,
      finishedNoEmail: 2,
      stopped: 4,
      switchedOff: 3,
      emailsSent: 61,
    }),
    campaign(CALM, 'Didn’t answer', { active: 1 }),
  ],
  settings: DEFAULT_CAMPAIGN_SETTINGS,
  canManage: true,
  canPick: true,
  requestId: '70000000-0000-4000-8000-000000000001',
};

const cells = (name: string) => {
  const row = screen.getByRole('link', { name }).closest('tr');
  if (!row) throw new Error(`no row for ${name}`);
  return within(row)
    .getAllByRole('cell')
    .map((cell) => cell.textContent);
};

beforeEach(() => {
  for (const mock of Object.values(mocks)) if ('mockReset' in mock) mock.mockReset();
  mocks.listCampaigns.mockResolvedValue(answer);
  mocks.listCampaignLeads.mockResolvedValue({ leads: [], total: 0 });
  mocks.getAutomationCatalog.mockRejectedValue(new mocks.FakeBackendError('internal_error'));
});

describe('CampaignsPage', () => {
  it('compares the campaigns: leads in it now, today’s, and those of the last days', async () => {
    mocks.getAutomationLeadCounts.mockResolvedValue(
      leadCountsAnswer([
        leadCounts(BUSY, { inside: 24, lately: [10, 20, 6] }),
        leadCounts(CALM, { inside: 1, lately: [1, 0] }),
      ]),
    );
    render(<CampaignsPage workspaceSlug="canadawide" />);
    await screen.findByRole('columnheader', { name: 'Came in today' });
    expect(cells('Winter offer').slice(1, 6)).toEqual([
      '2440 starting later',
      '6',
      '36',
      '82 got no email',
      '43 by turning it off',
    ]);
    expect(cells('Didn’t answer').slice(1, 6)).toEqual(['1', '0', '1', '0', '0']);
    expect(screen.getByText(/Days follow Toronto time/)).toBeTruthy();
  });

  it('still lists them when the counts by day cannot be read', async () => {
    mocks.getAutomationLeadCounts.mockRejectedValue(new mocks.FakeBackendError('not_found'));
    render(<CampaignsPage workspaceSlug="canadawide" />);
    await screen.findByRole('link', { name: 'Winter offer' });
    await waitFor(() => expect(mocks.getAutomationLeadCounts).toHaveBeenCalled());
    expect(screen.queryByRole('columnheader', { name: 'Came in today' })).toBeNull();
    expect(cells('Winter offer')[1]).toBe('2440 starting later');
  });
});

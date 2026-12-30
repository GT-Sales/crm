import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_CAMPAIGN_RULES,
  DEFAULT_CAMPAIGN_SETTINGS,
  automationKeySchema,
  campaignListResponseSchema,
} from '@gt-sales/contracts';

import { CampaignsPage } from './campaigns-page';

const WORKSPACE = '10000000-0000-4000-8000-000000000001';
const KEY = 'flow_abcdefghij012345';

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

const answer = (state: { enabled: boolean; paused: boolean; active: number }) =>
  campaignListResponseSchema.parse({
    campaigns: [
      {
        key: automationKeySchema.parse(KEY),
        name: 'Winter offer',
        description: null,
        enabled: state.enabled,
        paused: state.paused,
        activeVersion: 1,
        hasDraft: false,
        leadTypes: ['internet'],
        stages: null,
        triggerKind: 'campaign_picked',
        rules: DEFAULT_CAMPAIGN_RULES,
        emails: 3,
        counts: {
          scheduled: 0,
          active: state.active,
          finished: 0,
          stopped: 0,
          replied: 0,
          emailsSent: 0,
        },
      },
    ],
    settings: DEFAULT_CAMPAIGN_SETTINGS,
    canManage: true,
    canPick: true,
    requestId: '20000000-0000-4000-8000-000000000001',
  });
const shows = (enabled: boolean, paused: boolean, active: number) =>
  mocks.listCampaigns.mockResolvedValue(answer({ enabled, paused, active }));
const sent = () => mocks.updateAutomation.mock.calls.map((args) => args[3]);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.listCampaignLeads.mockResolvedValue({ leads: [], total: 0, requestId: 'req_test' });
  mocks.getAutomationCatalog.mockRejectedValue(new Error('not needed here'));
  mocks.getAutomationLeadCounts.mockRejectedValue(new Error('not needed here'));
  mocks.updateAutomation.mockResolvedValue({});
});

describe('pausing a campaign from the list', () => {
  it('says how many leads turning it off takes out, and pauses instead', async () => {
    shows(true, false, 24);
    render(<CampaignsPage workspaceSlug="canadawide" />);
    fireEvent.click(await screen.findByRole('switch', { name: 'Winter offer' }));
    const dialog = await screen.findByRole('dialog', { name: 'Pause it, or turn it off?' });
    expect(dialog.textContent).toContain('takes the 24 leads in it out for good');
    expect(sent()).toEqual([]);
    shows(true, true, 24);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Pause' }));
    expect(await screen.findByText('Paused')).toBeTruthy();
    expect(sent()).toEqual([{ enabled: true, paused: true }]);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('starts a paused one again with one press', async () => {
    shows(true, true, 24);
    render(<CampaignsPage workspaceSlug="canadawide" />);
    const again = await screen.findByRole('button', { name: 'Start Winter offer again' });
    shows(true, false, 24);
    fireEvent.click(again);
    expect(await screen.findByRole('button', { name: 'Pause Winter offer' })).toBeTruthy();
    expect(sent()).toEqual([{ enabled: true, paused: false }]);
  });

  it('turns an empty one off without asking', async () => {
    shows(true, false, 0);
    render(<CampaignsPage workspaceSlug="canadawide" />);
    fireEvent.click(await screen.findByRole('switch', { name: 'Winter offer' }));
    await waitFor(() => expect(sent()).toEqual([{ enabled: false }]));
  });
});

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  automationKeySchema,
  offerCampaign,
  flowDefinitionSchema,
  type FlowListItem,
} from '@gt-sales/contracts';

import { SiteAutomations } from './automations-list';
import { leadCounts, leadCountsAnswer } from './lead-counts.fixture';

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
    listAutomations: vi.fn(),
    getAutomationCatalog: vi.fn(),
    getAutomationLeadCounts: vi.fn(),
    updateAutomation: vi.fn(),
  };
});
vi.mock('../../lib/api', () => ({ ...mocks, BackendError: mocks.FakeBackendError }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('../staff-session-provider', () => ({
  useStaffSession: () => ({
    accessToken: 'staff-token',
    workspaces: [{ id: WORKSPACE, slug: 'canadawide', roles: ['owner'] }],
  }),
}));

const draft = offerCampaign({ leadTypes: ['internet'] });
const outline = flowDefinitionSchema.parse({
  ...draft,
  steps: [{ id: 's_offer', kind: 'write_email', subject: 'Offer', body: 'Hi' }],
});
const sequence = (enabled: boolean, paused: boolean): FlowListItem => ({
  key: automationKeySchema.parse(KEY),
  origin: 'custom',
  name: 'Winter offer',
  description: null,
  enabled,
  archived: false,
  paused,
  trigger: outline.trigger,
  outline,
  activeVersion: 1,
  hasDraft: false,
  lastRunAt: null,
  runCount: 0,
  needsAttention: null,
});
const shows = (enabled: boolean, paused: boolean, inside: number) => {
  mocks.listAutomations.mockResolvedValue({
    automations: [sequence(enabled, paused)],
    nextBefore: null,
    warnings: [],
    canManage: true,
    hasSender: true,
    limit: 50,
    requestId: 'req_test',
  });
  mocks.getAutomationLeadCounts.mockResolvedValue(
    leadCountsAnswer([leadCounts(KEY, { inside, lately: [inside] })]),
  );
  mocks.updateAutomation.mockResolvedValue({ automation: sequence(enabled, paused) });
};
const sent = () => mocks.updateAutomation.mock.calls.map((args) => args[3]);
const open = () => render(<SiteAutomations workspaceSlug="canadawide" />);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getAutomationCatalog.mockRejectedValue(new Error('not needed here'));
});

describe('an email sequence in the automations list', () => {
  it('is labelled, beside the other automations', async () => {
    shows(false, false, 0);
    open();
    expect(await screen.findByRole('link', { name: 'Winter offer' })).toBeTruthy();
    expect(screen.getByText('Email sequence')).toBeTruthy();
  });

  it('says how many leads turning it off takes out, and pauses instead', async () => {
    shows(true, false, 24);
    open();
    expect(await screen.findByText(/in it now/)).toBeTruthy();
    fireEvent.click(screen.getByRole('switch', { name: 'Winter offer' }));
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
    open();
    const again = await screen.findByRole('button', { name: 'Start Winter offer again' });
    shows(true, false, 24);
    fireEvent.click(again);
    expect(await screen.findByRole('button', { name: 'Pause Winter offer' })).toBeTruthy();
    expect(sent()).toEqual([{ enabled: true, paused: false }]);
  });

  it('asks before turning off when the counts cannot be read', async () => {
    shows(true, false, 0);
    mocks.getAutomationLeadCounts.mockRejectedValue(new mocks.FakeBackendError('not_found'));
    open();
    fireEvent.click(await screen.findByRole('switch', { name: 'Winter offer' }));
    const dialog = await screen.findByRole('dialog', { name: 'Pause it, or turn it off?' });
    expect(dialog.textContent).toContain('takes every lead in it out for good');
    expect(sent()).toEqual([]);
  });

  it('turns an empty one off without asking', async () => {
    shows(true, false, 0);
    open();
    // The empty counts have arrived.
    await screen.findByRole('switch', { name: 'Winter offer' });
    await waitFor(() => expect(mocks.getAutomationLeadCounts).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 0));
    fireEvent.click(screen.getByRole('switch', { name: 'Winter offer' }));
    await waitFor(() => expect(sent()).toEqual([{ enabled: false }]));
  });
});

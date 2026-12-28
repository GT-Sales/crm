import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BUILT_IN_AUTOMATION_KEYS,
  builtInFlowDefinition,
  builtInFlowName,
  type FlowListResponse,
  leadTypeCatalog,
  type FlowCatalogResponse,
  type FlowListItem,
} from '@gt-sales/contracts';

import { leadCounts, leadCountsAnswer } from './lead-counts.fixture';
import { SiteAutomations } from './automations-list';

const WORKSPACE = '10000000-0000-4000-8000-000000000001';
const CUSTOM = 'flow_abcdefghij012345';
const ARCHIVED = 'flow_archivedflow0001';
const DISPATCHED = builtInFlowName('sim_order_dispatched');

const mocks = vi.hoisted(() => {
  class FakeBackendError extends Error {
    constructor(readonly code: string) {
      super(code);
    }
  }
  return {
    FakeBackendError,
    roles: ['owner'],
    listAutomations: vi.fn(),
    updateAutomation: vi.fn(),
    createAutomation: vi.fn(),
    restoreAutomation: vi.fn(),
    getAutomationCatalog: vi.fn(),
    getAutomationLeadCounts: vi.fn(),
    saveAutomationDraft: vi.fn(),
    push: vi.fn(),
  };
});

vi.mock('../../lib/api', () => ({ ...mocks, BackendError: mocks.FakeBackendError }));

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mocks.push }) }));

vi.mock('../staff-session-provider', () => ({
  useStaffSession: () => ({
    accessToken: 'staff-token',
    workspaces: [{ id: WORKSPACE, slug: 'canadawide', roles: mocks.roles }],
  }),
}));

const catalog: FlowCatalogResponse = {
  leadTypes: Object.entries(leadTypeCatalog).map(([key, { label, stages }]) => ({
    key,
    label,
    stages: stages.map((stage) => ({ key: stage.key, label: stage.label })),
  })),
  templates: [],
  members: [],
  plans: [],
  properties: [],
  taskVariables: [],
  requestId: 'req_test',
};

function builtIn(
  key: (typeof BUILT_IN_AUTOMATION_KEYS)[number],
  overrides: Partial<FlowListItem> = {},
): FlowListItem {
  const outline = builtInFlowDefinition(key);
  return {
    key,
    origin: 'builtin',
    name: builtInFlowName(key),
    description: null,
    enabled: false,
    archived: false,
    paused: false,
    trigger: outline.trigger,
    outline,
    activeVersion: 1,
    hasDraft: false,
    lastRunAt: null,
    runCount: 0,
    needsAttention: null,
    ...overrides,
  };
}

const custom = (overrides: Partial<FlowListItem> = {}): FlowListItem => ({
  key: CUSTOM,
  origin: 'custom',
  name: 'Verified follow-up',
  description: null,
  enabled: false,
  archived: false,
  paused: false,
  trigger: null,
  activeVersion: null,
  hasDraft: true,
  lastRunAt: null,
  runCount: 0,
  needsAttention: null,
  ...overrides,
});

function answer(overrides: Partial<FlowListResponse> = {}): FlowListResponse {
  return {
    automations: [
      ...BUILT_IN_AUTOMATION_KEYS.map((key) =>
        builtIn(key, {
          ...(key === 'sim_order_dispatched'
            ? { needsAttention: { path: 'trigger.stage', code: 'stage_unavailable', ref: 'paid' } }
            : {}),
          ...(key === 'sim_order_activated' ? { hasDraft: true } : {}),
        }),
      ),
      custom(),
    ],
    nextBefore: null,
    warnings: [
      {
        event: { kind: 'stage_entered', leadType: 'sim_order', stage: 'delivered' },
        flows: [
          { key: 'sim_order_dispatched', name: DISPATCHED },
          { key: CUSTOM, name: 'Verified follow-up' },
        ],
        message: `Customers get 2 emails when a SIM order moves to Delivered: ${DISPATCHED}, Verified follow-up.`,
      },
    ],
    canManage: true,
    hasSender: true,
    limit: 50,
    requestId: 'req_test',
    ...overrides,
  };
}

const page = () => screen.findByRole('button', { name: /^New automation/ });
const row = (name: string) => {
  const item = screen.getByRole('link', { name }).closest('li');
  if (!item) throw new Error(`no row for ${name}`);
  return item;
};
const toggle = (name: string) => screen.getByRole('switch', { name });
const open = () => render(<SiteAutomations workspaceSlug="canadawide" />);

beforeEach(() => {
  for (const mock of Object.values(mocks)) {
    if (typeof mock === 'function' && 'mockReset' in mock) mock.mockReset();
  }
  mocks.roles = ['owner'];
  mocks.listAutomations.mockResolvedValue(answer());
  mocks.getAutomationCatalog.mockResolvedValue(catalog);
  mocks.getAutomationLeadCounts.mockRejectedValue(new mocks.FakeBackendError('not_found'));
});

describe('SiteAutomations', () => {
  it('says how many leads are in each automation, and how many came in each day', async () => {
    mocks.getAutomationLeadCounts.mockResolvedValue(
      leadCountsAnswer([leadCounts(CUSTOM, { inside: 35, lately: [10, 20, 5] })]),
    );
    open();
    await page();
    await waitFor(() =>
      expect(row('Verified follow-up').textContent).toContain('35 leads in it now'),
    );
    const text = row('Verified follow-up').textContent ?? '';
    expect(text).toContain('5 came in today');
    expect(text).toContain('35 in 14 days');
    expect(
      within(row('Verified follow-up'))
        .getByRole('img', { name: /^Leads that came in each day/ })
        .getAttribute('aria-label'),
    ).toContain('0, 10, 20, 5');
    // One nobody came into says nothing.
    expect(screen.getAllByText(/in it now/)).toHaveLength(1);
  });

  it('lists the automations without the counts when they cannot be read', async () => {
    open();
    await page();
    expect(screen.getByRole('link', { name: 'Verified follow-up' })).toBeTruthy();
    expect(screen.queryByText(/came in today/)).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('lists each automation as a sentence, the team’s own apart from the ready-made', async () => {
    open();
    await page();
    const own = within(screen.getByRole('region', { name: 'Made by your team' }));
    expect(own.getAllByRole('listitem')).toHaveLength(1);
    expect(own.getByRole('link', { name: 'Verified follow-up' }).getAttribute('href')).toBe(
      `/w/canadawide/automations/${CUSTOM}`,
    );
    expect(row('Order received email').textContent).toContain(
      'When a SIM order, an internet lead or a mobility order comes in',
    );
    expect(row('Order received email').textContent).toContain(
      'Send the customer the Order received email',
    );
    expect(screen.getByText(/more than one automation emails the customer/)).toBeTruthy();
  });

  it('marks only what needs something', async () => {
    open();
    await page();
    expect(
      within(row('Order dispatched email')).getByText(
        'Needs attention: uses a status that does not fit this lead type (paid)',
      ),
    ).toBeTruthy();
    expect(within(row('SIM activated email')).getByText('Changes not live yet')).toBeTruthy();
    expect(within(row('Verified follow-up')).getByText('Not finished')).toBeTruthy();
    expect(row('Order cancelled email').textContent).not.toMatch(/Needs attention|Not /);
  });

  it('folds away ready-made emails for leads this website never gets', async () => {
    mocks.getAutomationCatalog.mockResolvedValue({
      ...catalog,
      leadTypes: catalog.leadTypes.map((type) => ({ ...type, used: type.key === 'sim_order' })),
    });
    open();
    await page();
    const fold = await screen.findByRole('button', { name: 'Not used on this website (1)' });
    expect(screen.queryByRole('link', { name: 'Mobility activated email' })).toBeNull();
    fireEvent.click(fold);
    expect(screen.getByRole('link', { name: 'Mobility activated email' })).toBeTruthy();
  });

  it('searches what a person reads, filters by on and off, and shows all again', async () => {
    open();
    await page();
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search automations' }), {
      target: { value: 'moves to cancelled' },
    });
    expect(screen.getAllByRole('switch')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'On' }));
    expect(screen.getByText('No automation matches')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Show all' }));
    expect(screen.getAllByRole('switch')).toHaveLength(6);
  });

  it('asks before an email starts going to customers, then turns it on', async () => {
    mocks.updateAutomation.mockResolvedValue({
      automation: builtIn('order_received', { enabled: true }),
    });
    open();
    await page();
    fireEvent.click(toggle('Order received email'));
    const dialog = await screen.findByRole('dialog', { name: 'This will email customers' });
    expect(dialog.textContent).toContain('customers would get it twice');
    expect(mocks.updateAutomation).not.toHaveBeenCalled();
    mocks.listAutomations.mockResolvedValue(
      answer({ automations: [builtIn('order_received', { enabled: true }), custom()] }),
    );
    fireEvent.click(within(dialog).getByRole('button', { name: 'Turn on' }));
    await waitFor(() =>
      expect(mocks.updateAutomation).toHaveBeenCalledWith(
        'staff-token',
        WORKSPACE,
        'order_received',
        { enabled: true },
      ),
    );
    // Read again: the overlap warnings follow what is on.
    await waitFor(() => expect(mocks.listAutomations).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(toggle('Order received email').getAttribute('aria-checked')).toBe('true'),
    );
  });

  it('turns off at once, and stays on when that fails', async () => {
    mocks.listAutomations.mockResolvedValue(
      answer({ automations: [builtIn('order_received', { enabled: true })], warnings: [] }),
    );
    mocks.updateAutomation.mockRejectedValue(new mocks.FakeBackendError('internal_error'));
    open();
    await page();
    fireEvent.click(toggle('Order received email'));
    expect((await screen.findByRole('alert')).textContent).toContain('The CRM had a problem');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(toggle('Order received email').getAttribute('aria-checked')).toBe('true');
  });

  it('says that changes not live yet are left out when it is turned on from here', async () => {
    open();
    await page();
    fireEvent.click(toggle('SIM activated email'));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('Turning it on here leaves them out.');
    expect(
      within(dialog).getByRole('link', { name: 'Look at the changes first' }).getAttribute('href'),
    ).toBe('/w/canadawide/automations/sim_order_activated');
  });

  it('offers to finish one that was never live, instead of a switch that cannot work', async () => {
    open();
    await page();
    const own = within(row('Verified follow-up'));
    expect(own.queryByRole('switch')).toBeNull();
    expect(
      own.getByRole('link', { name: 'Finish setting up Verified follow-up' }).getAttribute('href'),
    ).toBe(`/w/canadawide/automations/${CUSTOM}`);
  });

  it('is only shown to a member who cannot manage it', async () => {
    mocks.listAutomations.mockResolvedValue(answer({ canManage: false }));
    open();
    expect(await screen.findByText(/^You can look, but not change these\./)).toBeTruthy();
    for (const control of screen.getAllByRole('switch')) {
      expect(control).toHaveProperty('disabled', true);
    }
    expect(screen.queryByRole('button', { name: /^New automation/ })).toBeNull();
    expect(screen.queryByRole('link', { name: /^Finish setting up/ })).toBeNull();
  });

  it('starts a new one from an idea, already filled in, and opens it', async () => {
    mocks.createAutomation.mockResolvedValue({
      automation: custom({ key: 'flow_newflow000000001' }),
      revision: 1,
    });
    mocks.saveAutomationDraft.mockResolvedValue({});
    open();
    fireEvent.click(await page());
    const dialog = await screen.findByRole('dialog', { name: 'What do you want to happen?' });
    fireEvent.click(
      within(dialog).getByRole('button', { name: /^Email the team about new leads/ }),
    );
    await waitFor(() =>
      expect(mocks.push).toHaveBeenCalledWith('/w/canadawide/automations/flow_newflow000000001'),
    );
    expect(mocks.createAutomation.mock.calls[0]?.[2]).toMatchObject({
      name: 'Email the team about new leads',
    });
    expect(JSON.stringify(mocks.saveAutomationDraft.mock.calls[0]?.[3])).toContain('notify_staff');
  });

  it('starts an empty one', async () => {
    mocks.createAutomation.mockResolvedValue({
      automation: custom({ key: 'flow_newflow000000001' }),
      revision: 1,
    });
    open();
    fireEvent.click(await page());
    fireEvent.click(await screen.findByRole('button', { name: 'Start from scratch' }));
    await waitFor(() => expect(mocks.push).toHaveBeenCalled());
    expect(mocks.saveAutomationDraft).not.toHaveBeenCalled();
  });

  it('says why a new one was refused at the limit', async () => {
    mocks.createAutomation.mockRejectedValue(
      new mocks.FakeBackendError('automation_limit_reached'),
    );
    open();
    fireEvent.click(await page());
    fireEvent.click(await screen.findByRole('button', { name: 'Start from scratch' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/50 automations/);
    expect(mocks.push).not.toHaveBeenCalled();
  });

  it('opens the archived ones and restores one', async () => {
    mocks.listAutomations.mockImplementation(
      async (_token: string, _workspace: string, query?: { archived?: string }) =>
        query?.archived === '1'
          ? answer({
              automations: [custom({ key: ARCHIVED, name: 'Old one', archived: true })],
              warnings: [],
            })
          : answer(),
    );
    mocks.restoreAutomation.mockResolvedValue({});
    open();
    await page();
    const fold = screen.getByRole('button', { name: 'Archived' });
    expect(fold.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(fold);
    expect(fold.getAttribute('aria-expanded')).toBe('true');
    const archived = await screen.findByRole('list', { name: 'Archived automations' });
    expect(mocks.listAutomations).toHaveBeenCalledWith('staff-token', WORKSPACE, { archived: '1' });
    fireEvent.click(within(archived).getByRole('button', { name: 'Restore Old one' }));
    await waitFor(() =>
      expect(mocks.restoreAutomation).toHaveBeenCalledWith('staff-token', WORKSPACE, ARCHIVED),
    );
  });

  it('retries the same archived page without dropping already loaded rows', async () => {
    let failNext = true;
    mocks.listAutomations.mockImplementation(
      async (
        _token: string,
        _workspace: string,
        query?: { archived?: string; before?: string },
      ) => {
        if (!query?.archived) return answer();
        if (!query.before)
          return answer({
            automations: [custom({ key: ARCHIVED, name: 'Old one', archived: true })],
            nextBefore: ARCHIVED,
          });
        if (failNext) {
          failNext = false;
          throw new Error('offline');
        }
        return answer({ automations: [], nextBefore: null });
      },
    );
    open();
    await page();
    fireEvent.click(screen.getByRole('button', { name: 'Archived' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Show more' }));
    const retry = await screen.findByRole('button', { name: 'Try again' });
    expect(screen.getByText('Old one')).toBeTruthy();
    fireEvent.click(retry);
    await waitFor(() =>
      expect(mocks.listAutomations).toHaveBeenLastCalledWith('staff-token', WORKSPACE, {
        archived: '1',
        before: ARCHIVED,
      }),
    );
    expect(screen.getByText('Old one')).toBeTruthy();
  });

  it('links the hiring emails to their text, for owners only', async () => {
    const { unmount } = open();
    await page();
    const hiring = within(screen.getByRole('region', { name: 'Hiring emails' }));
    expect(hiring.getAllByText('Always on')).toHaveLength(2);
    expect(hiring.getByRole('link', { name: 'Application rejected' }).getAttribute('href')).toBe(
      '/w/canadawide/settings/email?template=application_rejected',
    );
    unmount();
    mocks.roles = ['orders'];
    open();
    await page();
    expect(screen.queryByRole('region', { name: 'Hiring emails' })).toBeNull();
  });

  it('says when email cannot be sent yet, and a load error with Try again', async () => {
    mocks.listAutomations.mockResolvedValueOnce(answer({ hasSender: false, warnings: [] }));
    const { unmount } = open();
    expect(await screen.findByText(/Emails can’t be sent yet\./)).toBeTruthy();
    expect(
      screen.getByRole('link', { name: 'Set up the sender address' }).getAttribute('href'),
    ).toBe('/w/canadawide/settings/email');
    unmount();

    mocks.listAutomations.mockRejectedValueOnce(new mocks.FakeBackendError('internal_error'));
    open();
    expect((await screen.findByRole('alert')).textContent).toContain(
      "couldn't load the automations",
    );
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await page()).toBeTruthy();
  });
});

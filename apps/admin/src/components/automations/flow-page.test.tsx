import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { leadCounts, leadCountsAnswer } from './lead-counts.fixture';
import type {
  FlowCatalogResponse,
  FlowDefinition,
  FlowDraft,
  FlowDetailResponse,
  FlowRun,
  FlowSummary,
} from '@gt-sales/contracts';

import { FlowPage, NEEDS_LEADS_FOR_ACTIVATION } from './flow-page';

const WORKSPACE = '10000000-0000-4000-8000-000000000001';
const FLOW = 'flow_abcdefghij012345';
const STUDENT = '40000000-0000-4000-8000-000000000001';

const mocks = vi.hoisted(() => {
  class FakeBackendError extends Error {
    constructor(readonly code: string) {
      super(code);
    }
  }
  const initialRoles: string[] = ['owner'];
  return {
    FakeBackendError,
    roles: initialRoles,
    getAutomation: vi.fn(),
    getAutomationCatalog: vi.fn(),
    getAutomationRun: vi.fn(),
    getAutomationStats: vi.fn(),
    getAutomationLeadCounts: vi.fn(),
    listAutomationRuns: vi.fn(),
    listAutomations: vi.fn(),
    updateAutomation: vi.fn(),
    saveAutomationDraft: vi.fn(),
    discardAutomationDraft: vi.fn(),
    activateAutomation: vi.fn(),
    resetAutomation: vi.fn(),
    getAutomationVersion: vi.fn(),
    archiveAutomation: vi.fn(),
    restoreAutomation: vi.fn(),
    testAutomation: vi.fn(),
    updateAutomationDetails: vi.fn(),
    listEmailTemplates: vi.fn(),
    createEmailTemplate: vi.fn(),
    updateEmailTemplate: vi.fn(),
    previewEmailTemplate: vi.fn(),
    sendTestEmail: vi.fn(),
    listAutomationConnections: vi.fn(),
    saveAutomationConnection: vi.fn(),
    archiveAutomationConnection: vi.fn(),
    testAutomationConnection: vi.fn(),
  };
});

const navigation = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: navigation.push, replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/w/canadawide/automations',
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock('../../lib/api', () => ({ ...mocks, BackendError: mocks.FakeBackendError }));

vi.mock('../staff-session-provider', () => ({
  useStaffSession: () => ({
    accessToken: 'staff-token',
    email: 'owner@example.com',
    workspaces: [{ id: WORKSPACE, slug: 'canadawide', roles: mocks.roles }],
  }),
}));

const definition: FlowDefinition = {
  schemaVersion: 1,
  trigger: {
    kind: 'stage_entered',
    leadType: 'sim_order',
    stage: 'verified',
    when: { match: 'all', items: [{ kind: 'plan', op: 'in', planIds: [STUDENT] }] },
  },
  steps: [
    {
      id: 's_if',
      kind: 'if_else',
      condition: { match: 'all', items: [{ kind: 'plan', op: 'in', planIds: [STUDENT] }] },
      then: [
        {
          id: 's_task',
          kind: 'create_task',
          title: 'Call {first name} about {order number}',
          dueInDays: 1,
          assignee: { kind: 'lead_assignee' },
        },
      ],
      else: [
        { id: 's_wait', kind: 'wait', for: { amount: 2, unit: 'days' } },
        { id: 's_mail', kind: 'send_email', template: 'activated' },
      ],
    },
  ],
};

const summary = (overrides: Partial<FlowSummary> = {}): FlowSummary => ({
  key: FLOW,
  origin: 'custom',
  name: 'Verified follow-up',
  description: null,
  enabled: false,
  archived: false,
  paused: false,
  trigger: definition.trigger,
  activeVersion: 1,
  hasDraft: true,
  lastRunAt: null,
  runCount: 2,
  needsAttention: null,
  ...overrides,
});

const detail = (overrides: Partial<FlowDetailResponse> = {}): FlowDetailResponse => ({
  automation: summary(),
  revision: 3,
  draft: { version: 2, definition, issues: [] },
  active: { version: 1, definition },
  versions: [
    { version: 1, status: 'active', activatedAt: '2026-10-31T00:00:00.000Z', activatedBy: null },
  ],
  canManage: true,
  requestId: 'req_test',
  ...overrides,
});

const catalog: FlowCatalogResponse = {
  leadTypes: [
    {
      key: 'sim_order',
      label: 'SIM order',
      stages: [
        { key: 'pending', label: 'Pending' },
        { key: 'verified', label: 'Verified' },
      ],
    },
  ],
  templates: [{ key: 'activated', name: 'Activated', builtIn: true, archived: false, fillIns: [] }],
  members: [],
  plans: [{ id: STUDENT, name: 'Student', leadType: 'sim_order', active: true }],
  properties: [
    {
      key: 'custom_size',
      label: 'Size',
      kind: 'text',
      leadTypes: ['sim_order'],
      condition: true,
      update: true,
      taskVariable: true,
      emailVariable: true,
    },
  ],
  taskVariables: ['first name', 'order number'],
  requestId: 'req_test',
};

const run = (overrides: Partial<FlowRun>): FlowRun => ({
  id: '50000000-0000-4000-8000-000000000001',
  leadId: '30000000-0000-4000-8000-000000000001',
  leadName: 'Nadia Khan',
  status: 'completed',
  reason: null,
  detail: null,
  triggerKind: 'stage_entered',
  version: 1,
  startedAt: '2026-11-01T12:00:00.000Z',
  finishedAt: null,
  resumeAt: null,
  legacy: false,
  steps: [],
  ...overrides,
});

beforeEach(() => {
  mocks.roles = ['owner'];
  for (const mock of [
    mocks.getAutomation,
    mocks.getAutomationCatalog,
    mocks.getAutomationRun,
    mocks.getAutomationStats,
    mocks.getAutomationLeadCounts,
    mocks.listAutomationRuns,
    mocks.listAutomations,
    mocks.updateAutomation,
    mocks.saveAutomationDraft,
    mocks.discardAutomationDraft,
    mocks.activateAutomation,
    mocks.resetAutomation,
    mocks.getAutomationVersion,
    mocks.archiveAutomation,
    mocks.restoreAutomation,
    mocks.testAutomation,
    mocks.updateAutomationDetails,
    mocks.listEmailTemplates,
    mocks.createEmailTemplate,
    mocks.updateEmailTemplate,
    mocks.previewEmailTemplate,
    mocks.sendTestEmail,
    mocks.listAutomationConnections,
    mocks.saveAutomationConnection,
    mocks.archiveAutomationConnection,
    mocks.testAutomationConnection,
  ]) {
    mock.mockReset();
  }
  mocks.getAutomation.mockResolvedValue(detail());
  mocks.getAutomationCatalog.mockResolvedValue(catalog);
  mocks.getAutomationStats.mockRejectedValue(new mocks.FakeBackendError('not_found'));
  mocks.getAutomationLeadCounts.mockRejectedValue(new mocks.FakeBackendError('not_found'));
  mocks.listAutomations.mockResolvedValue({
    automations: [summary()],
    nextBefore: null,
    warnings: [],
    canManage: true,
    hasSender: true,
    limit: 50,
    requestId: 'req_test',
  });
  mocks.listAutomationRuns.mockResolvedValue({
    runs: [
      run({
        status: 'waiting',
        resumeAt: '2026-11-03T19:00:00.000Z',
        steps: [
          {
            stepId: 's_if',
            stepKind: 'if_else',
            outcome: 'done',
            branch: 'no',
            reason: null,
            detail: null,
            at: '2026-11-01T12:00:00.000Z',
          },
          {
            stepId: 's_wait',
            stepKind: 'wait',
            outcome: 'waiting',
            branch: null,
            reason: null,
            detail: null,
            at: '2026-11-01T12:00:00.000Z',
          },
        ],
      }),
      run({
        id: '50000000-0000-4000-8000-000000000002',
        status: 'skipped',
        reason: 'template_unavailable',
        detail: 'tpl_gonegonegonegone1',
      }),
      run({ id: '50000000-0000-4000-8000-000000000003', legacy: true, version: null }),
    ],
    nextBefore: null,
    requestId: 'req_test',
  });
});

function deferred<T>() {
  let resolve: (value: T) => void = () => {
    throw new Error('Promise not initialized');
  };
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const LIVE = { draft: null, automation: summary({ hasDraft: false }) };
const status = () => screen.findByRole('region', { name: 'Status' });
const steps = () => screen.findByRole('list', { name: 'What this automation does' });
const open = (key: string = FLOW) => render(<FlowPage workspaceSlug="canadawide" flowKey={key} />);

async function openTaskTitle() {
  fireEvent.click(await screen.findByRole('button', { name: /^Create a task/ }));
  return screen.findByRole('textbox', { name: 'What needs to be done?' });
}

/** The save answers with what it was sent, one revision on. */
function echoSaves() {
  mocks.saveAutomationDraft.mockImplementation(
    async (
      _token: string,
      _ws: string,
      _key: string,
      body: { definition: FlowDraft; expectedRevision: number },
    ) =>
      detail({
        revision: body.expectedRevision + 1,
        draft: { version: 2, definition: body.definition, issues: [] },
      }),
  );
}

async function menu(item: string) {
  fireEvent.keyDown(await screen.findByRole('button', { name: 'More' }), { key: 'Enter' });
  fireEvent.click(await screen.findByRole('menuitem', { name: item }));
}

describe('its leads', () => {
  const counted = () =>
    mocks.getAutomationLeadCounts.mockResolvedValue(
      leadCountsAnswer([
        leadCounts(FLOW, {
          inside: 24,
          startingLater: 40,
          lately: [10, 20, 5],
          outcomes: { inside: 24, finished: 6, nothingDone: 2, switchedOff: 3 },
        }),
      ]),
    );

  it('shows those in it now, today’s, each day’s, and how they ended', async () => {
    counted();
    open();
    const leads = await screen.findByRole('region', { name: 'Leads' });
    const text = leads.textContent ?? '';
    expect(text).toContain('In it now24and 40 starting later');
    expect(text).toContain('Came in today5');
    expect(text).toContain('In 14 days35');
    const days = within(leads).getAllByRole('listitem');
    expect(days).toHaveLength(14);
    expect(days.at(-2)?.textContent).toContain('Dec 27: 20 leads');
    expect(days.at(-1)?.textContent).toContain('Today: 5 leads');
    expect(text).toContain('24 still in it');
    expect(text).toContain('2 finished, but nothing was sent or done');
    expect(text).toContain('3 taken out when it was turned off');
    expect(text).not.toContain('stopped by an error');
    expect(text).toContain('Days follow Toronto time.');
  });

  it('reads them again after it is turned off', async () => {
    counted();
    mocks.getAutomation.mockResolvedValue(
      detail({
        draft: null,
        automation: summary({ enabled: true, hasDraft: false }),
      }),
    );
    mocks.updateAutomation.mockResolvedValue({
      automation: summary({ enabled: false, hasDraft: false }),
    });
    open();
    await screen.findByRole('region', { name: 'Leads' });
    expect(mocks.getAutomationLeadCounts).toHaveBeenCalledTimes(1);
    fireEvent.click(within(await status()).getByRole('button', { name: 'Turn off' }));
    await waitFor(() => expect(mocks.getAutomationLeadCounts).toHaveBeenCalledTimes(2));
  });

  it('says on a phone, too, how many leads wait at a step', async () => {
    mocks.getAutomationStats.mockResolvedValue({
      started: 9,
      steps: [{ stepId: 's_wait', done: 2, waiting: 7, missed: 0 }],
      requestId: 'req_test',
    });
    open();
    const list = await steps();
    await waitFor(() => expect(list.textContent).toContain('9 started'));
    expect(within(list).getByRole('button', { name: /^Wait/ }).textContent).toContain(
      '7 waiting now · 2 passed',
    );
  });
});

describe('reading it', () => {
  it('reads from top to bottom, with both answers of a check', async () => {
    open();
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Verified follow-up' }),
    ).toBeTruthy();
    const list = await steps();
    const text = list.textContent ?? '';
    let at = 0;
    for (const words of [
      'When a SIM order moves to Verified',
      'Only when the plan is Student',
      'Check if the plan is Student',
      'If yes',
      'Create the task “Call {first name} about {order number}” due in 1 day for the lead’s owner',
      'If no',
      'Wait 2 days',
      'Send the customer the Activated email',
    ]) {
      const found = text.indexOf(words, at);
      expect(found, words).toBeGreaterThanOrEqual(0);
      at = found + words.length;
    }
    expect(within(list).getByRole('region', { name: 'If yes' })).toBeTruthy();
    expect(within(list).getByRole('region', { name: 'If no' })).toBeTruthy();
  });

  it('is only shown to a member who cannot manage it, saying why', async () => {
    mocks.getAutomation.mockResolvedValue(detail({ canManage: false }));
    open();
    expect(within(await status()).getByText(/^You can look, but not change these\./)).toBeTruthy();
    expect(within(await status()).queryByRole('button')).toBeNull();
    expect(within(await steps()).queryByRole('button')).toBeNull();
    expect(screen.queryByRole('button', { name: 'More' })).toBeNull();
  });

  it('says so when the live version can no longer be read', async () => {
    mocks.getAutomation.mockResolvedValue(
      detail({
        automation: summary({
          hasDraft: false,
          trigger: null,
          needsAttention: { path: 'definition', code: 'definition_invalid', ref: 'definition' },
        }),
        active: { version: 1, definition: null },
        draft: null,
      }),
    );
    open();
    expect(
      await screen.findByText('This automation can no longer be read, so it cannot run.'),
    ).toBeTruthy();
  });

  it('says why it could not be loaded, with Try again', async () => {
    mocks.getAutomation.mockRejectedValueOnce(new mocks.FakeBackendError('automation_not_found'));
    open();
    expect((await screen.findByRole('alert')).textContent).toBe(
      'This automation no longer exists. Go back to Automations and pick another one.',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Verified follow-up' }),
    ).toBeTruthy();
  });

  it('shows when it ran on the History tab, and what each step did', async () => {
    open();
    const tab = await screen.findByRole('tab', { name: 'Steps' });
    fireEvent.keyDown(tab, { key: 'ArrowRight' });
    const history = await screen.findByRole('list', { name: 'History' });
    const items = within(history).getAllByRole('listitem');
    expect(items[0]?.textContent).toContain('Waiting until 3 Nov 14:00');
    expect(items[1]?.textContent).toContain('Skipped: uses an email that no longer exists');
    expect(items[2]?.textContent).toContain('Completed');
    mocks.getAutomationRun.mockRejectedValue(new mocks.FakeBackendError('internal_error'));
    fireEvent.click(within(history).getByRole('button', { name: 'What it did for Nadia Khan' }));
    const outcomes = await within(history).findByRole('list', { name: 'Steps for Nadia Khan' });
    expect(within(outcomes).getByText('The answer was no')).toBeTruthy();
    expect(within(outcomes).getByText('Waiting')).toBeTruthy();
  });
});

describe('turning it on', () => {
  it('asks first when customers get email, naming the email, then starts it', async () => {
    mocks.getAutomation.mockResolvedValue(detail(LIVE));
    mocks.updateAutomation.mockResolvedValue({
      automation: summary({ enabled: true, hasDraft: false }),
    });
    open();
    expect(within(await status()).getByText('It does nothing until you turn it on.')).toBeTruthy();
    fireEvent.click(within(await status()).getByRole('button', { name: 'Turn on' }));
    const dialog = await screen.findByRole('dialog', { name: 'This will email customers' });
    expect(dialog.textContent).toContain('The email a customer can get: Activated');
    expect(mocks.updateAutomation).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Turn on' }));
    expect(await within(await status()).findByText('It runs by itself.')).toBeTruthy();
    expect(mocks.updateAutomation.mock.calls[0]?.[3]).toMatchObject({ enabled: true });
    expect(mocks.activateAutomation).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('offers a pause before a campaign with leads in it is turned off', async () => {
    const series: FlowDefinition = {
      ...definition,
      campaign: { stopOnReply: true, stopOnStatusChange: true, goalStages: [], allowAgain: false },
    };
    const on = { enabled: true, hasDraft: false };
    mocks.getAutomation.mockResolvedValue(
      detail({ automation: summary(on), draft: null, active: { version: 1, definition: series } }),
    );
    mocks.updateAutomation.mockResolvedValueOnce({ automation: summary({ ...on, paused: true }) });
    open();
    fireEvent.click(within(await status()).getByRole('button', { name: 'Turn off' }));
    const dialog = await screen.findByRole('dialog', { name: 'Pause it, or turn it off?' });
    expect(dialog.textContent).toContain('takes every lead in it out for good');
    expect(mocks.updateAutomation).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Pause' }));
    expect(await within(await status()).findByText('Paused')).toBeTruthy();
    expect(mocks.updateAutomation.mock.calls[0]?.[3]).toMatchObject({
      enabled: true,
      paused: true,
    });
    mocks.updateAutomation.mockResolvedValueOnce({ automation: summary(on) });
    fireEvent.click(within(await status()).getByRole('button', { name: 'Start again' }));
    expect(await within(await status()).findByText('It runs by itself.')).toBeTruthy();
    expect(mocks.updateAutomation.mock.calls[1]?.[3]).toMatchObject({
      enabled: true,
      paused: false,
    });
  });

  it('makes a never-live automation live and turns it on with one press', async () => {
    const quiet: FlowDefinition = {
      ...definition,
      steps: [{ id: 's_n', kind: 'notify_staff', toAssignee: true, actorIds: [], note: '' }],
    };
    mocks.getAutomation.mockResolvedValue(
      detail({
        automation: summary({ activeVersion: null }),
        active: null,
        draft: { version: 1, definition: quiet, issues: [] },
      }),
    );
    const live = { hasDraft: false, activeVersion: 1 };
    mocks.activateAutomation.mockResolvedValue(
      detail({
        automation: summary(live),
        revision: 4,
        draft: null,
        active: { version: 1, definition: quiet },
      }),
    );
    mocks.updateAutomation.mockResolvedValue({ automation: summary({ ...live, enabled: true }) });
    open();
    expect(within(await status()).getByText('Everything is filled in.')).toBeTruthy();
    fireEvent.click(within(await status()).getByRole('button', { name: 'Turn on' }));
    expect(await within(await status()).findByText('It runs by itself.')).toBeTruthy();
    expect(mocks.activateAutomation).toHaveBeenCalledWith('staff-token', WORKSPACE, FLOW, {
      expectedRevision: 3,
    });
    expect(mocks.updateAutomation).toHaveBeenCalledWith('staff-token', WORKSPACE, FLOW, {
      enabled: true,
      expectedRevision: 4,
    });
  });

  it('sends a team email to people without a login, with the details only when ticked', async () => {
    const quiet: FlowDefinition = {
      ...definition,
      steps: [{ id: 's_n', kind: 'notify_staff', toAssignee: false, actorIds: [], note: '' }],
    };
    mocks.getAutomation.mockResolvedValue(
      detail({
        automation: summary({ activeVersion: null }),
        active: null,
        draft: { version: 1, definition: quiet, issues: [] },
      }),
    );
    open();
    const field = await screen.findByLabelText<HTMLInputElement>('Anyone else? (optional)');
    fireEvent.change(field, { target: { value: 'Desk@partner.example, sam@' } });
    fireEvent.blur(field);
    // The good one is kept, the other is named and stays to be corrected.
    expect(screen.getByText('“sam@” is not an email address.')).toBeTruthy();
    expect(field.value).toBe('Desk@partner.example, sam@');
    fireEvent.click(screen.getByLabelText(/^Include everything the customer submitted/));
    expect(
      screen.getByRole('button', { name: /Email the lead’s details to desk@partner.example/ }),
    ).toBeTruthy();
    await waitFor(() => {
      expect(JSON.stringify(mocks.saveAutomationDraft.mock.calls.at(-1)?.[3])).toContain(
        '"emails":["desk@partner.example"],"includeDetails":true',
      );
    });
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(field.value).toBe('');
  });

  it('says it is not on when making it live worked and turning it on did not', async () => {
    mocks.activateAutomation.mockResolvedValue(
      detail({ ...LIVE, revision: 4, active: { version: 2, definition } }),
    );
    mocks.updateAutomation.mockRejectedValue(new mocks.FakeBackendError('internal_error'));
    open();
    fireEvent.click(within(await status()).getByRole('button', { name: 'Turn on' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Turn on' }));
    expect((await within(dialog).findByRole('alert')).textContent).toContain('turn it on');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(
      await within(await status()).findByText('It does nothing until you turn it on.'),
    ).toBeTruthy();
  });

  it('keeps the live version running until changes are made live', async () => {
    mocks.getAutomation.mockResolvedValue(detail({ automation: summary({ enabled: true }) }));
    mocks.activateAutomation.mockResolvedValue(
      detail({
        automation: summary({ enabled: true, hasDraft: false }),
        revision: 4,
        draft: null,
      }),
    );
    open();
    expect(
      within(await status()).getByText(
        'It keeps running as before until you make your changes live.',
      ),
    ).toBeTruthy();
    fireEvent.click(within(await status()).getByRole('button', { name: 'Make changes live' }));
    expect(await within(await status()).findByText('It runs by itself.')).toBeTruthy();
    expect(mocks.updateAutomation).not.toHaveBeenCalled();
  });

  it('needs a role that works leads to make lead changes live, and says so', async () => {
    mocks.roles = ['orders'];
    open();
    const button = within(await status()).getByRole('button', { name: 'Turn on' });
    expect(button).toHaveProperty('disabled', true);
    expect(within(await status()).getByText(NEEDS_LEADS_FOR_ACTIVATION)).toBeTruthy();
  });

  it('offers to make it live again when the person behind it has left', async () => {
    mocks.getAutomation.mockResolvedValue(
      detail({
        draft: null,
        automation: summary({
          enabled: true,
          hasDraft: false,
          needsAttention: { path: 'definition', code: 'activator_unavailable', ref: 'x' },
        }),
      }),
    );
    echoSaves();
    mocks.activateAutomation.mockResolvedValue(
      detail({
        draft: null,
        revision: 5,
        automation: summary({ enabled: true, hasDraft: false }),
      }),
    );
    open();
    fireEvent.click(within(await status()).getByRole('button', { name: 'Make it live again' }));
    expect(await within(await status()).findByText('It runs by itself.')).toBeTruthy();
    expect(mocks.saveAutomationDraft).toHaveBeenCalledTimes(1);
    expect(mocks.activateAutomation.mock.calls[0]?.[3]).toEqual({ expectedRevision: 4 });
  });
});

describe('setting it up', () => {
  const empty = () =>
    detail({
      automation: summary({ name: 'New automation', activeVersion: null, trigger: null }),
      active: null,
      draft: { version: 1, definition: { schemaVersion: 1, trigger: null, steps: [] }, issues: [] },
    });

  it('opens on the start, then asks for a step, then can be turned on', async () => {
    mocks.getAutomation.mockResolvedValue(empty());
    echoSaves();
    open();
    expect(within(await status()).getByText('One thing still needs you.')).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: /^A new lead or order comes in/ }));
    // The start is complete; only a step is missing, and its card is not blamed.
    expect(within(await status()).getByText('Now add a step: what should it do?')).toBeTruthy();
    expect(within(await steps()).queryByText('Something here is not filled in yet.')).toBeNull();
    fireEvent.click(within(await status()).getByRole('button', { name: 'Add a step' }));
    fireEvent.click(await screen.findByRole('button', { name: /^Wait.*Hours or days/ }));
    expect(within(await status()).getByText('Everything is filled in.')).toBeTruthy();
    expect(within(await status()).getByRole('button', { name: 'Turn on' })).toBeTruthy();
  });

  it('opens the first card that still needs something', async () => {
    const draft = structuredClone(definition);
    mocks.getAutomation.mockResolvedValue(
      detail({
        draft: {
          version: 2,
          definition: { ...draft, steps: [{ id: 's_m', kind: 'send_email', template: null }] },
          issues: [],
        },
      }),
    );
    open();
    fireEvent.click(within(await status()).getByRole('button', { name: 'Show me' }));
    expect(await screen.findByRole('combobox', { name: 'Which email?' })).toBeTruthy();
  });

  describe('the email a step sends', () => {
    const emailStep = (template: 'activated' | null) =>
      detail({
        draft: {
          version: 2,
          definition: {
            ...structuredClone(definition),
            steps: [{ id: 's_m', kind: 'send_email', template }],
          },
          issues: [],
        },
      });
    const followUp = {
      key: 'tpl_abcdefghij012345',
      name: 'Still interested?',
      subject: 'Still interested, {first name}?',
      body: 'Hi {first name}, can we help?',
      version: 1,
      updatedAt: null,
      updatedBy: null,
      archived: false,
      usedBy: [],
    };

    beforeEach(() => {
      echoSaves();
      mocks.previewEmailTemplate.mockResolvedValue({
        subject: 'Still interested, Nadia?',
        html: '<p>Hi</p>',
        text: 'Hi',
        requestId: 'req_test',
      });
    });

    it('is written in the automation, and chosen once it is saved', async () => {
      mocks.getAutomation.mockResolvedValue(emailStep(null));
      mocks.createEmailTemplate.mockResolvedValue({ template: followUp, requestId: 'req_test' });
      open();
      fireEvent.click(within(await status()).getByRole('button', { name: 'Show me' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Write a new email' }));
      const dialog = await screen.findByRole('dialog', { name: 'Write a new email' });

      fireEvent.click(within(dialog).getByRole('button', { name: 'Save and use this email' }));
      expect(within(dialog).getByText('Write what you want to tell the customer.')).toBeTruthy();
      expect(mocks.createEmailTemplate).not.toHaveBeenCalled();

      const type = (name: string, value: string) =>
        fireEvent.change(within(dialog).getByRole('textbox', { name }), { target: { value } });
      type('Name', followUp.name);
      type('Subject', followUp.subject);
      type('Message', 'Hi {first name}, can we help?');
      fireEvent.change(within(dialog).getByRole('combobox', { name: 'Add a detail' }), {
        target: { value: 'prop:custom_size' },
      });
      mocks.getAutomationCatalog.mockResolvedValue({
        ...catalog,
        templates: [
          ...catalog.templates,
          {
            key: followUp.key,
            name: followUp.name,
            builtIn: false,
            archived: false,
            fillIns: ['first name'],
          },
        ],
      });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Save and use this email' }));

      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(mocks.createEmailTemplate).toHaveBeenCalledWith('staff-token', WORKSPACE, {
        name: followUp.name,
        subject: followUp.subject,
        body: 'Hi {first name}, can we help?{prop:custom_size}',
      });
      const chosen = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Which email?' });
      expect(chosen.value).toBe(followUp.key);
      expect(chosen.selectedOptions[0]?.textContent).toBe(followUp.name);
      await waitFor(
        () =>
          expect(JSON.stringify(mocks.saveAutomationDraft.mock.calls.at(-1)?.[3])).toContain(
            `"template":"${followUp.key}"`,
          ),
        { timeout: 2000 },
      );
    });

    it('keeps the dialog and the words when the save is refused', async () => {
      mocks.getAutomation.mockResolvedValue(emailStep(null));
      mocks.createEmailTemplate.mockRejectedValue(
        new mocks.FakeBackendError('email_template_limit_reached'),
      );
      open();
      fireEvent.click(within(await status()).getByRole('button', { name: 'Show me' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Write a new email' }));
      const dialog = await screen.findByRole('dialog');
      for (const name of ['Name', 'Subject', 'Message']) {
        fireEvent.change(within(dialog).getByRole('textbox', { name }), {
          target: { value: `My ${name}` },
        });
      }
      fireEvent.click(within(dialog).getByRole('button', { name: 'Save and use this email' }));
      expect((await within(dialog).findByRole('alert')).textContent).toContain(
        'Archive one before adding another',
      );
      expect(within(dialog).getByRole('textbox', { name: 'Message' })).toHaveProperty(
        'value',
        'My Message',
      );
    });

    it('is changed in place, saying the change counts right away', async () => {
      mocks.getAutomation.mockResolvedValue(emailStep('activated'));
      mocks.listEmailTemplates.mockResolvedValue({
        templates: [{ ...followUp, key: 'activated', name: 'Activated', version: 4 }],
        nextBefore: null,
        requestId: 'req_test',
      });
      mocks.updateEmailTemplate.mockResolvedValue({ template: followUp, requestId: 'req_test' });
      open();
      fireEvent.click(await screen.findByRole('button', { name: /^Send a saved email/ }));
      fireEvent.click(await screen.findByRole('button', { name: 'See or change this email' }));
      const dialog = await screen.findByRole('dialog', { name: 'Activated' });
      expect(dialog.textContent).toContain('right away, everywhere it is used');
      fireEvent.change(await within(dialog).findByRole('textbox', { name: 'Subject' }), {
        target: { value: 'You are live' },
      });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
      expect(await within(dialog).findByText('Saved.')).toBeTruthy();
      expect(mocks.updateEmailTemplate).toHaveBeenCalledWith(
        'staff-token',
        WORKSPACE,
        'activated',
        {
          expectedVersion: 4,
          subject: 'You are live',
          body: followUp.body,
        },
      );
    });
  });

  describe('sending a lead to another app', () => {
    const APP = '50000000-0000-4000-8000-000000000001';
    const ROUTINE = 'https://api.anthropic.com/v1/claude_code/routines/trig_01ABC/fire';
    const connection = {
      id: APP,
      name: 'Claude',
      format: 'claude_routine',
      url: ROUTINE,
      auth: 'bearer',
      headerName: null,
      hasSecret: true,
      lastSentAt: null,
      lastErrorCode: null,
      lastErrorAt: null,
    };
    const choice = { id: APP, name: 'Claude', format: 'claude_routine', lastErrorCode: null };
    const sendStep = (connectionId: string | null) =>
      detail({
        draft: {
          version: 2,
          definition: {
            ...structuredClone(definition),
            steps: [{ id: 's_send', kind: 'send_data', connectionId, note: '' }],
          },
          issues: [],
        },
      });
    const openStep = async () => {
      open();
      fireEvent.click(await screen.findByRole('button', { name: /^Send to another app/ }));
    };
    const lastSaved = () => JSON.stringify(mocks.saveAutomationDraft.mock.calls.at(-1)?.[3]);

    beforeEach(() => {
      echoSaves();
      mocks.getAutomationCatalog.mockResolvedValue({ ...catalog, connections: [choice] });
      mocks.listAutomationConnections.mockResolvedValue({
        connections: [connection],
        requestId: 'req_test',
      });
    });

    it('connects Claude inside the automation, uses it, and can test it', async () => {
      mocks.getAutomation.mockResolvedValue(sendStep(null));
      mocks.getAutomationCatalog.mockResolvedValueOnce({ ...catalog, connections: [] });
      mocks.saveAutomationConnection.mockResolvedValue({ connection, requestId: 'req_test' });
      open();
      fireEvent.click(within(await status()).getByRole('button', { name: 'Show me' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Connect an app' }));
      const dialog = await screen.findByRole('dialog', { name: 'Connect an app' });
      fireEvent.click(within(dialog).getByRole('button', { name: /^Claude/ }));
      const type = (label: string, value: string) =>
        fireEvent.change(within(dialog).getByLabelText(label), { target: { value } });
      type('Web address', 'https://claude.ai/code/routines');
      fireEvent.click(within(dialog).getByRole('button', { name: 'Connect' }));
      expect(within(dialog).getByText(/ends with \/fire/)).toBeTruthy();
      expect(within(dialog).getByText('Paste the token.')).toBeTruthy();
      expect(mocks.saveAutomationConnection).not.toHaveBeenCalled();

      type('Web address', ROUTINE);
      type('Token', 'sk-test');
      fireEvent.click(within(dialog).getByRole('button', { name: 'Connect' }));
      const test = await screen.findByRole('button', { name: 'Send a test' });
      expect(mocks.saveAutomationConnection).toHaveBeenCalledWith('staff-token', WORKSPACE, null, {
        name: 'Claude',
        format: 'claude_routine',
        url: ROUTINE,
        auth: 'bearer',
        headerName: null,
        secret: 'sk-test',
      });
      expect(within(dialog).getByLabelText<HTMLInputElement>('Token').value).toBe('');
      expect(dialog.textContent).toContain('starts your routine for real');

      mocks.testAutomationConnection.mockResolvedValueOnce({
        delivered: false,
        errorCode: 'http_401',
        requestId: 'req_test',
      });
      fireEvent.click(test);
      expect((await within(dialog).findByRole('alert')).textContent).toContain('refused the key');
      mocks.testAutomationConnection.mockResolvedValueOnce({
        delivered: true,
        errorCode: null,
        requestId: 'req_test',
      });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Send a test' }));
      expect((await within(dialog).findByRole('status')).textContent).toContain('It arrived');

      fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
      expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Which app?' }).value).toBe(
        APP,
      );
      expect(screen.getByLabelText('What should Claude do with it?')).toBeTruthy();
      await waitFor(() => expect(lastSaved()).toContain(`"connectionId":"${APP}"`), {
        timeout: 2000,
      });
    });

    it('sends everything, or only the details chosen', async () => {
      mocks.getAutomation.mockResolvedValue(sendStep(APP));
      await openStep();
      const what = screen.getByRole('combobox', { name: 'What should it send?' });
      fireEvent.change(what, { target: { value: 'some' } });
      fireEvent.click(screen.getByRole('checkbox', { name: 'Phone' }));
      await waitFor(() => expect(lastSaved()).toContain('"fields":["name","email"]'), {
        timeout: 2000,
      });
      fireEvent.change(what, { target: { value: 'all' } });
      await waitFor(() => expect(lastSaved()).not.toContain('"fields"'), { timeout: 2000 });
      expect(screen.getByText('The SIN and date of birth are never sent.')).toBeTruthy();
    });

    it('says when the last send did not arrive', async () => {
      mocks.getAutomation.mockResolvedValue(sendStep(APP));
      mocks.getAutomationCatalog.mockResolvedValue({
        ...catalog,
        connections: [{ ...choice, lastErrorCode: 'http_404' }],
      });
      await openStep();
      expect(screen.getByText(/did not arrive/).textContent).toContain('Check the address');
    });

    it('removes an app only after asking, and the step asks for another', async () => {
      mocks.getAutomation.mockResolvedValue(sendStep(APP));
      mocks.archiveAutomationConnection.mockResolvedValue({
        archived: true,
        requestId: 'req_test',
      });
      await openStep();
      fireEvent.click(screen.getByRole('button', { name: 'Test or change this app' }));
      const dialog = await screen.findByRole('dialog', { name: 'Claude' });
      fireEvent.click(await within(dialog).findByRole('button', { name: 'Remove' }));
      expect(mocks.archiveAutomationConnection).not.toHaveBeenCalled();
      mocks.getAutomationCatalog.mockResolvedValue({ ...catalog, connections: [] });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Yes, remove it' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(mocks.archiveAutomationConnection).toHaveBeenCalledWith('staff-token', WORKSPACE, APP);
      await waitFor(() => expect(lastSaved()).toContain('"connectionId":null'), { timeout: 2000 });
    });

    it('says so where the CRM cannot keep an app’s key', async () => {
      mocks.getAutomation.mockResolvedValue(sendStep(null));
      mocks.getAutomationCatalog.mockResolvedValue({ ...catalog, connections: null });
      await openStep();
      expect(screen.getByText(/not set up on this CRM yet/)).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Connect an app' })).toBeNull();
    });
  });

  it('shows what the site refused on the step it is about', async () => {
    mocks.getAutomation.mockResolvedValue(
      detail({
        draft: {
          version: 2,
          definition,
          issues: [
            { path: 'steps.0.else.1.template', code: 'template_unavailable', ref: 'activated' },
          ],
        },
      }),
    );
    open();
    const card = await screen.findByRole('button', { name: /^Send a saved email/ });
    expect(card.textContent).toContain('Uses an email that no longer exists');
    expect(within(await status()).getByText(/One thing still needs you/)).toBeTruthy();
  });

  it('adds a detail from the lead to a task, saves by itself, and undoes and redoes', async () => {
    echoSaves();
    open();
    const title = await openTaskTitle();
    fireEvent.change(screen.getByRole('combobox', { name: /Add a detail/ }), {
      target: { value: 'prop:custom_size' },
    });
    const changed = 'Call {first name} about {order number}{prop:custom_size}';
    expect(title).toHaveProperty('value', changed);
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(title).toHaveProperty('value', 'Call {first name} about {order number}');
    fireEvent.click(screen.getByRole('button', { name: 'Redo' }));
    expect(title).toHaveProperty('value', changed);
    expect(await screen.findByText('Saved', undefined, { timeout: 2000 })).toBeTruthy();
    expect(mocks.saveAutomationDraft).toHaveBeenCalledTimes(1);
    expect(mocks.saveAutomationDraft.mock.calls[0]?.[3]).toMatchObject({ expectedRevision: 3 });
  });

  it('holds a save the backend would refuse, and saves once it is right', async () => {
    echoSaves();
    open();
    fireEvent.click(await screen.findByRole('button', { name: /^Starts/ }));
    fireEvent.change(await screen.findByRole('combobox', { name: /what to check/ }), {
      target: { value: 'property:custom_size' },
    });
    const value = await screen.findByRole('textbox', { name: /value/ });
    fireEvent.change(value, { target: { value: 'x'.repeat(5000) } });
    expect(await screen.findByText('Not saved yet')).toBeTruthy();
    await act(() => new Promise((resolve) => setTimeout(resolve, 700)));
    expect(mocks.saveAutomationDraft).not.toHaveBeenCalled();
    fireEvent.change(value, { target: { value: 'L' } });
    await waitFor(() => expect(mocks.saveAutomationDraft).toHaveBeenCalledTimes(1), {
      timeout: 2000,
    });
  });

  it('closes a card on Escape and gives the focus back to it', async () => {
    open();
    const title = await openTaskTitle();
    fireEvent.keyDown(title, { key: 'Escape' });
    expect(screen.queryByRole('textbox', { name: 'What needs to be done?' })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Create a task/ }));
  });
});

describe('saving', () => {
  it('keeps edits made during a save and sends them with the returned revision', async () => {
    const first = deferred<FlowDetailResponse>();
    let firstDefinition: FlowDraft = definition;
    echoSaves();
    mocks.saveAutomationDraft.mockImplementationOnce(
      (_token: string, _ws: string, _key: string, body: { definition: FlowDraft }) => {
        firstDefinition = body.definition;
        return first.promise;
      },
    );
    open();
    const title = await openTaskTitle();
    fireEvent.change(title, { target: { value: 'First edit' } });
    await waitFor(() => expect(mocks.saveAutomationDraft).toHaveBeenCalledTimes(1), {
      timeout: 2000,
    });
    fireEvent.change(title, { target: { value: 'Second edit' } });
    // Let the delay pass while the first request is still open.
    await act(() => new Promise((resolve) => setTimeout(resolve, 650)));
    expect(mocks.saveAutomationDraft).toHaveBeenCalledTimes(1);
    await act(async () => {
      first.resolve(
        detail({ revision: 4, draft: { version: 2, definition: firstDefinition, issues: [] } }),
      );
    });
    await waitFor(() => expect(mocks.saveAutomationDraft).toHaveBeenCalledTimes(2));
    expect(mocks.saveAutomationDraft.mock.calls[1]?.[3]).toMatchObject({ expectedRevision: 4 });
    expect(title).toHaveProperty('value', 'Second edit');
    expect(await screen.findByText('Saved')).toBeTruthy();
  });

  it('waits for an open save before discarding the changes', async () => {
    const saving = deferred<FlowDetailResponse>();
    mocks.saveAutomationDraft.mockReturnValue(saving.promise);
    mocks.discardAutomationDraft.mockResolvedValue(detail({ ...LIVE, revision: 5 }));
    open();
    const title = await openTaskTitle();
    fireEvent.change(title, { target: { value: 'Discard this edit' } });
    await waitFor(() => expect(mocks.saveAutomationDraft).toHaveBeenCalledTimes(1), {
      timeout: 2000,
    });
    fireEvent.click(within(await status()).getByRole('button', { name: 'Discard changes' }));
    expect(mocks.discardAutomationDraft).not.toHaveBeenCalled();
    await act(async () => saving.resolve(detail({ revision: 4 })));
    await waitFor(() => expect(mocks.discardAutomationDraft).toHaveBeenCalledTimes(1));
    expect(
      await within(await status()).findByText('It does nothing until you turn it on.'),
    ).toBeTruthy();
  });

  it('offers Reload when someone else changed it, keeps the edits, and can still turn it off', async () => {
    mocks.getAutomation.mockResolvedValue(detail({ automation: summary({ enabled: true }) }));
    mocks.saveAutomationDraft.mockRejectedValue(new mocks.FakeBackendError('revision_conflict'));
    mocks.updateAutomation.mockResolvedValue({ automation: summary({ enabled: false }) });
    open();
    const title = await openTaskTitle();
    fireEvent.change(title, { target: { value: 'My unsaved edit' } });
    expect(await screen.findByRole('button', { name: 'Reload' }, { timeout: 2000 })).toBeTruthy();
    fireEvent.click(within(await status()).getByRole('button', { name: 'Turn off' }));
    await waitFor(() =>
      expect(mocks.updateAutomation).toHaveBeenCalledWith('staff-token', WORKSPACE, FLOW, {
        enabled: false,
      }),
    );
    expect(await screen.findByRole('textbox', { name: 'What needs to be done?' })).toHaveProperty(
      'value',
      'My unsaved edit',
    );
  });

  it('saves an edit still waiting when the page is left, and guards a reload (UI-3)', async () => {
    echoSaves();
    const { unmount } = open();
    const title = await openTaskTitle();
    fireEvent.change(title, { target: { value: 'Last words' } });
    const reload = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(reload);
    expect(reload.defaultPrevented).toBe(true);

    unmount();
    await waitFor(() => expect(mocks.saveAutomationDraft).toHaveBeenCalledTimes(1));
    expect(JSON.stringify(mocks.saveAutomationDraft.mock.calls[0]?.[3])).toContain('Last words');
    const after = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(after);
    expect(after.defaultPrevented).toBe(false);
  });
});

describe('the menu', () => {
  it('asks before archiving, then goes back to the list', async () => {
    navigation.push.mockReset();
    mocks.archiveAutomation.mockResolvedValue(
      detail({ automation: summary({ archived: true, enabled: false }) }),
    );
    open();
    await menu('Archive');
    const dialog = await screen.findByRole('dialog', { name: 'Archive “Verified follow-up”?' });
    expect(mocks.archiveAutomation).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Archive' }));
    await waitFor(() =>
      expect(mocks.archiveAutomation).toHaveBeenCalledWith('staff-token', WORKSPACE, FLOW),
    );
    await waitFor(() => expect(navigation.push).toHaveBeenCalledWith('/w/canadawide/automations'));
  });

  it('does not archive when the last edit could not be saved', async () => {
    mocks.saveAutomationDraft.mockRejectedValue(new mocks.FakeBackendError('revision_conflict'));
    open();
    const title = await openTaskTitle();
    fireEvent.change(title, { target: { value: 'Keep this edit' } });
    await menu('Archive');
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Archive' }));
    expect((await within(dialog).findByRole('alert')).textContent).toBe(
      'Your last changes were not saved, so it was not archived.',
    );
    expect(mocks.archiveAutomation).not.toHaveBeenCalled();
  });

  it('renames it', async () => {
    mocks.updateAutomationDetails.mockResolvedValue(
      detail({ revision: 4, automation: summary({ name: 'Call verified orders' }) }),
    );
    open();
    await menu('Rename');
    const dialog = await screen.findByRole('dialog', { name: 'Rename' });
    fireEvent.change(within(dialog).getByLabelText('Name'), {
      target: { value: ' Call verified orders ' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Call verified orders' }),
    ).toBeTruthy();
    expect(mocks.updateAutomationDetails).toHaveBeenCalledWith('staff-token', WORKSPACE, FLOW, {
      expectedRevision: 3,
      name: 'Call verified orders',
      description: null,
    });
  });

  it('a ready-made one goes back to the original instead of being archived', async () => {
    mocks.getAutomation.mockResolvedValue(
      detail({ automation: summary({ origin: 'builtin', key: 'order_received' }) }),
    );
    open('order_received');
    fireEvent.keyDown(await screen.findByRole('button', { name: 'More' }), { key: 'Enter' });
    expect(await screen.findByRole('menuitem', { name: 'Go back to the original' })).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: 'Archive' })).toBeNull();
  });

  it('looks at an earlier version and takes it as the changes to make live', async () => {
    const old: FlowDefinition = {
      ...definition,
      steps: [{ id: 's_old', kind: 'wait', for: { amount: 5, unit: 'days' } }],
    };
    mocks.getAutomationVersion.mockResolvedValue({
      version: { version: 1, status: 'active', definition: old },
    });
    echoSaves();
    open();
    await menu('Earlier versions');
    fireEvent.click(await screen.findByRole('button', { name: 'Look at version 1' }));
    expect(await within(await status()).findByText('Version 1')).toBeTruthy();
    expect(within(await steps()).getByText('Wait 5 days')).toBeTruthy();
    expect(within(await steps()).queryByRole('button')).toBeNull();
    fireEvent.click(within(await status()).getByRole('button', { name: 'Use this version' }));
    expect(await within(await steps()).findByRole('button', { name: /^Wait/ })).toBeTruthy();
    await waitFor(() => expect(mocks.saveAutomationDraft).toHaveBeenCalledTimes(1), {
      timeout: 2000,
    });
  });
});

describe('testing it', () => {
  it('tries the chosen status change on a made-up lead without sending anything', async () => {
    const moving: FlowDefinition = {
      ...definition,
      trigger: {
        kind: 'stage_entered',
        leadType: 'sim_order',
        fromStage: 'pending',
        stage: 'verified',
        when: null,
      },
    };
    mocks.getAutomation.mockResolvedValue(
      detail({ draft: { version: 2, definition: moving, issues: [] } }),
    );
    mocks.testAutomation.mockResolvedValue({
      status: 'completed',
      reason: null,
      detail: null,
      steps: [],
      emailsQueued: 0,
      requestId: 'sample_test',
    });
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Test' }));
    const dialog = await screen.findByRole('dialog', { name: 'Test it' });
    expect(mocks.testAutomation).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Run the test' }));
    await within(dialog).findByText('It works. This is what would happen:');
    expect(mocks.testAutomation).toHaveBeenCalledWith('staff-token', WORKSPACE, FLOW, {
      transition: { from: 'pending', to: 'verified' },
      definition: moving,
    });
  });

  it('sends test email only to the signed-in member, and only when asked', async () => {
    mocks.testAutomation.mockResolvedValue({
      status: 'completed',
      reason: null,
      detail: null,
      emailsQueued: 1,
      steps: [
        {
          stepId: 's_if',
          stepKind: 'if_else',
          outcome: 'done',
          branch: 'no',
          reason: null,
          detail: null,
          at: '2026-11-01T12:00:00.000Z',
        },
        {
          stepId: 's_mail',
          stepKind: 'send_email',
          outcome: 'done',
          branch: null,
          reason: null,
          detail: 'activated',
          at: '2026-11-01T12:00:01.000Z',
        },
      ],
      requestId: 'req_test_run',
    });
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Test' }));
    const dialog = await screen.findByRole('dialog', { name: 'Test it' });
    expect(within(dialog).queryByRole('textbox')).toBeNull();
    const delivery = within(dialog).getByRole('checkbox', {
      name: 'Send me the email, at owner@example.com',
    });
    expect(delivery).toHaveProperty('checked', false);
    fireEvent.click(delivery);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Run the test' }));
    expect(await within(dialog).findByText('Test email on its way to you')).toBeTruthy();
    expect(within(dialog).getByText('The answer was no')).toBeTruthy();
    const sent = mocks.testAutomation.mock.calls[0]?.[3];
    expect(sent).toMatchObject({ sendEmail: true });
    expect(sent).not.toHaveProperty('email');
  });
});

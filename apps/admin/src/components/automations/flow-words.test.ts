import { describe, expect, it } from 'vitest';
import {
  AUTOMATION_REASONS,
  builtInFlowName,
  type FlowCatalogResponse,
  type FlowRun,
  type FlowStepRun,
  type FlowStep,
  type FlowSummary,
} from '@gt-sales/contracts';

import {
  describeCondition,
  describeStep,
  describeTrigger,
  customerEmails,
  describeSteps,
  flowStatusChip,
  flowTitle,
  issueText,
  namesFromCatalog,
  namesFromCode,
  reasonText,
  runStatusText,
  testStepOutcomeText,
} from './flow-words';

const SAM = '20000000-0000-4000-8000-000000000001';

it('describes unfinished draft fields as setup rather than an unreadable flow', () => {
  expect(issueText({ path: 'trigger', code: 'definition_invalid', ref: 'trigger' })).toBe(
    'Something here is not filled in yet.',
  );
});
const STUDENT = '40000000-0000-4000-8000-000000000001';
const VISITOR = '40000000-0000-4000-8000-000000000002';

const catalog: Omit<FlowCatalogResponse, 'requestId'> = {
  leadTypes: [
    {
      key: 'sim_order',
      label: 'SIM order',
      stages: [
        { key: 'pending', label: 'Pending' },
        { key: 'verified', label: 'Verified' },
        { key: 'delivered', label: 'Delivered' },
        { key: 'activated', label: 'Activated' },
      ],
    },
    { key: 'internet', label: 'Internet', stages: [{ key: 'new', label: 'New' }] },
  ],
  templates: [
    { key: 'dispatched', name: 'Dispatched', builtIn: true, archived: false, fillIns: [] },
    { key: 'activated', name: 'Activated', builtIn: true, archived: false, fillIns: [] },
    {
      key: 'tpl_abcdefghij012345',
      name: 'My note',
      builtIn: false,
      archived: false,
      fillIns: [],
    },
  ],
  members: [{ actorId: SAM, displayName: 'Sam' }],
  plans: [
    { id: STUDENT, name: 'Student', leadType: 'sim_order', active: true },
    { id: VISITOR, name: 'Visitor', leadType: 'sim_order', active: true },
  ],
  properties: [
    {
      key: 'custom_size',
      label: 'Size',
      kind: 'choice',
      options: [{ value: 'large', label: 'Large' }],
      leadTypes: ['sim_order'],
      condition: true,
      update: true,
      taskVariable: true,
      emailVariable: true,
    },
  ],
  taskVariables: [],
};
const names = namesFromCatalog(catalog);

describe('describeTrigger', () => {
  it('words every trigger kind', () => {
    expect(
      describeTrigger(
        { kind: 'stage_entered', leadType: 'sim_order', stage: 'delivered', when: null },
        names,
      ),
    ).toBe('When a SIM order moves to Delivered');
    expect(
      describeTrigger({ kind: 'lead_submitted', leadTypes: ['sim_order'], when: null }, names),
    ).toBe('When a SIM order comes in');
    expect(
      describeTrigger(
        { kind: 'lead_submitted', leadTypes: ['internet', 'mobility', 'sim_order'], when: null },
        names,
      ),
    ).toBe('When an internet lead, a mobility order or a SIM order comes in');
    expect(
      describeTrigger(
        {
          kind: 'time_in_stage',
          leadType: 'sim_order',
          stage: 'pending',
          after: { amount: 3, unit: 'days' },
          when: null,
        },
        names,
      ),
    ).toBe('When a SIM order stays in Pending for 3 days');
    expect(
      describeTrigger({ kind: 'task_overdue', leadTypes: [], after: null, when: null }, names),
    ).toBe('When a task is overdue');
    expect(
      describeTrigger(
        {
          kind: 'task_overdue',
          leadTypes: ['sim_order'],
          after: { amount: 1, unit: 'hours' },
          when: null,
        },
        names,
      ),
    ).toBe('When a task for a SIM order is overdue by 1 hour');
    expect(
      describeTrigger(
        {
          kind: 'after_submitted',
          leadTypes: ['internet'],
          after: { amount: 2, unit: 'days' },
          when: null,
        },
        names,
      ),
    ).toBe('2 days after an internet lead comes in');
  });

  it('names a stage from code alone on the list, and a stage that is gone by its key', () => {
    const code = namesFromCode();
    expect(
      describeTrigger(
        { kind: 'stage_entered', leadType: 'mobility', stage: 'activated', when: null },
        code,
      ),
    ).toBe('When a mobility order moves to Activated');
    expect(
      describeTrigger(
        { kind: 'stage_entered', leadType: 'sim_order', stage: 'paid', when: null },
        names,
      ),
    ).toBe('When a SIM order moves to paid');
  });
});

describe('describeCondition', () => {
  it('words every condition kind and nested groups', () => {
    const one = (item: Parameters<typeof describeCondition>[0]['items'][number]) =>
      describeCondition({ match: 'all', items: [item] }, names);
    expect(one({ kind: 'plan', op: 'in', planIds: [STUDENT, VISITOR] })).toBe(
      'the plan is Student or Visitor',
    );
    expect(one({ kind: 'plan', op: 'not_in', planIds: [STUDENT] })).toBe('the plan is not Student');
    expect(one({ kind: 'lead_type', in: ['sim_order', 'internet'] })).toBe(
      'the lead type is SIM order or Internet',
    );
    expect(one({ kind: 'stage', op: 'in', stages: ['pending', 'verified'] })).toBe(
      'the status is Pending or Verified',
    );
    expect(one({ kind: 'stage', op: 'not_in', stages: ['pending'] })).toBe(
      'the status is not Pending',
    );
    expect(one({ kind: 'assignee', op: 'none' })).toBe('no one owns the lead');
    expect(one({ kind: 'assignee', op: 'any' })).toBe('someone owns the lead');
    expect(one({ kind: 'assignee', op: 'is', actorId: SAM })).toBe('Sam owns the lead');
    expect(
      one({ kind: 'property', filter: { key: 'custom_size', op: 'eq', value: 'large' } }),
    ).toBe('Size is Large');
    expect(one({ kind: 'property', filter: { key: 'custom_size', op: 'empty' } })).toBe(
      'Size is empty',
    );
    expect(one({ kind: 'property', filter: { key: 'custom_size', op: 'notEmpty' } })).toBe(
      'Size is filled in',
    );
    expect(
      describeCondition(
        {
          match: 'all',
          items: [
            { kind: 'assignee', op: 'none' },
            {
              match: 'any',
              items: [
                { kind: 'plan', op: 'in', planIds: [STUDENT] },
                { kind: 'stage', op: 'in', stages: ['pending'] },
              ],
            },
          ],
        },
        names,
      ),
    ).toBe('no one owns the lead and (the plan is Student or the status is Pending)');
  });
});

describe('describeStep', () => {
  it('words every step kind', () => {
    const steps: [FlowStep, string][] = [
      [
        { id: 'a', kind: 'send_email', template: 'dispatched' },
        'Send the customer the Dispatched email',
      ],
      [
        { id: 'b', kind: 'send_email', template: 'tpl_abcdefghij012345' },
        'Send the customer the email “My note”',
      ],
      [{ id: 'c', kind: 'wait', for: { amount: 2, unit: 'days' } }, 'Wait 2 days'],
      [
        {
          id: 'd',
          kind: 'if_else',
          condition: { match: 'all', items: [{ kind: 'plan', op: 'in', planIds: [STUDENT] }] },
          then: [],
          else: [],
        },
        'Check if the plan is Student',
      ],
      [
        {
          id: 'e',
          kind: 'create_task',
          title: 'Call {first name}',
          dueInDays: 2,
          assignee: { kind: 'lead_assignee' },
        },
        'Create the task “Call {first name}” due in 2 days for the lead’s owner',
      ],
      [
        {
          id: 'f',
          kind: 'create_task',
          title: 'Check',
          dueInDays: 0,
          assignee: { kind: 'member', actorId: SAM },
        },
        'Create the task “Check” due today for Sam',
      ],
      [
        { id: 'g', kind: 'assign_lead', actorId: SAM, reassign: false },
        'Give the lead to Sam, if no one owns it',
      ],
      [{ id: 'h', kind: 'assign_lead', actorId: SAM, reassign: true }, 'Give the lead to Sam'],
      [
        { id: 'i', kind: 'update_lead', change: { kind: 'stage', stage: 'verified' } },
        'Move the lead to Verified',
      ],
      [
        {
          id: 'j',
          kind: 'update_lead',
          change: { kind: 'property', key: 'custom_size', value: 'large' },
        },
        'Set Size to Large',
      ],
      [
        { id: 'k', kind: 'notify_staff', toAssignee: true, actorIds: [SAM], note: '' },
        'Email Sam and the lead’s owner',
      ],
      [
        {
          id: 'l',
          kind: 'notify_staff',
          toAssignee: false,
          actorIds: [SAM],
          note: '',
          emails: ['desk@partner.example'],
          includeDetails: true,
        },
        'Email the lead’s details to Sam and desk@partner.example',
      ],
    ];
    for (const [step, words] of steps) expect(describeStep(step, names)).toBe(words);
  });
});

describe('reasons, runs and chips', () => {
  it('has words for every reason', () => {
    for (const reason of AUTOMATION_REASONS) {
      expect(reasonText(reason, null), reason).toMatch(/^[a-z]/);
      expect(reasonText(reason, null)).not.toContain(reason);
    }
    expect(reasonText('stage_unavailable', 'paid')).toBe(
      'uses a status that does not fit this lead type (paid)',
    );
    expect(reasonText('flow_switched_off', null)).toBe('the automation was turned off');
  });

  it('words each run status', () => {
    const base: FlowRun = {
      id: '50000000-0000-4000-8000-000000000001',
      leadId: '30000000-0000-4000-8000-000000000001',
      leadName: null,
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
    };
    expect(runStatusText(base)).toBe('Completed');
    const step: FlowStepRun = {
      stepId: 's_mail',
      stepKind: 'write_email',
      outcome: 'skipped',
      branch: null,
      reason: 'missing_fill_in',
      detail: 'plan',
      at: '2026-11-01T12:00:00.000Z',
    };
    expect(runStatusText({ ...base, steps: [step] })).toBe(
      'Nothing was sent: the email needs details this lead does not have (plan)',
    );
    expect(
      runStatusText({
        ...base,
        steps: [
          { ...step, stepKind: 'assign_lead', reason: 'member_unavailable', detail: 'an-id' },
        ],
      }),
    ).toBe('Nothing was done: uses a teammate who is no longer on this website');
    // One email that went out is enough, and a check that led nowhere is no fault.
    expect(
      runStatusText({
        ...base,
        steps: [step, { ...step, stepId: 's_two', outcome: 'done', reason: null }],
      }),
    ).toBe('Completed');
    expect(
      runStatusText({
        ...base,
        steps: [{ ...step, stepKind: 'if_else', outcome: 'done', branch: 'no', reason: null }],
      }),
    ).toBe('Completed');
    expect(
      runStatusText({ ...base, status: 'waiting', resumeAt: '2026-11-03T19:00:00.000Z' }),
    ).toBe('Waiting until 3 Nov 14:00');
    expect(runStatusText({ ...base, status: 'skipped', reason: 'no_sender' })).toBe(
      'Skipped: this website has no sender address yet',
    );
    expect(
      runStatusText({ ...base, status: 'failed', reason: 'step_failed', detail: 's_mail' }),
    ).toBe('Failed: a step failed (s_mail)');
    expect(runStatusText({ ...base, status: 'cancelled', reason: 'flow_switched_off' })).toBe(
      'Cancelled: the automation was turned off',
    );
  });

  it('puts needs attention before not finished before changes not live', () => {
    const flow: FlowSummary = {
      key: 'flow_abcdefghij012345',
      origin: 'custom',
      name: 'Mine',
      description: null,
      enabled: false,
      archived: false,
      paused: false,
      trigger: null,
      activeVersion: 1,
      hasDraft: true,
      lastRunAt: null,
      runCount: 0,
      needsAttention: { path: 'trigger.stage', code: 'stage_unavailable', ref: 'paid' },
    };
    expect(flowStatusChip(flow)).toEqual({
      label: 'Needs attention: uses a status that does not fit this lead type (paid)',
      tone: 'warning',
    });
    expect(
      flowStatusChip({
        ...flow,
        needsAttention: { path: 'definition', code: 'definition_invalid', ref: 'definition' },
      })?.label,
    ).toBe('Needs attention: this automation can no longer be read');
    expect(flowStatusChip({ ...flow, needsAttention: null, activeVersion: null })).toEqual({
      label: 'Not finished',
      tone: 'neutral',
    });
    expect(flowStatusChip({ ...flow, needsAttention: null })).toEqual({
      label: 'Changes not live yet',
      tone: 'neutral',
    });
    expect(flowStatusChip({ ...flow, needsAttention: null, hasDraft: false })).toBeNull();
  });
});

it('distinguishes simulated actions, branch decisions and queued test email', () => {
  const step = {
    stepId: 's_test',
    outcome: 'done' as const,
    branch: null,
    reason: null,
    detail: null,
    at: '2026-11-04T12:00:00.000Z',
  };
  expect(
    testStepOutcomeText({ ...step, stepKind: 'send_email', detail: 'Simulated; no email queued' }),
  ).toBe('Would be sent');
  expect(testStepOutcomeText({ ...step, stepKind: 'wait' })).toBe('Would wait');
  expect(testStepOutcomeText({ ...step, stepKind: 'send_email' })).toBe(
    'Test email on its way to you',
  );
  expect(testStepOutcomeText({ ...step, stepKind: 'create_task' })).toBe('Would happen');
  expect(testStepOutcomeText({ ...step, stepKind: 'if_else', branch: 'no' })).toBe(
    'The answer was no',
  );
  expect(
    testStepOutcomeText({
      ...step,
      stepKind: 'send_email',
      outcome: 'skipped',
      reason: 'no_sender',
    }),
  ).toContain('Skipped');
});

describe('what a list row and the turn-on question say', () => {
  const mail = (id: string, template: string): FlowStep => ({ id, kind: 'send_email', template });

  it('says the first step and counts the rest', () => {
    expect(describeSteps([], names)).toBe('Nothing yet');
    expect(describeSteps([mail('a', 'dispatched')], names)).toBe(
      'Send the customer the Dispatched email',
    );
    expect(
      describeSteps(
        [
          { id: 'w', kind: 'wait', for: { amount: 1, unit: 'days' } },
          mail('a', 'dispatched'),
          mail('b', 'activated'),
        ],
        names,
      ),
    ).toBe('Wait 1 day, then 2 more steps');
  });

  it('names every email a customer can get, once each, also behind a check', () => {
    expect(
      customerEmails(
        [
          mail('a', 'dispatched'),
          {
            id: 'c',
            kind: 'if_else',
            condition: { match: 'all', items: [{ kind: 'assignee', op: 'none' }] },
            then: [mail('b', 'activated')],
            else: [mail('d', 'dispatched')],
          },
        ],
        names,
      ),
    ).toEqual(['Dispatched', 'Activated']);
  });

  it('shortens a ready-made automation’s seeded name, and keeps one the team gave it', () => {
    const key = 'sim_order_dispatched';
    expect(flowTitle({ key, name: builtInFlowName(key) })).toBe('Order dispatched email');
    expect(flowTitle({ key, name: 'Shipping mail' })).toBe('Shipping mail');
  });
});

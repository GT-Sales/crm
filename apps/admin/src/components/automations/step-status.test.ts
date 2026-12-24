import { describe, expect, it } from 'vitest';
import {
  flowDefinitionSchemaFor,
  type Condition,
  type FlowCatalogResponse,
  type FlowDraft,
  type FlowDraftStep,
} from '@gt-sales/contracts';

import { RECIPES } from './recipes';
import {
  canSplitAt,
  cardProblems,
  countSteps,
  hasStep,
  issuesForStep,
  problemIds,
  schemaIssue,
  siteIssue,
} from './step-status';

const noOwner: Condition = { kind: 'assignee', op: 'none' };
const mail = (id: string, template: string | null): FlowDraftStep => ({
  id,
  kind: 'send_email',
  template,
});
const check = (id: string, then: FlowDraftStep[], other: FlowDraftStep[]): FlowDraftStep => ({
  id,
  kind: 'if_else',
  condition: { match: 'all', items: [noOwner] },
  then,
  else: other,
});
const draft = (steps: FlowDraftStep[]): FlowDraft => ({
  schemaVersion: 1,
  trigger: { kind: 'lead_submitted', leadTypes: ['sim_order'], when: null },
  steps,
});

describe('what still needs the person', () => {
  it('names the cards with a gap in reading order, also behind a check', () => {
    const flow = draft([mail('a', 'dispatched'), check('b', [mail('c', null)], [mail('d', null)])]);
    expect(problemIds(flow, [])).toEqual(['c', 'd']);
    expect(problemIds({ ...flow, trigger: null }, [])[0]).toBe('trigger');
  });

  it('finds a card for everything the definition’s own rules refuse about a step', () => {
    const flow = draft([check('b', [mail('c', null)], [])]);
    const result = flowDefinitionSchemaFor('custom').safeParse(flow);
    const issues = (result.error?.issues ?? []).map(schemaIssue);
    expect(issues.length).toBeGreaterThan(0);
    expect(problemIds(flow, issues)).toEqual(['c']);
  });

  it('puts a site issue on its own step and not on the check above it', () => {
    const issue = siteIssue({
      path: 'steps.0.then.0.template',
      code: 'template_unavailable',
      ref: 'gone',
    });
    expect(issue.text).toBe('Uses an email that no longer exists (gone)');
    expect(issuesForStep([issue], 'steps.0')).toEqual([]);
    expect(issuesForStep([issue], 'steps.0.then.0')).toEqual([issue]);
  });

  it('says the missing choice once, not the schema’s words for the same gap', () => {
    const local = { path: 'steps.0', text: 'Something here is not filled in yet.', local: true };
    expect(cardProblems('Choose an email', [{ ...local, local: true }])).toEqual([
      'Choose an email',
    ]);
    expect(cardProblems(null, [{ ...local, local: true }])).toEqual([local.text]);
  });
});

describe('the shape of the steps', () => {
  const nested = [check('a', [check('b', [check('c', [], [])], [])], [mail('d', 'activated')])];

  it('counts and finds steps behind checks', () => {
    expect(countSteps(nested)).toBe(4);
    expect(hasStep(nested, ['send_email'])).toBe(true);
    expect(hasStep(nested, ['wait'])).toBe(false);
  });

  it('offers a check only where one may stand', () => {
    expect(canSplitAt([mail('a', 'activated')], 1, 0)).toBe(true);
    expect(canSplitAt([], 0, 3)).toBe(false);
  });
});

describe('the ready-made ideas', () => {
  const site = {
    leadTypes: [
      {
        key: 'sim_order',
        label: 'SIM order',
        stages: [{ key: 'pending', label: 'Pending' }],
        used: true,
      },
    ],
    templates: [],
    members: [],
    plans: [],
    properties: [],
    taskVariables: [],
    requestId: 'req_test',
  };

  it('each start with a trigger and a step, leaving at most the choices only a person can make', () => {
    for (const recipe of RECIPES) {
      const made = recipe.build(site);
      expect(made.trigger, recipe.title).not.toBeNull();
      expect(made.steps.length, recipe.title).toBeGreaterThan(0);
      expect(problemIds(made, []).length, recipe.title).toBeLessThanOrEqual(2);
    }
  });

  it('emails leads that are still before Qualified after 2 days, on websites that qualify leads', () => {
    const idea = RECIPES.find((recipe) => recipe.id === 'email-not-qualified');
    const stages = (...keys: string[]) => keys.map((key) => ({ key, label: key }));
    const internetSite: FlowCatalogResponse = {
      ...site,
      leadTypes: [
        ...site.leadTypes.map((type) => ({ ...type, used: false })),
        {
          key: 'internet',
          label: 'Internet',
          stages: stages('new', 'contacted', 'qualified', 'installed', 'won', 'lost'),
          used: true,
        },
        {
          key: 'mobility',
          label: 'Mobility',
          stages: stages('new', 'contacted', 'qualified', 'activated'),
          used: false,
        },
      ],
    };
    expect(idea?.fits?.(internetSite)).toBe(true);
    const made = idea?.build(internetSite);
    expect(made?.trigger).toEqual({
      kind: 'after_submitted',
      leadTypes: ['internet'],
      after: { amount: 2, unit: 'days' },
      when: {
        match: 'all',
        items: [{ kind: 'stage', op: 'in', stages: ['new', 'contacted'] }],
      },
    });
    // Only the email is left to choose or write.
    expect(made && problemIds(made, [])).toHaveLength(1);
    // SIM orders are never "qualified".
    expect(idea?.fits?.(site)).toBe(false);
  });
});

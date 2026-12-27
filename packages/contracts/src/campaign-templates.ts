import {
  DEFAULT_CAMPAIGN_RULES,
  type FlowDraft,
  type FlowDraftStep,
  type FlowDraftTrigger,
} from './automation-flows';
import type { LeadType } from './leads';
import type { LeadStage } from './workspace-leads';

/**
 * Ready-made campaigns: the Templates page and Ask AI start from these. The
 * texts are any site's; what only a person can say (which status, which date
 * field) is left open when the site does not have it. Step ids are fixed, so
 * a template always makes the same draft.
 */

const SIGN_OFF = '\n\nBest regards,\n{site name}';

const email = (id: string, subject: string, body: string): FlowDraftStep => ({
  id,
  kind: 'write_email',
  subject,
  body: `Hi {full name},\n\n${body}${SIGN_OFF}`,
});
const days = (id: string, amount: number): FlowDraftStep => ({
  id,
  kind: 'wait',
  for: { amount, unit: 'days' },
});

/** Starts when staff pick it, on a lead with the status it is for. */
const picked = (leadTypes: LeadType[], stage: LeadStage | null): FlowDraftTrigger => ({
  kind: 'campaign_picked',
  leadTypes,
  when: stage ? { match: 'all', items: [{ kind: 'stage', op: 'in', stages: [stage] }] } : null,
});

/** Four emails over ten days, then a call task, for a customer nobody could reach. */
export function noAnswerCampaign(input: {
  leadTypes: LeadType[];
  stage: LeadStage | null;
}): FlowDraft {
  return {
    schemaVersion: 1,
    trigger: picked(input.leadTypes, input.stage),
    campaign: DEFAULT_CAMPAIGN_RULES,
    steps: [
      email(
        's_mail_1',
        'Please confirm your order. Reply "YES"',
        'Thank you for your order. We tried to call you but could not reach you.\n\nPlan: {plan}\nAddress: {address}\n\nPlease reply "YES" to confirm that you are happy to go ahead with the details above.',
      ),
      days('s_wait_1', 2),
      email(
        's_mail_2',
        'Action required: please confirm your order',
        'Your order is still waiting for your confirmation.\n\nPlan: {plan}\nAddress: {address}\n\nIf this is right, please reply "YES". If something needs to change, reply and tell us what.',
      ),
      days('s_wait_2', 3),
      email(
        's_mail_3',
        'When is a good time to call you?',
        'We still can’t go ahead without your confirmation.\n\nReply "YES" to go ahead, or reply with a day and time that is good for a call.',
      ),
      days('s_wait_3', 5),
      email(
        's_mail_4',
        'Do you still want your order?',
        'We have not heard from you, so this is our last email about your order.\n\nReply "YES" if you still want it.',
      ),
      days('s_wait_4', 2),
      {
        id: 's_call',
        kind: 'create_task',
        title: 'Call {first name}: no answer to the emails',
        dueInDays: 1,
        assignee: { kind: 'lead_assignee' },
      },
    ],
  };
}

/** One email with an offer. */
export function offerCampaign(input: {
  leadTypes: LeadType[];
  stage: LeadStage | null;
}): FlowDraft {
  return {
    schemaVersion: 1,
    trigger: picked(input.leadTypes, input.stage),
    campaign: DEFAULT_CAMPAIGN_RULES,
    steps: [{ id: 's_offer', kind: 'write_email', subject: null, body: null }],
  };
}

/**
 * From won to installed. Staff fill in a delivery date (the customer sets the
 * device up) or an installation date (a technician comes), and the emails go
 * by that date. A reply does not stop them: a customer who answers "signed"
 * still needs the delivery emails.
 */
export function untilInstalledCampaign(input: {
  leadType: LeadType | null;
  wonStage: LeadStage | null;
  installedStage: LeadStage | null;
  deliveryKey: string | null;
  installationKey: string | null;
}): FlowDraft {
  const { deliveryKey, installationKey } = input;
  const around = (
    prefix: string,
    key: string | null,
    mails: readonly [before: FlowDraftStep, on: FlowDraftStep, after: FlowDraftStep],
  ): FlowDraftStep[] =>
    [-1, 0, 3].flatMap((offset, index) => {
      const mail = mails[index];
      return mail
        ? [
            { id: `${prefix}_at_${index + 1}`, kind: 'wait_until', key, days: offset, hour: 9 },
            mail,
          ]
        : [];
    });
  const dateOf = (key: string | null) => (key ? `{prop:${key}}` : 'the date we agreed');
  return {
    schemaVersion: 1,
    trigger: {
      kind: 'stage_entered',
      leadType: input.leadType,
      fromStage: 'any',
      stage: input.wonStage,
      when: null,
    },
    campaign: {
      ...DEFAULT_CAMPAIGN_RULES,
      stopOnReply: false,
      goalStages: input.installedStage ? [input.installedStage] : [],
    },
    steps: [
      email(
        's_sign',
        'Please sign your agreement',
        'Thank you for choosing us!\n\nYou will get an email with an agreement to sign online. Please open it and sign it, so your order can go ahead.\n\nCan’t find it? Check your spam folder first. If it is not there, reply to this email.',
      ),
      {
        id: 's_date',
        kind: 'wait_for',
        keys: [deliveryKey, installationKey].filter((key) => key !== null),
        maxDays: 60,
      },
      {
        id: 's_kind',
        kind: 'if_else',
        condition: deliveryKey
          ? {
              match: 'all',
              items: [{ kind: 'property', filter: { key: deliveryKey, op: 'notEmpty' } }],
            }
          : null,
        then: around('s_del', deliveryKey, [
          email(
            's_del_before',
            'Your equipment arrives tomorrow',
            `Your equipment should arrive tomorrow, ${dateOf(deliveryKey)}, at {address}.\n\nPlease make sure someone is home to receive it. We will send you the setup guide tomorrow.`,
          ),
          email(
            's_del_on',
            'Your equipment arrives today. Here is how to set it up',
            'Your equipment should arrive today. When you have it:\n\n1. Connect it with the cables from the box, with the power straight into the wall.\n2. Follow the steps in the guide that comes with it, and wait until the light stays on.\n3. Choose your WiFi name and password.\n\nStill stuck? Reply to this email.',
          ),
          email(
            's_del_after',
            'Is your internet set up?',
            `Your equipment should have arrived on ${dateOf(deliveryKey)}. Is your internet working?\n\nIf yes, just reply “done”. If you did not get the equipment or need help, reply to this email.`,
          ),
        ]),
        else: around('s_ins', installationKey, [
          email(
            's_ins_before',
            'Your installation is tomorrow',
            `A technician will come to {address} tomorrow, ${dateOf(installationKey)}.\n\nPlease make sure an adult is home. Need another day? Reply to this email today.`,
          ),
          email(
            's_ins_on',
            'Your installation is today',
            'A technician will come to {address} today. You don’t need to set up anything yourself.\n\nIf nobody comes or something goes wrong, reply to this email.',
          ),
          email(
            's_ins_after',
            'Was your internet installed?',
            `Your installation was planned for ${dateOf(installationKey)}. Is your internet working?\n\nIf yes, just reply “done”. If not, reply to this email and we will help you.`,
          ),
        ]),
      },
    ],
  };
}

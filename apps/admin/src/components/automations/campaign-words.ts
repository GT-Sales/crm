import type {
  CampaignAudienceResponse,
  CampaignLead,
  CampaignRefusal,
  CampaignSummary,
} from '@gt-sales/contracts';

import { dateTimeLabel } from '../../lib/dates';
import { reasonText } from './flow-words';

export const plural = (count: number, one: string, many = `${one}s`): string =>
  `${count.toLocaleString()} ${count === 1 ? one : many}`;

/** How a campaign starts, in a few words. */
export function campaignStartText(campaign: CampaignSummary): string {
  switch (campaign.triggerKind) {
    case null:
      return 'Not set up yet';
    case 'campaign_picked':
      return 'Your team adds leads';
    case 'tag_added':
      return 'By itself, when a lead gets its tag';
    case 'stage_entered':
      return 'By itself, when the status changes';
    case 'lead_submitted':
      return 'By itself, for new leads';
    case 'date_near':
      return 'By itself, around a date';
    case 'property_changed':
      return 'By itself, when a detail changes';
    case 'customer_replied':
      return 'By itself, when a customer replies';
    case 'time_in_stage':
    case 'after_submitted':
    case 'task_overdue':
      return 'By itself, after some time';
  }
}

/** Where a lead stands in a campaign: "2 emails sent", "Stopped: the customer replied". */
export function progressText(lead: CampaignLead): string {
  const sent = lead.emailsSent === 0 ? 'No email yet' : `${plural(lead.emailsSent, 'email')} sent`;
  if (lead.status === 'scheduled') return 'Starts soon';
  if (lead.status === 'active') return sent;
  const end = lead.status === 'finished' ? 'Finished' : 'Stopped';
  const why = lead.reason ? `: ${reasonText(lead.reason, null)}` : '';
  return `${end}${why} (${sent.charAt(0).toLowerCase()}${sent.slice(1)})`;
}

export function nextText(lead: CampaignLead): string {
  if (lead.status !== 'active' && lead.status !== 'scheduled') return '';
  if (lead.paused) return 'when the sequence goes on (it is paused)';
  return lead.nextAt ? dateTimeLabel(lead.nextAt) : 'Any moment now';
}

const REFUSALS: Readonly<Record<CampaignRefusal, string>> = {
  campaign_unavailable: 'That email sequence is off. Turn it on first.',
  conditions_not_met: 'That email sequence is for leads with another status or detail.',
  wrong_lead_type: 'That email sequence is for another kind of lead.',
  lead_archived: 'This lead is archived.',
  needs_attention: 'That email sequence has a problem. Open it under Automations to fix it.',
};
export function refusalText(reason: unknown): string | undefined {
  return typeof reason === 'string' && Object.hasOwn(REFUSALS, reason)
    ? Object.entries(REFUSALS).find(([key]) => key === reason)?.[1]
    : undefined;
}

/** Who a group add leaves out, and why. */
export function leftOutText({ leftOut }: CampaignAudienceResponse): string[] {
  return [
    leftOut.noEmail > 0 ? `${leftOut.noEmail} have no email address` : '',
    leftOut.unsubscribed > 0 ? `${leftOut.unsubscribed} asked for no more emails` : '',
    leftOut.inCampaign > 0 ? `${leftOut.inCampaign} are in another campaign now` : '',
    leftOut.alreadyIn > 0 ? `${leftOut.alreadyIn} were in this one before` : '',
    leftOut.sameCustomer > 0
      ? `${leftOut.sameCustomer} are another order of a customer who gets it already`
      : '',
  ].filter(Boolean);
}

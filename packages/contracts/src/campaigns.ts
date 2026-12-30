import { z } from 'zod';

import {
  AUTOMATION_RUN_STATUSES,
  DEFAULT_CAMPAIGN_TIME_ZONE,
  automationReasonSchema,
  campaignRulesSchema,
  flowTriggerKindSchema,
  type FlowDraftTrigger,
} from './automation-flows';
import { automationKeySchema } from './automation-keys';
import { isoDateTimeSchema, requestIdSchema } from './common';
import { leadTypeSchema } from './leads';
import { leadStageSchema } from './workspace-leads';

/**
 * Campaigns: flows whose definition carries `campaign`. A lead is in one at a
 * time. Under `/api/v1/staff/workspaces/:workspaceId/campaigns`; reading needs
 * `workspace.read`, putting one lead in or taking it out `lead.manage`, and
 * adding many leads or changing the sending rules `integration.manage`.
 */

/** Must match `app.campaign_leads`' status check. */
export const CAMPAIGN_LEAD_STATUSES = ['scheduled', 'active', 'finished', 'stopped'] as const;
export const campaignLeadStatusSchema = z.enum(CAMPAIGN_LEAD_STATUSES);
export type CampaignLeadStatus = z.infer<typeof campaignLeadStatusSchema>;

/** Who put the lead in: one person, a group add, the campaign's own start, or another flow. */
export const CAMPAIGN_SOURCES = ['staff', 'bulk', 'auto', 'flow'] as const;
export const campaignSourceSchema = z.enum(CAMPAIGN_SOURCES);
export type CampaignSource = z.infer<typeof campaignSourceSchema>;

export const isTimeZone = (value: string): boolean => {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return true;
  } catch {
    return false;
  }
};

export const campaignSettingsSchema = z
  .object({
    timeZone: z.string().min(1).max(60).refine(isTimeZone, 'not a time zone'),
    /** Campaign mail goes out from this hour… */
    sendFromHour: z.int().min(0).max(23),
    /** …until this one (24: midnight), in the site's time zone. */
    sendUntilHour: z.int().min(1).max(24),
    /** The most campaign emails one customer gets in a day. */
    maxEmailsPerDay: z.int().min(1).max(10),
  })
  .strict()
  .refine((value) => value.sendFromHour < value.sendUntilHour, {
    message: 'sending must start before it ends',
    path: ['sendUntilHour'],
  });
export type CampaignSettings = z.infer<typeof campaignSettingsSchema>;
export const DEFAULT_CAMPAIGN_SETTINGS: CampaignSettings = {
  timeZone: DEFAULT_CAMPAIGN_TIME_ZONE,
  sendFromHour: 9,
  sendUntilHour: 20,
  maxEmailsPerDay: 2,
};

/** The most leads one group add takes in, and the most it may start a day. */
export const CAMPAIGN_AUDIENCE_MAX = 1000;
export const CAMPAIGN_LEADS_PAGE = 50;

/**
 * The statuses a lead must have to be put in a campaign by hand: the one it
 * starts at, or those its "only when" asks for. Null when any status will do.
 */
export function campaignStages(trigger: FlowDraftTrigger): readonly string[] | null {
  if (trigger.kind === 'stage_entered' || trigger.kind === 'time_in_stage') {
    return trigger.stage === null || trigger.stage === 'any' ? null : [trigger.stage];
  }
  const { when } = trigger;
  if (!when || (when.match !== 'all' && when.items.length > 1)) return null;
  const asked = when.items.flatMap((item) =>
    'kind' in item && item.kind === 'stage' && item.op === 'in' ? [item.stages] : [],
  );
  const [first, ...rest] = asked;
  return first
    ? first.filter((stage) => rest.every((stages) => stages.some((s) => s === stage)))
    : null;
}

export const campaignSummarySchema = z.object({
  key: automationKeySchema,
  name: z.string().min(1).max(80),
  description: z.string().max(500).nullable(),
  enabled: z.boolean(),
  /** On, with its leads held where they are. */
  paused: z.boolean().default(false),
  /** Null before its first activation: nobody can be put in yet. */
  activeVersion: z.int().positive().nullable(),
  hasDraft: z.boolean(),
  leadTypes: z.array(leadTypeSchema),
  /** The statuses a lead put in by hand must have; null = any. */
  stages: z.array(z.string()).nullable(),
  triggerKind: flowTriggerKindSchema.nullable(),
  rules: campaignRulesSchema,
  /** Emails in the longest path of its live version (or its draft). */
  emails: z.int().min(0),
  counts: z.object({
    scheduled: z.int().min(0),
    active: z.int().min(0),
    finished: z.int().min(0),
    /** Of the finished ones, those who got no email of it; absent from an older backend. */
    finishedNoEmail: z.int().min(0).optional(),
    stopped: z.int().min(0),
    /** Of the stopped ones, those the campaign's switch took out; absent from an older backend. */
    switchedOff: z.int().min(0).optional(),
    replied: z.int().min(0),
    emailsSent: z.int().min(0),
  }),
});
export type CampaignSummary = z.infer<typeof campaignSummarySchema>;

export const campaignListResponseSchema = z.object({
  campaigns: z.array(campaignSummarySchema),
  settings: campaignSettingsSchema,
  canManage: z.boolean(),
  canPick: z.boolean(),
  requestId: requestIdSchema,
});
export type CampaignListResponse = z.infer<typeof campaignListResponseSchema>;

/** One lead's time in one campaign. */
export const campaignLeadSchema = z.object({
  id: z.uuid(),
  campaignKey: automationKeySchema,
  campaignName: z.string().min(1).max(80),
  leadId: z.uuid(),
  leadName: z.string().nullable(),
  leadStage: leadStageSchema,
  leadType: leadTypeSchema,
  status: campaignLeadStatusSchema,
  source: campaignSourceSchema,
  reason: automationReasonSchema.nullable(),
  emailsSent: z.int().min(0),
  runStatus: z.enum(AUTOMATION_RUN_STATUSES).nullable(),
  /** When the next step is due: its group's start, or the end of the wait it is at. */
  nextAt: isoDateTimeSchema.nullable(),
  /** Its campaign is paused: nothing more happens until it goes on. */
  paused: z.boolean().default(false),
  startedAt: isoDateTimeSchema,
  endedAt: isoDateTimeSchema.nullable(),
});
export type CampaignLead = z.infer<typeof campaignLeadSchema>;

export const campaignLeadsQuerySchema = z
  .object({
    status: campaignLeadStatusSchema.optional(),
    offset: z.coerce.number().int().min(0).max(100_000).optional(),
  })
  .strict();
export type CampaignLeadsQuery = z.infer<typeof campaignLeadsQuerySchema>;
export const campaignLeadsResponseSchema = z.object({
  leads: z.array(campaignLeadSchema).max(CAMPAIGN_LEADS_PAGE),
  total: z.int().min(0),
  requestId: requestIdSchema,
});
export type CampaignLeadsResponse = z.infer<typeof campaignLeadsResponseSchema>;

/** `GET …/leads/:leadId/campaign`: the campaign the lead is in, those before, and what it may join. */
export const leadCampaignResponseSchema = z.object({
  current: campaignLeadSchema.nullable(),
  /** Every campaign running for it now: tags may start several. An older backend leaves it out. */
  running: z.array(campaignLeadSchema).max(21).optional(),
  past: z.array(campaignLeadSchema).max(20),
  choices: z.array(z.object({ key: automationKeySchema, name: z.string() })),
  canPick: z.boolean(),
  requestId: requestIdSchema,
});
export type LeadCampaignResponse = z.infer<typeof leadCampaignResponseSchema>;

/** `PUT …/leads/:leadId/campaign`: a key starts or switches, null takes the lead out. */
export const pickCampaignRequestSchema = z
  .object({
    campaign: automationKeySchema.nullable(),
    /** With `campaign: null`: take the lead out of this one only, not of every one. */
    from: automationKeySchema.optional(),
  })
  .strict();
export type PickCampaignRequest = z.infer<typeof pickCampaignRequestSchema>;

/** Why a lead could not be put in: the campaign's own reasons, or its "only if" does not hold. */
export const campaignRefusalSchema = z.enum([
  'campaign_unavailable',
  'conditions_not_met',
  'wrong_lead_type',
  'lead_archived',
  'needs_attention',
]);
export type CampaignRefusal = z.infer<typeof campaignRefusalSchema>;

/**
 * `POST …/campaigns/:key/audience`: puts every lead of a type and status in,
 * oldest first. With `preview` nothing is written. `perDay` spreads the starts
 * over days; null starts all of them now.
 */
export const campaignAudienceRequestSchema = z
  .object({
    leadType: leadTypeSchema,
    stage: leadStageSchema,
    limit: z.int().min(1).max(CAMPAIGN_AUDIENCE_MAX).optional(),
    perDay: z.int().min(1).max(CAMPAIGN_AUDIENCE_MAX).nullable(),
    preview: z.boolean(),
  })
  .strict();
export type CampaignAudienceRequest = z.infer<typeof campaignAudienceRequestSchema>;
export const campaignAudienceResponseSchema = z.object({
  /** Leads with the type and status. */
  matched: z.int().min(0),
  /** Those that were, or would be, put in. */
  added: z.int().min(0),
  /** Left out, by why; a lead counts once. */
  leftOut: z.object({
    noEmail: z.int().min(0),
    unsubscribed: z.int().min(0),
    inCampaign: z.int().min(0),
    alreadyIn: z.int().min(0),
    /** Another lead of the same customer (one email address) is in it, or goes in now. */
    sameCustomer: z.int().min(0).default(0),
  }),
  days: z.int().min(0),
  requestId: requestIdSchema,
});
export type CampaignAudienceResponse = z.infer<typeof campaignAudienceResponseSchema>;

export const campaignSettingsResponseSchema = z.object({
  settings: campaignSettingsSchema,
  requestId: requestIdSchema,
});
export type CampaignSettingsResponse = z.infer<typeof campaignSettingsResponseSchema>;

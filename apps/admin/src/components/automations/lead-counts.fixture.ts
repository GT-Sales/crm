import {
  FLOW_LEAD_COUNT_DAYS,
  automationKeySchema,
  type FlowLeadCounts,
  type FlowLeadCountsResponse,
} from '@gt-sales/contracts';

/** Made-up lead counts for the tests of the Automations pages; today is Dec 28, 2026. */
export function leadCounts(
  key: string,
  input: {
    inside: number;
    startingLater?: number;
    /** The newest days, today last; the days before them are empty. */
    lately: readonly number[];
    outcomes?: Partial<FlowLeadCounts['outcomes']>;
  },
): FlowLeadCounts {
  const { inside, startingLater = 0, lately } = input;
  return {
    key: automationKeySchema.parse(key),
    inside,
    startingLater,
    cameIn: [...Array<number>(FLOW_LEAD_COUNT_DAYS - lately.length).fill(0), ...lately],
    total: lately.reduce((sum, count) => sum + count, 0),
    outcomes: {
      inside,
      finished: 0,
      nothingDone: 0,
      switchedOff: 0,
      leftEarly: 0,
      failed: 0,
      ...input.outcomes,
    },
  };
}

export const leadCountsAnswer = (flows: FlowLeadCounts[]): FlowLeadCountsResponse => ({
  timeZone: 'America/Toronto',
  days: Array.from({ length: FLOW_LEAD_COUNT_DAYS }, (_, index) => `2026-12-${index + 15}`),
  flows,
  requestId: '70000000-0000-4000-8000-000000000001',
});

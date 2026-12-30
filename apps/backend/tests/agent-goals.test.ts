import { describe, expect, it } from 'vitest';
import { agentPerformanceSettingsSchema, goalCreateSchema } from '@gt-sales/contracts';
import {
  commissionAmount,
  periodRange,
  nextPeriod,
  reportingDay,
} from '../src/reports/agent-goal-periods.js';
import { decideAccess } from '../src/staff/authorization.js';

describe('agent goals', () => {
  it('uses integer cents and exact thresholds', () => {
    for (const [model, amountMinor, expected] of [
      ['per_conversion', 500, [7500, 10000, 12500]],
      ['unlock_all', 500, [0, 10000, 12500]],
      ['above_target', 500, [0, 0, 2500]],
      ['fixed_bonus', 10000, [0, 10000, 10000]],
    ] as const) {
      expect([15, 20, 25].map((n) => commissionAmount({ model, amountMinor }, n, 20))).toEqual(
        expected,
      );
    }
  });
  it('uses Toronto calendar days, Monday weeks, and equal-length custom periods across DST', () => {
    expect(reportingDay(new Date('2026-03-09T03:59:00Z'))).toBe('2026-03-08');
    expect(periodRange('weekly', '2026-03-08')).toEqual({
      startDay: '2026-03-02',
      endDay: '2026-03-09',
    });
    expect(nextPeriod('custom', '2026-03-06', '2026-03-09')).toEqual({
      startDay: '2026-03-09',
      endDay: '2026-03-12',
    });
    expect(periodRange('monthly', '2026-12-30')).toEqual({
      startDay: '2026-12-01',
      endDay: '2027-01-01',
    });
  });
  it('rejects ambiguous stages and incomplete custom goals', () => {
    expect(
      agentPerformanceSettingsSchema.safeParse({
        rules: { internet: { qualifying: ['won'], reversals: ['won'] } },
        defaultCommission: { model: 'per_conversion', amountMinor: 500 },
      }).success,
    ).toBe(false);
    expect(
      goalCreateSchema.safeParse({
        actorId: '26000000-0000-4000-8000-00000000f803',
        period: 'custom',
        target: 1,
        renew: true,
      }).success,
    ).toBe(false);
  });
  it('limits goal management, personal earnings and administration by role', () => {
    for (const role of ['owner', 'manager', 'leads'] as const) {
      const access = {
        membershipId: 'fixture',
        roles: [role],
        status: 'active' as const,
        permissions: [],
      };
      expect(decideAccess(access, 'agent_performance.admin').allowed).toBe(role === 'owner');
      expect(decideAccess(access, 'agent_performance.personal').allowed).toBe(role === 'leads');
      expect(decideAccess(access, 'agent_performance.goals').allowed).toBe(role !== 'leads');
      expect(decideAccess(access, 'agent_performance.leaderboard').allowed).toBe(true);
    }
  });
});

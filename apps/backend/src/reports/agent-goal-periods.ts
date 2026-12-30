import type { CommissionTerms, GoalPeriod } from '@gt-sales/contracts';

const toronto = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Toronto',
  dateStyle: 'short',
});
const dayMilliseconds = 86_400_000;

export function reportingDay(value: Date): string {
  return toronto.format(value);
}

function isoDay(value: Date): string {
  return value.toISOString().slice(0, 10);
}

function utcDate(day: string): Date {
  return new Date(`${day}T00:00:00Z`);
}

export function addDays(day: string, amount: number): string {
  return isoDay(new Date(utcDate(day).getTime() + amount * dayMilliseconds));
}

export function daysBetween(start: string, end: string): number {
  return (utcDate(end).getTime() - utcDate(start).getTime()) / dayMilliseconds;
}

function monthStart(day: string, offset = 0): string {
  const date = utcDate(day);
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + offset);
  return isoDay(date);
}

export function periodRange(period: Exclude<GoalPeriod, 'custom'>, day: string) {
  if (period === 'daily') return { startDay: day, endDay: addDays(day, 1) };
  if (period === 'monthly') return { startDay: monthStart(day), endDay: monthStart(day, 1) };
  const offset = (utcDate(day).getUTCDay() + 6) % 7;
  return { startDay: addDays(day, -offset), endDay: addDays(day, 7 - offset) };
}

export function nextPeriod(period: GoalPeriod, startDay: string, endDay: string) {
  if (period !== 'custom') return periodRange(period, endDay);
  return { startDay: endDay, endDay: addDays(endDay, daysBetween(startDay, endDay)) };
}

export function previousPeriod(period: GoalPeriod, startDay: string, endDay: string) {
  if (period !== 'custom') return periodRange(period, addDays(startDay, -1));
  return { startDay: addDays(startDay, -daysBetween(startDay, endDay)), endDay: startDay };
}

export function commissionAmount(terms: CommissionTerms, conversions: number, target: number) {
  switch (terms.model) {
    case 'per_conversion':
      return conversions * terms.amountMinor;
    case 'unlock_all':
      return conversions >= target ? conversions * terms.amountMinor : 0;
    case 'above_target':
      return Math.max(0, conversions - target) * terms.amountMinor;
    case 'fixed_bonus':
      return conversions >= target ? terms.amountMinor : 0;
  }
}

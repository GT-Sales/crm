import { describe, expect, it } from 'vitest';

import { homeSection, mainNavEntries, navAccess, sectionAllowed, worksSales } from './nav-items';

describe('what a member may open', () => {
  it('counts every role but Hiring as sales work', () => {
    expect(worksSales(['hiring'])).toBe(false);
    expect(worksSales(['hiring', 'viewer'])).toBe(true);
    expect(worksSales(['owner'])).toBe(true);
    expect(worksSales(undefined)).toBe(false);
  });

  it('gives a Hiring-only member Hiring and Settings, and lands them on Hiring', () => {
    const access = navAccess('gt-sales', ['hiring'], true);
    expect(mainNavEntries(access).map((entry) => entry.section)).toEqual(['hiring', 'settings']);
    expect(sectionAllowed('leads', access)).toBe(false);
    expect(sectionAllowed('chat', access)).toBe(false);
    expect(sectionAllowed('settings', access)).toBe(true);
    expect(homeSection(access)).toBe('hiring');
  });

  it('gives an owner every page on GT Sales, and lands them on the dashboard', () => {
    const access = navAccess('gt-sales', ['owner'], true);
    expect(mainNavEntries(access).map((entry) => entry.section)).toEqual([
      'dashboard',
      'chat',
      'leads',
      'tasks',
      'mail',
      'hiring',
      'analytics',
      'reporting',
      'automations',
      'settings',
    ]);
    expect(homeSection(access)).toBe('dashboard');
  });

  it('keeps Hiring off the product sites and Ask AI off until it is switched on', () => {
    const access = navAccess('canadawide', ['owner'], false);
    expect(sectionAllowed('hiring', access)).toBe(false);
    expect(sectionAllowed('chat', access)).toBe(false);
  });
});

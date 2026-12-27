import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AnalyticsResponse } from '@gt-sales/contracts';

import { todayDay } from '../lib/dates';
import { utcToday, addDays } from './analytics/analytics-query';
import { Dashboard } from './dashboard';

const WORKSPACE = '10000000-0000-4000-8000-000000000001';
const TEAMMATE = '20000000-0000-4000-8000-000000000002';
const DAY = 86_400_000;

const navigation = vi.hoisted(() => {
  const state = {
    search: '',
    replace: vi.fn((url: string) => {
      state.search = url.split('?')[1] ?? '';
    }),
  };
  return state;
});

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: navigation.replace, push: vi.fn() }),
  usePathname: () => '/w/getcanadasim/dashboard',
  useSearchParams: () => new URLSearchParams(navigation.search),
}));

const mocks = vi.hoisted(() => ({
  listStaffTasks: vi.fn(),
  getLeadsSummary: vi.fn(),
  getAnalytics: vi.fn(),
  listPlans: vi.fn(),
  listWorkspaceMembers: vi.fn(),
}));

vi.mock('../lib/api', () => ({
  ...mocks,
  BackendError: class extends Error {
    constructor(readonly code: string) {
      super(code);
    }
  },
}));

vi.mock('./staff-session-provider', () => ({
  useStaffSession: () => ({
    accessToken: 'staff-token',
    workspaces: [{ id: WORKSPACE, slug: 'getcanadasim', roles: ['owner'] }],
  }),
}));

/** A calendar day `offset` days from the viewer's today, stored at noon UTC as tasks are. */
function dueAt(offset: number): string {
  return `${todayDay(new Date(Date.now() + offset * DAY))}T12:00:00.000Z`;
}

function task(id: string, title: string, offset: number, name: string, externalRef: string | null) {
  return {
    id,
    leadId: `9${id.slice(1)}`,
    title,
    dueAt: dueAt(offset),
    assignedActorId: null,
    status: 'open',
    completedAt: null,
    createdBy: '20000000-0000-4000-8000-000000000001',
    createdAt: '2026-10-20T09:00:00.000Z',
    updatedAt: '2026-10-20T09:00:00.000Z',
    lead: {
      id: `9${id.slice(1)}`,
      leadType: 'sim_order',
      stage: 'pending',
      contact: { fullName: name },
      externalRef,
    },
  };
}

const TODAY = utcToday();
const FROM = addDays(TODAY, -29);

const counts: AnalyticsResponse = {
  range: { from: FROM, to: TODAY, days: 30 },
  comparison: { from: addDays(FROM, -30), to: addDays(FROM, -1) },
  group: 'day',
  leadType: 'sim_order',
  kpis: {
    newLeads: { current: 12, previous: 8 },
    won: { current: 3, previous: 4 },
    paid: { current: 5, previous: 5 },
    followUps: { due: 4, overdue: 2 },
    documentsToReview: 6,
  },
  trend: [
    { bucket: FROM, current: 5, previous: 3 },
    { bucket: addDays(FROM, 1), current: 7, previous: 5 },
  ],
  stages: [
    { leadType: 'sim_order', stage: 'pending', total: 6 },
    { leadType: 'sim_order', stage: 'verified', total: 3 },
    { leadType: 'sim_order', stage: 'completed', total: 3 },
    { leadType: 'sim_order', stage: 'cancelled', total: 1 },
  ],
  sources: [
    { key: 'google', total: 7 },
    { key: '(none)', total: 5 },
  ],
  cities: [
    { key: 'Saskatoon', total: 6, won: 3 },
    { key: 'Edmonton', total: 4, won: 1 },
  ],
  sourceSales: [
    { key: 'google', total: 7, won: 2 },
    { key: '(none)', total: 5, won: 1 },
  ],
  timeToWin: {
    won: 3,
    medianDays: 2.5,
    buckets: [
      { key: 'same_day', total: 1 },
      { key: '1_3', total: 1 },
      { key: '4_7', total: 1 },
    ],
  },
  firstResponse: { leads: 12, medianHours: 3, withinHour: 4, withinDay: 10, never: 2 },
  arrivals: [
    { weekday: 2, hour: 12, total: 4 },
    { weekday: 2, hour: 13, total: 3 },
    { weekday: 6, hour: 20, total: 5 },
  ],
  openAge: [
    { key: 'under_1', total: 1 },
    { key: '1_2', total: 2 },
    { key: '3_6', total: 0 },
    { key: '7_13', total: 2 },
    { key: '14_29', total: 3 },
    { key: 'over_30', total: 1 },
  ],
  partners: [{ code: 'PT-7', name: 'Maple Study Abroad', total: 2 }],
  mix: {
    plans: [
      { planId: '70000000-0000-4000-8000-000000000001', name: 'Unlimited 50', total: 9 },
      { planId: null, name: 'No plan matched', total: 3 },
    ],
    delivery: [
      { key: 'esim', total: 8 },
      { key: 'pickup', total: 4 },
    ],
    leadTypes: [{ leadType: 'sim_order', total: 12 }],
  },
  statuses: {
    payment: [
      { key: 'paid', total: 5 },
      { key: 'pending', total: 7 },
    ],
    commission: [
      { key: 'received', total: 2 },
      { key: 'not_yet', total: 9 },
      { key: 'invoiced', total: 1 },
    ],
  },
  team: [
    { actorId: TEAMMATE, assigned: 7, won: 2, overdue: 2 },
    { actorId: null, assigned: 5, won: 1, overdue: 0 },
  ],
  requestId: '00000000-0000-4000-8000-000000000001',
};

const owner: AnalyticsResponse = {
  ...counts,
  commission: {
    byCurrency: [],
    earnedMinor: { current: 150_000, previous: 100_000 },
    expectedMinor: 42_050,
    wonWithoutCommission: 1,
    anyPlanHasCommission: true,
    wonDateBasis: 'status_change_else_created',
  },
  commissionTrend: [
    { bucket: FROM, earnedMinor: 50_000, byCurrency: [] },
    { bucket: addDays(FROM, 1), earnedMinor: 100_000, byCurrency: [] },
  ],
};

function resetMocks(analytics: AnalyticsResponse = owner) {
  for (const mock of Object.values(mocks)) mock.mockReset();
  navigation.search = '';
  navigation.replace.mockClear();
  mocks.listStaffTasks.mockResolvedValue({
    tasks: [],
    page: { page: 1, pageSize: 6, total: 0 },
    access: { contacts: true, manage: true },
  });
  mocks.getLeadsSummary.mockResolvedValue({
    types: [
      { leadType: 'partner_application', total: 5, unopened: 0, followUpsDue: 0 },
      { leadType: 'sim_order', total: 138, unopened: 0, followUpsDue: 2 },
    ],
    archived: 44,
    trash: 44,
    access: { contacts: true, manage: true },
    requestId: '00000000-0000-4000-8000-000000000001',
  });
  mocks.listWorkspaceMembers.mockResolvedValue({
    members: [{ actorId: TEAMMATE, displayName: 'Priya', roles: ['orders'], isSelf: false }],
    requestId: '00000000-0000-4000-8000-000000000001',
  });
  mocks.listPlans.mockResolvedValue({
    plans: [],
    requestId: '00000000-0000-4000-8000-000000000001',
  });
  mocks.getAnalytics.mockResolvedValue(analytics);
}

const leadsLink = (link: HTMLElement) =>
  new URL(link.getAttribute('href') ?? '', 'https://crm.test').searchParams;

const kpi = (name: string | RegExp) =>
  screen.getByRole('heading', { name }).closest('.crm-stat') ?? undefined;

describe('Dashboard analytics', () => {
  beforeEach(() => resetMocks());

  it('opens on the busiest type over the last 30 days against the previous period', async () => {
    render(<Dashboard workspaceSlug="getcanadasim" />);
    // The default type depends on the summary, which is still pending here.
    expect(mocks.getAnalytics).not.toHaveBeenCalled();
    await screen.findByRole('heading', { name: 'New orders' });
    expect(mocks.getAnalytics).toHaveBeenCalledTimes(1);
    expect(mocks.getAnalytics).toHaveBeenCalledWith('staff-token', WORKSPACE, {
      from: FROM,
      to: TODAY,
      compare: 'previous',
      group: 'day',
      leadType: 'sim_order',
    });
    const created = kpi('New orders');
    expect(created?.textContent).toContain('12');
    expect(created?.textContent).toContain('12');
    expect(kpi('Conversion rate')?.textContent).toContain('25%');
    expect(kpi('Open follow-ups')?.textContent).toContain('2 overdue');
    expect(screen.queryByRole('heading', { name: 'Carrier commission' })).toBeNull();
    expect(screen.queryByText('Documents to review')).toBeNull();
    // The KPI links to the Leads list filtered to the type and the period.
    const link = leadsLink(screen.getByRole('link', { name: /New orders/ }));
    expect(link.get('type')).toBe('sim_order');
    expect(link.get('where')).toContain('createdAt');
  });

  it('keeps the commission cards and chart off the dashboard, even for the owner', async () => {
    render(<Dashboard workspaceSlug="getcanadasim" />);
    await screen.findByRole('heading', { name: 'New orders' });
    for (const name of [
      'Commission earned',
      'Expected commission',
      'Won without a commission',
      'Carrier commission',
      'Commission earned over time',
    ]) {
      expect(screen.queryByRole('heading', { name })).toBeNull();
    }
  });

  it('hides every money card from a non-owner, whose response carries no money', async () => {
    resetMocks(counts);
    const view = render(<Dashboard workspaceSlug="getcanadasim" />);
    await screen.findByRole('heading', { name: 'New orders' });
    expect(screen.queryByRole('heading', { name: 'Commission earned' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Expected commission' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Commission earned over time' })).toBeNull();
    expect(view.container.textContent).not.toMatch(/\$\d/);
  });

  it('leaves out the money and mix blocks a site has nothing recorded for', async () => {
    resetMocks({
      ...counts,
      kpis: { ...counts.kpis, paid: { current: 0, previous: null } },
      mix: {
        plans: [{ planId: null, name: 'No plan matched', total: 12 }],
        delivery: [],
        leadTypes: [{ leadType: 'sim_order', total: 12 }],
      },
      statuses: {
        payment: [{ key: '(not set)', total: 12 }],
        commission: [{ key: '(not set)', total: 12 }],
      },
    });
    render(<Dashboard workspaceSlug="getcanadasim" />);
    await screen.findByRole('heading', { name: 'Where leads end up' });
    expect(kpi('New orders')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Paid' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Carrier commission' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'What customers choose' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Payment and commission status' })).toBeNull();
    // The follow-ups lead the page; the figures and the charts come after them.
    const followUps = screen.getByRole('heading', { name: 'Follow-ups due' });
    const trend = screen.getByRole('heading', { name: 'New leads over time' });
    for (const later of [kpi('New orders')!, trend]) {
      expect(
        followUps.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    }
  });

  it('draws each lower chart in its own form, its numbers readable as text', async () => {
    render(<Dashboard workspaceSlug="getcanadasim" />);
    // Where the 13 leads ended up: 3 won, 9 open, 1 that did not buy.
    const flow = await screen.findByRole('list', { name: 'Where leads end up' });
    expect(flow.textContent).toContain('Won3 · 23%');
    expect(flow.textContent).toContain('Still open9 · 69%');
    const open = within(flow).getByRole('list', { name: 'Still open, by stage' });
    const pending = within(open).getByRole('link', { name: /Pending/ });
    expect(leadsLink(pending).get('type')).toBe('sim_order');
    expect(leadsLink(pending).get('stage')).toBe('pending');
    expect(pending.textContent).toContain('6');

    // Open leads by age: 6 of 9 have waited a week or more.
    const age = screen.getByRole('list', { name: 'Open leads by days waiting' });
    expect(within(age).getAllByRole('listitem')).toHaveLength(6);
    expect(screen.getByText(/of 9 open leads have waited a week or more/).textContent).toMatch(
      /^6/,
    );

    // Arrivals fold into two-hour blocks: Tuesday noon has 4 + 3.
    expect(screen.getByText('Tuesday, 12 pm')).toBeTruthy();
    expect(
      within(screen.getByRole('table', { name: /by weekday and time of day/ })).getAllByRole('row'),
    ).toHaveLength(8);

    const cities = screen.getByRole('list', { name: 'Leads by city' });
    expect(within(cities).getAllByRole('listitem')[0]?.textContent).toContain('Saskatoon');
    const rates = screen.getByRole('list', { name: 'Win rate by source' });
    expect(
      within(rates)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(['Google29% 2 of 7', 'No UTM source20% 1 of 5']);
    expect(screen.getByRole('list', { name: 'SIM type' }).textContent).toContain('Physical SIM4');
    expect(screen.getByRole('list', { name: 'First reply' }).textContent).toContain('Same day6');

    expect(
      within(screen.getByRole('list', { name: 'Top sources' }))
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(['google7', 'No UTM source5']);
    const team = screen.getByRole('table', { name: 'Team' });
    const priya = within(team).getByRole('link', { name: 'Priya' });
    expect(leadsLink(priya).get('type')).toBe('sim_order');
    expect(leadsLink(priya).get('assignee')).toBe(TEAMMATE);
    const trend = screen.getByRole('table', { name: 'New leads over time' });
    expect(within(trend).getAllByRole('row')).toHaveLength(3);
  });

  it('opens a stage with the teammate and the period the dashboard shows', async () => {
    navigation.search = `period=custom&from=2026-11-01&to=2026-11-07&assignee=${TEAMMATE}&source=google`;
    render(<Dashboard workspaceSlug="getcanadasim" />);
    const flow = await screen.findByRole('list', { name: 'Where leads end up' });
    const link = leadsLink(within(flow).getByRole('link', { name: /Pending/ }));
    expect(link.get('assignee')).toBe(TEAMMATE);
    expect(JSON.parse(link.get('where') ?? '')).toEqual([
      { key: 'createdAt', op: 'gte', value: '2026-11-01T00:00:00Z' },
      { key: 'createdAt', op: 'lte', value: '2026-11-07T00:00:00Z' },
    ]);
    // The Leads page cannot filter by UTM source, so the card says so.
    expect(screen.getByText(/without the source filter/)).toBeTruthy();
  });

  it('leaves out a chart whose data the site does not record', async () => {
    resetMocks({
      ...counts,
      // Only imported history: nobody worked these leads in the CRM.
      firstResponse: { leads: 12, medianHours: 3, withinHour: 1, withinDay: 1, never: 11 },
      sourceSales: counts.sourceSales.map((entry) => ({ ...entry, won: 0 })),
      team: [{ actorId: null, assigned: 12, won: 3, overdue: 0 }],
      cities: [],
      arrivals: [],
      openAge: [],
    });
    render(<Dashboard workspaceSlug="getcanadasim" />);
    await screen.findByRole('heading', { name: 'Where leads end up' });
    for (const name of [
      'How fast we reply',
      'Which sources turn into sales',
      'Team',
      'Top cities',
      'When leads arrive',
      'Open leads waiting',
    ]) {
      expect(screen.queryByRole('heading', { name })).toBeNull();
    }
  });

  it('offers only the filters the site has data for, all in one panel', async () => {
    resetMocks({
      ...counts,
      sources: [],
      team: [{ actorId: null, assigned: 12, won: 3, overdue: 0 }],
      statuses: { payment: [{ key: '(not set)', total: 12 }], commission: [] },
    });
    render(<Dashboard workspaceSlug="getcanadasim" />);
    await screen.findByRole('heading', { name: 'New orders' });
    fireEvent.click(screen.getByRole('button', { name: /^Filters/ }));
    expect(await screen.findByRole('combobox', { name: 'Delivery' })).toBeTruthy();
    expect(screen.getByRole('form', { name: 'Add a field filter' })).toBeTruthy();
    for (const name of ['Source', 'Assigned to', 'Payment status'])
      expect(screen.queryByRole('combobox', { name })).toBeNull();
  });

  it('keeps every source on offer while one is picked, and clears filters but not the type', async () => {
    navigation.search = 'type=sim_order&source=google';
    mocks.getAnalytics.mockImplementation((_token, _workspace, query: { source?: string }) =>
      Promise.resolve(
        query.source
          ? { ...owner, sources: [{ key: 'google', total: 7 }] }
          : {
              ...owner,
              sources: [...owner.sources, { key: 'fb', total: 2 }],
            },
      ),
    );
    render(<Dashboard workspaceSlug="getcanadasim" />);
    await screen.findByRole('heading', { name: 'New orders' });
    fireEvent.click(screen.getByRole('button', { name: /^Filters/ }));
    const source = await screen.findByRole('combobox', { name: 'Source' });
    expect(within(source).getByRole('option', { name: 'Facebook (fb)' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Clear all', hidden: true }));
    expect(navigation.search).toBe('type=sim_order');
  });

  it('switches the lead type and the common periods in one click', async () => {
    render(<Dashboard workspaceSlug="getcanadasim" />);
    await screen.findByRole('heading', { name: 'New orders' });
    const types = screen.getByRole('group', { name: 'Lead type' });
    expect(
      within(types).getByRole('button', { name: 'SIM order' }).getAttribute('aria-pressed'),
    ).toBe('true');
    fireEvent.click(within(types).getByRole('button', { name: 'All' }));
    expect(navigation.search).toBe('type=all');
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Quick ranges' })).getByRole('button', {
        name: '7 days',
      }),
    );
    expect(navigation.search).toBe('period=7d');
  });

  it('writes the period, comparison and filters to the URL', async () => {
    const view = render(<Dashboard workspaceSlug="getcanadasim" />);
    await screen.findByRole('heading', { name: 'New orders' });
    const periodButton = () => screen.getByRole('button', { name: /change the period/ });
    fireEvent.click(periodButton());
    fireEvent.click(
      within(await screen.findByRole('group', { name: 'Period' })).getByRole('button', {
        name: 'Last 7 days',
      }),
    );
    expect(navigation.replace).toHaveBeenLastCalledWith('/w/getcanadasim/dashboard?period=7d', {
      scroll: false,
    });
    view.rerender(<Dashboard workspaceSlug="getcanadasim" />);
    expect(screen.queryByRole('group', { name: 'Group by' })).toBeNull();
    fireEvent.click(periodButton());
    fireEvent.change(await screen.findByRole('combobox', { name: 'Compare with' }), {
      target: { value: 'none' },
    });
    view.rerender(<Dashboard workspaceSlug="getcanadasim" />);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    fireEvent.click(screen.getByRole('button', { name: /^Filters/ }));
    fireEvent.change(await screen.findByRole('combobox', { name: 'Delivery' }), {
      target: { value: 'pickup' },
    });
    expect(navigation.search).toBe('period=7d&compare=none&delivery=pickup');
    view.rerender(<Dashboard workspaceSlug="getcanadasim" />);
    await waitFor(() =>
      expect(mocks.getAnalytics).toHaveBeenLastCalledWith('staff-token', WORKSPACE, {
        from: addDays(TODAY, -6),
        to: TODAY,
        compare: 'none',
        group: 'day',
        leadType: 'sim_order',
        delivery: 'pickup',
      }),
    );
    // The active filter shows as a chip with its own remove button.
    fireEvent.click(screen.getByRole('button', { name: 'Remove Delivery: Physical SIM' }));
    expect(navigation.search).toBe('period=7d&compare=none');
  });

  it('takes a custom range from the calendar', async () => {
    render(<Dashboard workspaceSlug="getcanadasim" />);
    await screen.findByRole('heading', { name: 'New orders' });
    fireEvent.click(screen.getByRole('button', { name: /choose a custom range/ }));
    // Each month is a labelled group of day buttons, not an ARIA grid.
    expect(screen.queryByRole('grid')).toBeNull();
    expect(screen.getAllByRole('group', { name: /^[A-Za-z]+ \d{4}$/ }).length).toBeGreaterThan(0);
    fireEvent.change(await screen.findByLabelText('From'), { target: { value: '2026-09-01' } });
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-08-01' } });
    expect(screen.getByRole('button', { name: 'Apply range' })).toHaveProperty('disabled', true);
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-09-30' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply range' }));
    expect(navigation.search).toBe('period=custom&from=2026-09-01&to=2026-09-30');
  });

  it('reads a shared URL: all types, no comparison', async () => {
    navigation.search = 'period=custom&from=2026-09-01&to=2026-09-30&type=all&compare=none';
    resetMocks({ ...owner, comparison: null, leadType: null });
    navigation.search = 'period=custom&from=2026-09-01&to=2026-09-30&type=all&compare=none';
    render(<Dashboard workspaceSlug="getcanadasim" />);
    // React has started both effects, before the summary promise resolves.
    expect(mocks.getLeadsSummary).toHaveBeenCalledTimes(1);
    expect(mocks.getAnalytics).toHaveBeenCalledTimes(1);
    await screen.findByRole('heading', { name: 'New leads' });
    expect(mocks.getAnalytics).toHaveBeenCalledTimes(1);
    expect(mocks.getAnalytics).toHaveBeenCalledWith('staff-token', WORKSPACE, {
      from: '2026-09-01',
      to: '2026-09-30',
      compare: 'none',
      group: 'day',
    });
    expect(
      within(screen.getByRole('group', { name: 'Lead type' }))
        .getByRole('button', { name: 'All' })
        .getAttribute('aria-pressed'),
    ).toBe('true');
  });

  it('says when the analytics could not load', async () => {
    mocks.getAnalytics.mockRejectedValue(new Error('boom'));
    render(<Dashboard workspaceSlug="getcanadasim" />);
    expect((await screen.findByRole('alert')).textContent).toMatch(/couldn't load the dashboard/);
  });
});

describe('Dashboard KPI comparison chips', () => {
  beforeEach(() => resetMocks());

  const chip = (name: string) => kpi(name)?.querySelector('[data-slot="kpi-delta"]') ?? null;

  it('shows the difference against the previous period, with the exact words for a screen reader', async () => {
    render(<Dashboard workspaceSlug="getcanadasim" />);
    await screen.findByRole('heading', { name: 'New orders' });
    // 12 against 8.
    expect(chip('New orders')?.textContent).toContain('+4 vs previous');
    expect(chip('New orders')?.textContent).toContain('4 more than the previous period');
    expect(chip('New orders')?.className).toContain('text-emerald-700');
    // 3 against 4.
    expect(chip('Won')?.textContent).toContain('\u22121 vs previous');
    expect(chip('Won')?.textContent).toContain('1 fewer than the previous period');
    expect(chip('Won')?.className).toContain('text-rose-700');
    // Conversion: 25 % against 50 %, in points.
    expect(chip('Conversion rate')?.textContent).toContain('\u221225 pts vs previous');
    // 5 against 5.
    expect(chip('Paid')?.textContent).toContain('No change');
    expect(chip('Paid')?.className).toContain('text-muted-foreground');
    expect(kpi('New orders')?.textContent).not.toContain('comparison period');
  });

  it('says "last year" when comparing with the same period last year', async () => {
    navigation.search = 'compare=last_year';
    render(<Dashboard workspaceSlug="getcanadasim" />);
    await screen.findByRole('heading', { name: 'New orders' });
    expect(chip('New orders')?.textContent).toContain('+4 vs last year');
    expect(chip('New orders')?.textContent).toContain('more than the same period last year');
  });

  it('hides the chip when both periods are 0 and when nothing is compared', async () => {
    resetMocks({
      ...counts,
      kpis: {
        ...counts.kpis,
        won: { current: 0, previous: 0 },
        paid: { current: 5, previous: null },
      },
    });
    render(<Dashboard workspaceSlug="getcanadasim" />);
    await screen.findByRole('heading', { name: 'New orders' });
    expect(chip('Won')).toBeNull();
    expect(chip('Paid')).toBeNull();
    expect(chip('New orders')).not.toBeNull();
  });

  it('compares the conversion rate to the decimal place the tile shows', async () => {
    // 12.5 % (5 of 40) against 12.4 % (31 of 250): the tiles differ, so the chip must too.
    resetMocks({
      ...counts,
      kpis: {
        ...counts.kpis,
        newLeads: { current: 40, previous: 250 },
        won: { current: 5, previous: 31 },
      },
    });
    render(<Dashboard workspaceSlug="getcanadasim" />);
    await screen.findByRole('heading', { name: 'New orders' });
    expect(chip('Conversion rate')?.textContent).toContain('+0.1 pts vs previous');
  });

  it('lays the four tiles out two by two on phones', async () => {
    const view = render(<Dashboard workspaceSlug="getcanadasim" />);
    await screen.findByRole('heading', { name: 'New orders' });
    const strip = view.container.querySelector('[data-slot="key-figures-grid"]');
    expect(strip?.className).toContain('grid-cols-2');
    expect(strip?.className).toContain('lg:grid-cols-4');
    expect(strip?.querySelectorAll('.crm-stat')).toHaveLength(4);
  });
});

describe('Dashboard empty chart', () => {
  beforeEach(() => resetMocks());

  it('shows an empty state instead of a flat line when every point is 0', async () => {
    resetMocks({
      ...counts,
      trend: [
        { bucket: FROM, current: 0, previous: 0 },
        { bucket: addDays(FROM, 1), current: 0, previous: 0 },
      ],
    });
    render(<Dashboard workspaceSlug="getcanadasim" />);
    expect(await screen.findByText('No new leads in this period')).toBeTruthy();
    expect(screen.getByText('Try a longer period to see the trend.')).toBeTruthy();
  });

  it('draws the chart when there is data', async () => {
    render(<Dashboard workspaceSlug="getcanadasim" />);
    await screen.findByRole('heading', { name: 'New orders' });
    expect(screen.queryByText('No new leads in this period')).toBeNull();
  });
});

describe('Dashboard follow-ups due', () => {
  beforeEach(() => resetMocks());

  it('lists the team’s follow-ups due, most overdue first, each linking to its lead', async () => {
    mocks.listStaffTasks.mockResolvedValue({
      tasks: [
        task(
          '50000000-0000-4000-8000-000000000001',
          'Check visa status',
          -2,
          'Arjun Patel',
          'MS-101',
        ),
        task('50000000-0000-4000-8000-000000000002', 'Ship the SIM', 0, 'Kept Person', null),
      ],
      page: { page: 1, pageSize: 6, total: 8 },
      access: { contacts: true, manage: true },
    });
    render(<Dashboard workspaceSlug="getcanadasim" />);

    const first = await screen.findByRole('link', { name: /Arjun Patel/ });
    expect(mocks.listStaffTasks).toHaveBeenCalledWith('staff-token', WORKSPACE, {
      assignee: 'all',
      status: 'active',
      dueBy: todayDay(),
      plain: 'include',
      pageSize: 6,
    });
    expect(first.getAttribute('href')).toBe(
      '/w/getcanadasim/leads/90000000-0000-4000-8000-000000000001',
    );
    expect(first.textContent).toContain('Overdue by 2 days');
    expect(screen.getByRole('link', { name: /Kept Person/ }).textContent).toContain('SIM order');
    expect(screen.getByLabelText('8 due')).toBeTruthy();
    expect(screen.getByText(/2 of 8 shown/)).toBeTruthy();
    expect(
      screen.getByRole('link', { name: 'Open the follow-ups in Leads' }).getAttribute('href'),
    ).toBe('/w/getcanadasim/leads?due=1');
  });

  it('lists a plain task with “No lead”, linking nowhere', async () => {
    mocks.listStaffTasks.mockResolvedValue({
      tasks: [
        {
          ...task('50000000-0000-4000-8000-000000000003', 'Call the supplier', 0, 'x', null),
          leadId: null,
          lead: null,
        },
      ],
      page: { page: 1, pageSize: 6, total: 1 },
      access: { contacts: true, manage: true },
    });
    render(<Dashboard workspaceSlug="getcanadasim" />);
    const item = (await screen.findByText('Call the supplier')).closest('li');
    if (!item) throw new Error('no item');
    expect(item.textContent).toContain('No lead');
    expect(item.querySelector('a')).toBeNull();
  });

  it('tells a role without lead tasks why the card is empty', async () => {
    const { BackendError } = await import('../lib/api');
    mocks.listStaffTasks.mockRejectedValue(new BackendError('permission_denied', 403, 'x'));
    render(<Dashboard workspaceSlug="getcanadasim" />);
    expect(
      await screen.findByText(
        'Your role does not include lead tasks. Ask the owner if you need them.',
      ),
    ).toBeTruthy();
  });
});

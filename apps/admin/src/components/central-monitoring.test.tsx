import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

import { CentralActivity } from './central-activity';
import { CentralAiUsage } from './central-ai-usage';
import { CentralJobs } from './central-jobs';
import { CentralStaffActivity } from './central-staff-activity';

const api = vi.hoisted(() => ({
  centralActivity: vi.fn(),
  centralPeople: vi.fn(),
  getAiUsage: vi.fn(),
  listWorkspaceJobs: vi.fn(),
  retryWorkspaceJob: vi.fn(),
  resolveUncertainWorkspaceJob: vi.fn(),
}));
const workspaces = vi.hoisted(() =>
  ['North', 'South', 'East'].map((name) => ({
    id: name.toLowerCase(),
    slug: name.toLowerCase(),
    name,
    roles: [name === 'East' ? 'viewer' : 'owner'],
  })),
);
vi.mock('./staff-session-provider', () => ({
  useStaffSession: () => ({ accessToken: 'token', workspaces }),
}));
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams('person=p1'),
}));
vi.mock('./central-sites', () => {
  const answer = { data: { workspaces } };
  return { useCentralSites: () => answer };
});
vi.mock('../lib/api', () => ({ ...api, BackendError: class extends Error {} }));

beforeEach(() => {
  vi.resetAllMocks();
});

const job = (id: string, extra = {}) => ({
  id,
  jobType: 'lead_customer_email',
  status: 'failed',
  attempts: 5,
  availableAt: '2026-12-01T00:00:00.000Z',
  leaseExpiresAt: null,
  lastErrorCode: 'max_attempts_exhausted',
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  ...extra,
});

it('lists the jobs that went wrong, hides settled ones and retries on the right site', async () => {
  const jobs: Record<string, unknown[]> = {
    north: [
      job('a'),
      job('b', { lastErrorCode: 'staff_confirmed_not_delivered' }),
      job('c', { status: 'pending', lastErrorCode: null }),
    ],
    south: [job('d', { status: 'uncertain', lastErrorCode: 'odd_code' })],
    east: [job('e')],
  };
  api.listWorkspaceJobs.mockImplementation(async (_token: string, id: string) => ({
    jobs: jobs[id],
    canRetry: id !== 'east',
  }));
  render(<CentralJobs />);
  expect(await screen.findByRole('heading', { name: '3 jobs need attention' })).toBeTruthy();
  expect(screen.getByText(/^1 waiting or running normally/)).toBeTruthy();
  const table = screen.getByRole('table', { name: 'Jobs that went wrong' });
  expect(within(table).getAllByRole('row')).toHaveLength(4);
  expect(table.textContent).toContain('Odd code');
  // East only lets this person look.
  expect(screen.queryByRole('button', { name: 'Retry Email to a customer, East' })).toBeNull();

  jobs['north'] = [];
  fireEvent.click(screen.getByRole('button', { name: 'Retry Email to a customer, North' }));
  await waitFor(() => expect(api.retryWorkspaceJob).toHaveBeenCalledWith('token', 'north', 'a'));
  expect(await screen.findByRole('heading', { name: '2 jobs need attention' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Not delivered' }));
  await waitFor(() =>
    expect(api.resolveUncertainWorkspaceJob).toHaveBeenCalledWith('token', 'south', 'd', false),
  );
});

it('shows settled jobs only when asked', async () => {
  api.listWorkspaceJobs.mockImplementation(async (_token: string, id: string) => ({
    jobs: id === 'north' ? [job('b', { lastErrorCode: 'staff_confirmed_not_delivered' })] : [],
    canRetry: true,
  }));
  render(<CentralJobs />);
  expect(await screen.findByText('Nothing has gone wrong.')).toBeTruthy();
  fireEvent.click(screen.getByRole('checkbox', { name: 'Show 1 already settled' }));
  expect(screen.getByRole('table').textContent).toContain('Marked not delivered by staff');
  expect(screen.getByRole('heading', { name: '0 jobs need attention' })).toBeTruthy();
});

it('adds one person up across the sites the caller owns', async () => {
  const usage = (turns: number, cost: number | undefined, lastUsedAt: string) => ({
    period: 30,
    totals: { turns, inputTokens: 1, outputTokens: 1, failedTurns: 1 },
    members: [
      { actorId: 'p1', displayName: 'Rana', turns, inputTokens: 1, outputTokens: 1, lastUsedAt },
    ],
    ...(cost === undefined
      ? {}
      : {
          cost: {
            currency: 'USD',
            priced: true,
            totalMicroUsd: cost,
            unpricedTurns: 0,
            members: [{ actorId: 'p1', costMicroUsd: cost, unpricedTurns: 0 }],
          },
        }),
  });
  api.getAiUsage.mockImplementation(async (_token: string, id: string) =>
    id === 'north'
      ? usage(4, 1_500_000, '2026-12-02T12:00:00.000Z')
      : usage(3, undefined, '2026-12-20T12:00:00.000Z'),
  );
  render(<CentralAiUsage />);
  const people = await screen.findByRole('table', { name: 'AI usage by person' });
  const [, row] = within(people).getAllByRole('row');
  expect(row?.textContent).toContain('Rana');
  expect(row?.textContent).toContain('North, South');
  expect(row?.textContent).toContain('7');
  expect(row?.textContent).toContain('$1.50');
  expect(screen.getByText(/3 questions could not be priced/)).toBeTruthy();
  expect(api.getAiUsage).not.toHaveBeenCalledWith('token', 'east', expect.anything());

  fireEvent.change(screen.getByRole('combobox', { name: 'Period' }), { target: { value: '7' } });
  await waitFor(() => expect(api.getAiUsage).toHaveBeenCalledWith('token', 'north', { period: 7 }));
});

it('says who changed what, and carries on from the last row', async () => {
  const entry = (id: string, extra = {}) => ({
    id,
    workspaceId: 'north',
    at: '2026-12-01T00:00:00.000Z',
    action: 'plan.updated',
    actorName: 'Rana',
    actorLabel: 'staff actor',
    subject: 'Basic 20 GB',
    switchedOn: null,
    leadId: null,
    ...extra,
  });
  api.centralActivity.mockImplementation(
    async (_token: string, query: { kind: string; cursor?: string }) => {
      if (query.kind === 'records')
        return {
          entries: [entry('r', { action: 'lead.note_added', subject: null, leadId: 'lead-1' })],
          nextCursor: null,
        };
      return query.cursor
        ? {
            entries: [entry('3', { action: 'new.kind_of_thing', actorName: null, subject: null })],
            nextCursor: null,
          }
        : {
            entries: [
              entry('1'),
              entry('2', {
                action: 'automation.toggled',
                subject: 'sim_order_dispatched',
                switchedOn: false,
              }),
              entry('x', { workspaceId: 'gone' }),
            ],
            nextCursor: '5_id',
          };
    },
  );
  render(<CentralActivity />);
  const table = await screen.findByRole('table', { name: 'Activity' });
  expect(table.textContent).toContain('Changed plan Basic 20 GB');
  expect(table.textContent).toContain('Turned off automation Sim order dispatched');
  expect(within(table).getAllByRole('row')).toHaveLength(3);

  fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
  await waitFor(() => expect(within(table).getAllByRole('row')).toHaveLength(4));
  expect(api.centralActivity).toHaveBeenLastCalledWith('token', {
    kind: 'settings',
    cursor: '5_id',
  });
  expect(table.textContent).toContain('New kind of thing');
  expect(table.textContent).toContain('Unnamed staff member');
  expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull();

  fireEvent.change(screen.getByRole('combobox', { name: 'Kind of activity' }), {
    target: { value: 'records' },
  });
  const link = await screen.findByRole('link', { name: 'Open lead' });
  expect(link.getAttribute('href')).toBe('/w/north/leads/lead-1');
});

it('shows one person’s logins and changes, then only the logins', async () => {
  const member = (actorId: string, displayName: string) => ({
    membershipId: `m-${actorId}`,
    actorId,
    displayName,
    roles: ['leads'],
    isSelf: false,
  });
  api.centralPeople.mockResolvedValue({
    sites: [
      { workspaceId: 'north', members: [member('p1', 'Rana'), member('p2', 'Omar')] },
      { workspaceId: 'east', members: [member('p3', 'Not mine')] },
    ],
  });
  const row = (id: string, extra: object) => ({
    id,
    workspaceId: 'north',
    at: '2026-12-01T00:00:00.000Z',
    actorName: 'Rana',
    actorLabel: 'staff',
    subject: null,
    switchedOn: null,
    stage: null,
    leadId: null,
    ...extra,
  });
  const login = row('s', { workspaceId: null, action: 'staff.signed_in' });
  api.centralActivity.mockImplementation(async (_token: string, query: { kind: string }) => ({
    entries:
      query.kind === 'sign_ins'
        ? [login]
        : [row('l', { action: 'lead.updated', stage: 'Won', leadId: 'lead-1' }), login],
    nextCursor: null,
  }));
  render(<CentralStaffActivity />);
  const table = await screen.findByRole('table', { name: 'Activity' });
  expect(table.textContent).toContain('Moved a lead to Won');
  expect(table.textContent).toContain('Logged in');
  expect(api.centralActivity).toHaveBeenLastCalledWith('token', { kind: 'staff', actorId: 'p1' });
  const people = screen.getByRole('combobox', { name: 'Filter by person' });
  expect(
    within(people)
      .getAllByRole('option')
      .map((option) => option.textContent),
  ).toEqual(['Everyone', 'Omar', 'Rana']);

  fireEvent.change(screen.getByRole('combobox', { name: 'What to show' }), {
    target: { value: 'sign_ins' },
  });
  await waitFor(() => expect(screen.getByRole('table').textContent).not.toContain('Moved a lead'));
  fireEvent.change(people, { target: { value: '' } });
  await waitFor(() =>
    expect(api.centralActivity).toHaveBeenLastCalledWith('token', { kind: 'sign_ins' }),
  );
});

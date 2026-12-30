import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type {
  DailyReportSession,
  DailyReportTotals,
  MyDailyReportResponse,
} from '@gt-sales/contracts';

import { dailyReportsClient } from '../../lib/api';
import { MyReports } from './my-reports';
import { TeamReports } from './team-reports';

const DATE = '2026-01-15';
const AT = `${DATE}T14:00:00.000Z`;
const ID = '00000000-0000-4000-8000-00000000f892';
const totals: DailyReportTotals = {
  leadsWorked: 0,
  stageMoves: 0,
  leadsCreated: 0,
  leadUpdates: 0,
  notes: 0,
  tasksCreated: 0,
  tasksCompleted: 0,
  emails: 0,
  calls: 0,
  actions: 0,
  stages: [],
};
const session: DailyReportSession = {
  id: ID,
  date: DATE,
  checkedInAt: AT,
  checkedOutAt: null,
  durationSeconds: 60,
  totals,
  activity: [],
  notes: { challenges: 'Need an updated price', nextSteps: '' },
};

function view(
  active: DailyReportSession | null,
  submitted?: DailyReportSession,
): MyDailyReportResponse {
  return {
    date: DATE,
    today: DATE,
    asOf: AT,
    active,
    requestId: ID,
    day: {
      date: DATE,
      status: active ? 'working' : submitted ? 'submitted' : 'missing',
      checkedInAt: active?.checkedInAt ?? submitted?.checkedInAt ?? null,
      durationSeconds: active?.durationSeconds ?? submitted?.durationSeconds ?? 0,
      totals,
      sessions: active ? [active] : submitted ? [submitted] : [],
    },
  };
}

describe('My reports', () => {
  it('checks in, recovers a draft, saves new notes, and submits the session', async () => {
    type StaffApi = ReturnType<typeof dailyReportsClient>;
    const closed = {
      ...session,
      checkedOutAt: `${DATE}T15:00:00.000Z`,
      durationSeconds: 3600,
      notes: { challenges: 'Need an updated price', nextSteps: 'Confirm pricing' },
    };
    const myDailyReport = vi
      .fn<StaffApi['myDailyReport']>()
      .mockResolvedValueOnce(view(null))
      .mockResolvedValueOnce(view(session))
      .mockResolvedValue(view(null, closed));
    const dailyReportCheckIn = vi.fn<StaffApi['dailyReportCheckIn']>().mockResolvedValue({
      sessionId: ID,
      date: DATE,
      requestId: ID,
    });
    const saveDailyReportDraft = vi.fn<StaffApi['saveDailyReportDraft']>().mockResolvedValue({
      notes: closed.notes,
      requestId: ID,
    });
    const dailyReportCheckout = vi.fn<StaffApi['dailyReportCheckout']>().mockResolvedValue({
      session: closed,
      requestId: ID,
    });
    const api = {
      myDailyReport,
      dailyReportCheckIn,
      saveDailyReportDraft,
      dailyReportCheckout,
    };
    render(<MyReports api={api} workspaceId={ID} workspaceSlug="fixtures" />);

    fireEvent.click(await screen.findByRole('button', { name: 'Check in' }));
    expect(dailyReportCheckIn).toHaveBeenCalledWith(ID);
    const challenges = await screen.findByRole('textbox', { name: /^Challenges/ });
    expect(challenges).toHaveProperty('value', 'Need an updated price');
    fireEvent.change(screen.getByRole('textbox', { name: /^Next steps/ }), {
      target: { value: 'Confirm pricing' },
    });
    await waitFor(() => expect(saveDailyReportDraft).toHaveBeenCalledWith(ID, ID, closed.notes));
    fireEvent.click(screen.getByRole('button', { name: 'Check out' }));
    const dialog = screen.getByRole('dialog', { name: 'Review and check out' });
    expect(within(dialog).getByText('Confirm pricing')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Submit report and check out' }));
    await screen.findByRole('button', { name: 'Check in' });
    expect(dailyReportCheckout).toHaveBeenCalledWith(ID, ID, closed.notes);
    expect(screen.getByText(/1h 00m · 0 leads/)).toBeTruthy();
  });
});

describe('Team reports', () => {
  it('filters employees and opens the submitted notes for the selected day', async () => {
    const api = dailyReportsClient('test');
    const member = { actorId: ID, displayName: 'Sam', role: 'leads' as const };
    const { day } = view(null, { ...session, checkedOutAt: `${DATE}T14:01:00.000Z` });
    vi.spyOn(api, 'dailyReportTeam').mockResolvedValue({
      date: DATE,
      today: DATE,
      asOf: AT,
      requestId: ID,
      members: [{ ...member, day, carryover: null }],
    });
    const load = vi
      .spyOn(api, 'dailyReportMember')
      .mockResolvedValue({ member, day, requestId: ID });
    render(<TeamReports api={api} workspaceId={ID} workspaceSlug="fixtures" />);
    const status = await screen.findByLabelText('Filter by status');
    fireEvent.change(status, { target: { value: 'working' } });
    expect(screen.getByText('No employees match these filters.')).toBeTruthy();
    fireEvent.change(status, { target: { value: 'submitted' } });
    fireEvent.click(screen.getByRole('button', { name: 'Open report for Sam' }));
    expect(await screen.findByText('Need an updated price')).toBeTruthy();
    expect(load).toHaveBeenCalledWith(ID, ID, DATE);
  });
});

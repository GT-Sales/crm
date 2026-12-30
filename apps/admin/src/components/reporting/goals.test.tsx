import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { dailyReportsClient } from '../../lib/api';
import { Goals } from './goals';
import { Leaderboard } from './performance';

const id = '26000000-0000-4000-8000-00000000f803';
const sam = { actorId: id, name: 'Sam' };
describe('Agent reporting', () => {
  it('assigns recurring goals as manager without requesting rates or submitting a commission', async () => {
    const api = dailyReportsClient('test');
    const admin = vi.spyOn(api, 'agentGoalAdministration');
    vi.spyOn(api, 'agentTeamGoals').mockResolvedValue({ agents: [sam], goals: [], requestId: id });
    const create = vi.spyOn(api, 'createAgentGoal').mockResolvedValue({ requestId: id });
    render(
      <Goals workspaceId={id} workspaceSlug="fixture" api={api} owner={false} settings={false} />,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Assign goal' }));
    const modal = within(screen.getByRole('dialog'));
    expect(modal.queryByText(/commission/i)).toBeNull();
    fireEvent.click(modal.getByLabelText('Repeat each period'));
    fireEvent.click(modal.getByRole('button', { name: 'Assign goal' }));
    await waitFor(() =>
      expect(create).toHaveBeenCalledWith(id, {
        actorId: id,
        period: 'monthly',
        renew: true,
        target: 20,
      }),
    );
    expect(admin).not.toHaveBeenCalled();
  });
  it('switches ranking periods and displays only agent conversion totals', async () => {
    const api = dailyReportsClient('test');
    const load = vi
      .spyOn(api, 'agentLeaderboard')
      .mockImplementation(async (_workspace, { period = 'monthly' }) => ({
        period,
        requestId: id,
        entries: [{ ...sam, conversions: period === 'weekly' ? 4 : 7, rank: 1 }],
      }));
    render(<Leaderboard api={api} workspaceId={id} workspaceSlug="fixture" />);
    expect(await screen.findByText('7')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Weekly' }));
    expect(await screen.findByText('4')).toBeTruthy();
    expect(load).toHaveBeenLastCalledWith(id, { period: 'weekly' });
    expect(screen.queryByText(/commission|target|paid/i)).toBeNull();
  });
});

import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import AutomationsPage from './page';

vi.mock('../../../../components/automations/automations-list', () => ({
  SiteAutomations: ({ workspaceSlug }: { workspaceSlug: string }) => (
    <p>flows for {workspaceSlug}</p>
  ),
}));

describe('AutomationsPage', () => {
  it('shows the automations of the website in the address', async () => {
    render(await AutomationsPage({ params: Promise.resolve({ workspace: 'canadawide' }) }));
    expect(screen.getByText('flows for canadawide')).toBeTruthy();
  });
});

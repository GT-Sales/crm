import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { StaffWorkspace } from '@gt-sales/contracts';

import { WorkspaceSwitcher } from './workspace-switcher';

const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));

const PNG = 'data:image/png;base64,iVBORw0KGgo=';
const site = (
  slug: string,
  name: string,
  branding: StaffWorkspace['branding'],
): StaffWorkspace => ({
  id: '00000000-0000-4000-8000-000000000001',
  slug,
  name,
  membershipId: '00000000-0000-4000-8000-000000000002',
  roles: ['owner'],
  branding,
});

const getCanadaSim = site('getcanadasim', 'Get Canada Sim', { accentColor: null, logo: PNG });
const canadaWide = site('canadawide', 'CanadaWide', { accentColor: '#0f766e', logo: null });

describe('WorkspaceSwitcher', () => {
  it("shows the open site's logo and each site's mark in the menu", () => {
    const { container } = render(
      <WorkspaceSwitcher
        currentWorkspace={getCanadaSim}
        currentSection="leads"
        workspaces={[getCanadaSim, canadaWide]}
      />,
    );
    const trigger = screen.getByRole('button', { name: 'Switch site' });
    expect(trigger.querySelector('img')?.getAttribute('src')).toBe(PNG);
    expect(container.querySelector('svg.lucide-globe2')).toBeNull();

    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
    const menu = screen.getByRole('menu');
    const items = within(menu).getAllByRole('menuitem');
    expect(items.map((item) => item.textContent)).toEqual(['Get Canada Sim', 'CCanadaWide']);
    expect(items[0]?.querySelector('img')?.getAttribute('src')).toBe(PNG);
  });
});

const central = vi.hoisted(() => vi.fn());
vi.mock('../lib/api', () => ({ getCentralSession: central }));

it('checks for the central entry only on opening the switcher', async () => {
  central.mockResolvedValue({ capabilities: { centralAccess: true } });
  render(
    <WorkspaceSwitcher
      accessToken="session"
      currentWorkspace={getCanadaSim}
      currentSection="leads"
      workspaces={[getCanadaSim]}
    />,
  );
  expect(central).not.toHaveBeenCalled();
  fireEvent.pointerDown(screen.getByRole('button', { name: 'Switch site' }), {
    button: 0,
    ctrlKey: false,
  });
  fireEvent.click(await screen.findByText('Central admin'));
  expect(central).toHaveBeenCalledWith('session');
  expect(push).toHaveBeenCalledWith('/central');
});

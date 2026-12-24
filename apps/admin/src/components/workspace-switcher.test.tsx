import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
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

const { central, BackendError } = vi.hoisted(() => ({
  central: vi.fn(),
  BackendError: class extends Error {
    constructor(
      readonly code: string,
      readonly status: number,
    ) {
      super(code);
    }
  },
}));
vi.mock('../lib/api', () => ({ getCentralSession: central, BackendError }));

function open(token: string, roles: StaffWorkspace['roles']) {
  const site = { ...getCanadaSim, roles };
  render(
    <WorkspaceSwitcher
      accessToken={token}
      currentWorkspace={site}
      currentSection="leads"
      workspaces={[site]}
    />,
  );
  const asked = central.mock.calls.length;
  fireEvent.pointerDown(screen.getByRole('button', { name: 'Switch site' }), {
    button: 0,
    ctrlKey: false,
  });
  return asked;
}

describe('the central admin entry', () => {
  beforeEach(() => {
    central.mockReset();
  });

  it('is there for an owner as soon as the menu opens, before any answer', () => {
    central.mockReturnValue(new Promise(() => {}));
    expect(open('owner-waiting', ['owner'])).toBe(0);
    fireEvent.click(screen.getByText('Central admin'));
    expect(push).toHaveBeenCalledWith('/central');
  });

  it('is gone the next time for an owner without access, not mid-menu', async () => {
    central.mockRejectedValue(new BackendError('permission_denied', 403));
    open('owner-denied', ['owner']);
    await waitFor(() => expect(central).toHaveBeenCalledTimes(1));
    await act(async () => {});
    expect(screen.getByText('Central admin')).toBeDefined();
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Switch site' }), {
      button: 0,
      ctrlKey: false,
    });
    expect(screen.getByRole('menu')).toBeDefined();
    expect(screen.queryByText('Central admin')).toBeNull();
    expect(central).toHaveBeenCalledTimes(1);
  });

  it('asks for anyone else only on opening, and shows the entry on a yes', async () => {
    central.mockResolvedValue({ capabilities: { centralAccess: true } });
    expect(open('agent', ['leads'])).toBe(0);
    expect(screen.queryByText('Central admin')).toBeNull();
    expect(await screen.findByText('Central admin')).toBeDefined();
  });
});

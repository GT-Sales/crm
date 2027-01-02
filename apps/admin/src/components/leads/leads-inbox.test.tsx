import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildPropertyCatalog,
  codePropertyCatalog,
  DEFAULT_LEAD_VIEW_STATE,
  savedViewStateSchema,
  type PlanOption,
  type SavedView,
  type SiteProperty,
} from '@gt-sales/contracts';

import { todayDay } from '../../lib/dates';
import { openLeadSearch, peekLeadSearch, takeLeadSearch } from '../../lib/lead-search-handoff';
import { catalogFromModel } from '../properties/use-property-model';
import { filterQueryForLeadType, inboxSearch, parseInboxQuery } from './inbox-query';
import { siteTableDefaults } from './inbox-url';
import { LeadsInbox } from './leads-inbox';

const WORKSPACE = '10000000-0000-4000-8000-000000000001';
/** A viewer who turned every built-in column on and no property column. */
const NO_COLUMN_CHOICE = JSON.stringify({ hide: [], columns: [] });

// `replace` moves the mocked URL, as the real router does, so a re-render
// reads the filters it just wrote.
const navigation = vi.hoisted(() => {
  const state = {
    search: '',
    push: vi.fn(),
    replace: vi.fn((url: string) => {
      state.search = url.split('?')[1] ?? '';
    }),
  };
  return state;
});

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: navigation.replace, push: navigation.push }),
  usePathname: () => '/w/canadawide/leads',
  useSearchParams: () => new URLSearchParams(navigation.search),
}));
vi.mock('../../lib/shallow-url', () => ({ replaceAddress: navigation.replace }));

const mocks = vi.hoisted(() => ({
  listLeadTags: vi.fn(),
  getLeadsSummary: vi.fn(),
  getStaffLeads: vi.fn(),
  getLeadBoard: vi.fn(),
  getPropertyModel: vi.fn(),
  listWorkspaceMembers: vi.fn(),
  listSavedViews: vi.fn(),
  createSavedView: vi.fn(),
  updateSavedView: vi.fn(),
  deleteSavedView: vi.fn(),
  getStaffLead: vi.fn(),
  prefetchStaffLead: vi.fn(),
  markLeadOpened: vi.fn(),
  updateStaffLead: vi.fn(),
  exportLeads: vi.fn(),
  setLeadArchived: vi.fn(),
}));

const download = vi.hoisted(() => ({ saveBlob: vi.fn() }));
vi.mock('../../lib/download', () => download);

const backend = vi.hoisted(() => ({
  BackendError: class BackendError extends Error {
    readonly code: string;
    constructor(code: string) {
      super(code);
      this.code = code;
    }
  },
}));

vi.mock('../../lib/api', () => ({
  ...mocks,
  BackendError: backend.BackendError,
}));

vi.mock('../staff-session-provider', () => ({
  useStaffSession: () => ({
    accessToken: 'staff-token',
    workspaces: [{ id: WORKSPACE, slug: 'canadawide', roles: ['owner'] }],
  }),
}));

const emptyPage = { leads: [], page: { page: 1, pageSize: 50, total: 0 } };

function customProperty(
  overrides: Partial<SiteProperty> & Pick<SiteProperty, 'key' | 'label' | 'kind'>,
): SiteProperty {
  return {
    origin: 'custom',
    storage: 'custom',
    sensitive: false,
    staffOnly: false,
    hidden: false,
    websiteVisible: false,
    leadTypes: [],
    editable: true,
    version: 1,
    ...overrides,
  };
}

/** `GET /properties` as the backend answers it: the whole catalogue, built-ins first. */
function propertyModel(
  properties: readonly SiteProperty[] = codePropertyCatalog.all,
  plans?: readonly PlanOption[],
) {
  return {
    properties,
    ...(plans ? { plans } : {}),
    layouts: {},
    capabilities: { canManage: true },
    requestId: 'req_test',
  };
}

/** A site that hid City, and added a referral code and a tier with a retired option. */
const siteModel = propertyModel([
  ...codePropertyCatalog.all.map((entry) =>
    entry.key === 'city' ? { ...entry, hidden: true, version: 2 } : entry,
  ),
  customProperty({ key: 'custom_referral_code', label: 'Referral code', kind: 'text' }),
  customProperty({
    key: 'custom_tier',
    label: 'Tier',
    kind: 'choice',
    options: [
      { value: 'bronze', label: 'Bronze', hidden: true },
      { value: 'gold', label: 'Gold', hidden: false },
    ],
  }),
]);

describe('parseInboxQuery and inboxSearch', () => {
  it('round-trips where, sort and cols in the URL and drops invalid values', () => {
    const query = parseInboxQuery(
      new URLSearchParams({
        type: 'sim_order',
        where: JSON.stringify([
          { key: 'permitType', op: 'eq', value: 'student' },
          { key: 'dateOfBirth', op: 'eq', value: '1999-01-01' },
          { key: 'permitType', op: 'eq', value: 'not-an-option' },
          { key: 'city', op: 'eq', value: 'Calgary' },
        ]),
        sort: 'prop.arrivalDate:asc',
        cols: 'arrivalDate,permitType,dateOfBirth,city,arrivalDate',
        page: '2',
      }),
    );

    expect(query.where).toEqual([{ key: 'permitType', op: 'eq', value: 'student' }]);
    expect(query.sort).toBe('prop.arrivalDate:asc');
    expect(query.columns).toEqual(['arrivalDate', 'permitType']);

    const encoded = inboxSearch(query);
    const roundTripped = parseInboxQuery(new URLSearchParams(encoded.slice(1)));
    expect(roundTripped).toEqual(query);

    const invalidSortAndJson = parseInboxQuery(
      new URLSearchParams({
        type: 'internet',
        where: '{bad-json',
        sort: 'prop.dateOfBirth:asc',
        cols: 'dateOfBirth,permitType',
      }),
    );
    expect(invalidSortAndJson.where).toBeUndefined();
    expect(invalidSortAndJson.sort).toBeUndefined();
    expect(invalidSortAndJson.columns).toBeUndefined();

    const switched = filterQueryForLeadType(query, 'internet');
    expect(switched).toEqual({
      where: undefined,
      sort: undefined,
      columns: undefined,
    });
  });

  it('keeps hidden table columns, the layout and the saved view in the URL', () => {
    const query = parseInboxQuery(
      new URLSearchParams({
        type: 'internet',
        layout: 'board',
        view: '40000000-0000-4000-8000-000000000001',
        hide: 'source,bogus,created,source',
      }),
    );
    expect(query).toMatchObject({
      layout: 'board',
      view: '40000000-0000-4000-8000-000000000001',
      hide: ['created', 'source'],
    });
    expect(inboxSearch(query)).toBe(
      '?type=internet&layout=board&view=40000000-0000-4000-8000-000000000001&hide=created%2Csource',
    );
    expect(parseInboxQuery(new URLSearchParams(inboxSearch(query).slice(1)))).toEqual(query);
    // A link from before saved views (`view=board`) still opens the board.
    const legacy = parseInboxQuery(new URLSearchParams('type=internet&view=board'));
    expect(legacy.layout).toBe('board');
    expect(legacy.view).toBeUndefined();
  });

  it('reads custom property filters and columns against the site catalogue', () => {
    const catalog = catalogFromModel(siteModel.properties);
    const params = new URLSearchParams({
      type: 'internet',
      where: JSON.stringify([
        { key: 'custom_referral_code', op: 'eq', value: 'FRIEND' },
        { key: 'city', op: 'eq', value: 'Calgary' },
      ]),
      cols: 'custom_tier,city',
    });
    expect(parseInboxQuery(params, catalog)).toMatchObject({
      where: [{ key: 'custom_referral_code', op: 'eq', value: 'FRIEND' }],
      columns: ['custom_tier'],
    });
    expect(parseInboxQuery(params).where).toEqual([{ key: 'city', op: 'eq', value: 'Calgary' }]);
  });
});

describe('the side panel lead in the URL', () => {
  const LEAD_ID = '90000000-0000-4000-8000-0000000000aa';

  it('keeps ?lead= through other changes and drops one that is not an id', () => {
    const query = parseInboxQuery(new URLSearchParams(`type=internet&page=2&lead=${LEAD_ID}`));
    expect(query.lead).toBe(LEAD_ID);
    expect(inboxSearch({ ...query, stage: 'won' })).toBe(
      `?type=internet&stage=won&page=2&lead=${LEAD_ID}`,
    );
    expect(parseInboxQuery(new URLSearchParams(inboxSearch(query).slice(1)))).toEqual(query);
    expect(parseInboxQuery(new URLSearchParams('lead=not-a-lead')).lead).toBeUndefined();
  });
});

/** Opens one of the Display menu's parts, which start closed. */
async function openPart(name: 'Saved views' | 'Columns' | 'Property columns') {
  fireEvent.click(await screen.findByRole('button', { name, expanded: false }));
}

describe('LeadsInbox', () => {
  beforeEach(() => {
    navigation.replace.mockClear();
    navigation.search = '';
    takeLeadSearch();
    window.localStorage.clear();
    // The site's default columns are tested on their own below.
    window.localStorage.setItem(`gt-leads-table-columns:${WORKSPACE}`, NO_COLUMN_CHOICE);
    for (const mock of Object.values(mocks)) mock.mockReset();
    mocks.listWorkspaceMembers.mockResolvedValue({ members: [] });
    mocks.listSavedViews.mockResolvedValue({ views: [], requestId: 'req_test' });
    mocks.getPropertyModel.mockResolvedValue(propertyModel());
    mocks.getLeadsSummary.mockResolvedValue({
      types: [
        { leadType: 'internet', total: 665 },
        { leadType: 'mobility', total: 39 },
      ],
      archived: 3,
      trash: 3,
      access: { contacts: true, manage: true },
    });
    mocks.getStaffLeads.mockResolvedValue({
      ...emptyPage,
      access: { contacts: true, manage: true },
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('the default table', () => {
    const CHOICE = `gt-leads-table-columns:${WORKSPACE}`;
    const address = () => new URLSearchParams(navigation.search);

    it('hides Next task everywhere and adds City where homes are signed up', () => {
      expect(siteTableDefaults('canadawide')).toEqual({ hide: ['nextTask'], columns: ['city'] });
      expect(siteTableDefaults('t-mobile')).toEqual({ hide: ['nextTask'], columns: ['city'] });
      expect(siteTableDefaults('getcanadasim')).toEqual({
        hide: ['assignee', 'nextTask'],
        columns: [],
      });
      expect(siteTableDefaults('another-site')).toEqual({ hide: ['nextTask'], columns: [] });
    });

    it('opens with it every time, not only the first', async () => {
      window.localStorage.removeItem(CHOICE);
      for (let visit = 0; visit < 2; visit += 1) {
        // The menu's Leads link names no columns.
        navigation.search = 'type=internet';
        const view = render(<LeadsInbox workspaceSlug="canadawide" />);
        await waitFor(() => expect(address().get('cols')).toBe('city'));
        expect(address().get('hide')).toBe('nextTask');
        view.unmount();
      }
    });

    it("keeps the viewer's own columns for the next visit, and Reset view goes back", async () => {
      window.localStorage.removeItem(CHOICE);
      navigation.search = 'type=internet';
      const first = render(<LeadsInbox workspaceSlug="canadawide" />);
      await waitFor(() => expect(address().get('cols')).toBe('city'));
      first.rerender(<LeadsInbox workspaceSlug="canadawide" />);
      fireEvent.click(await screen.findByRole('button', { name: 'Display' }));
      expect(screen.queryByRole('button', { name: 'Reset view' })).toBeNull();
      await openPart('Columns');
      fireEvent.click(await screen.findByRole('checkbox', { name: 'Next task' }));
      first.rerender(<LeadsInbox workspaceSlug="canadawide" />);
      await openPart('Property columns');
      // The address's City; the landing city, also named City, comes after it.
      const [city] = await screen.findAllByRole('checkbox', { name: 'City' });
      if (!city) throw new Error('expected the City column');
      fireEvent.click(city);
      expect(navigation.search).toBe('type=internet');
      first.unmount();

      const second = render(<LeadsInbox workspaceSlug="canadawide" />);
      expect(await screen.findByRole('columnheader', { name: 'Next task' })).toBeTruthy();
      expect(screen.queryByRole('columnheader', { name: /City/ })).toBeNull();
      expect(navigation.search).toBe('type=internet');
      fireEvent.click(screen.getByRole('button', { name: 'Display' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Reset view' }));
      expect(address().get('hide')).toBe('nextTask');
      expect(address().get('cols')).toBe('city');
      expect(window.localStorage.getItem(CHOICE)).toBeNull();
      second.unmount();
    });

    it('leaves City out, and never asks for it, where the site has hidden it', async () => {
      window.localStorage.removeItem(CHOICE);
      navigation.search = 'type=internet';
      mocks.getPropertyModel.mockResolvedValue(siteModel);
      render(<LeadsInbox workspaceSlug="canadawide" />);
      expect(await screen.findByRole('columnheader', { name: 'Stage' })).toBeTruthy();
      await waitFor(() => expect(mocks.getStaffLeads).toHaveBeenCalled());
      expect(address().get('cols')).toBeNull();
      for (const [, , request] of mocks.getStaffLeads.mock.calls) {
        expect(request).not.toHaveProperty('columns');
      }
    });

    it('brings City back after the archive, which has no property columns', async () => {
      window.localStorage.removeItem(CHOICE);
      navigation.search = 'archived=1';
      render(<LeadsInbox workspaceSlug="canadawide" />);
      await waitFor(() => expect(address().get('hide')).toBe('nextTask'));
      expect(address().get('cols')).toBeNull();
      fireEvent.click(await screen.findByRole('tab', { name: /Internet/ }));
      expect(address().get('cols')).toBe('city');
    });

    it('leaves the columns of a saved view as its address has them', async () => {
      window.localStorage.removeItem(CHOICE);
      navigation.search = 'type=internet&view=40000000-0000-4000-8000-000000000001';
      render(<LeadsInbox workspaceSlug="canadawide" />);
      expect(await screen.findByRole('columnheader', { name: 'Next task' })).toBeTruthy();
      expect(navigation.replace).not.toHaveBeenCalled();
    });
  });

  it('offers a tab per active lead type, with counts', async () => {
    render(<LeadsInbox workspaceSlug="canadawide" />);
    expect(await screen.findByRole('tab', { name: /Internet\s*665/ })).toBeTruthy();
    expect(screen.getByRole('tab', { name: /Mobility\s*39/ })).toBeTruthy();
    expect(screen.getByRole('tab', { name: /All leads\s*704/ })).toBeTruthy();
    expect(screen.queryByRole('tab', { name: /Archive/ })).toBeNull();
    expect(screen.queryByRole('tab', { name: /trash/i })).toBeNull();

    fireEvent.click(screen.getByRole('tab', { name: /Mobility/ }));
    expect(navigation.replace).toHaveBeenLastCalledWith('/w/canadawide/leads?type=mobility');
  });

  it('keeps search and actions together beside the lead types and groups view controls under Display', async () => {
    navigation.search = 'type=internet';
    render(<LeadsInbox workspaceSlug="canadawide" />);
    const tabs = await screen.findByRole('tablist', { name: 'Lead types' });
    const filters = screen.getByRole('button', { name: 'Filters' });
    const view = screen.getByRole('button', { name: 'Display' });
    expect(tabs.parentElement?.contains(filters)).toBe(true);
    // The search box is always on screen, beside the menus, and takes no focus by itself.
    const search = screen.getByRole('searchbox', { name: 'Search leads' });
    expect(filters.parentElement?.contains(search)).toBe(true);
    expect(document.activeElement).not.toBe(search);
    expect(screen.queryByRole('button', { name: 'Search leads' })).toBeNull();
    expect(filters.parentElement?.contains(view)).toBe(true);
    expect(screen.queryByRole('button', { name: 'Saved views' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Export' })).toBeNull();
    expect(screen.queryByLabelText('Assignee')).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Leads' })).toBeNull();
    fireEvent.click(filters);
    expect(await screen.findByLabelText('Assignee')).toBeTruthy();
    fireEvent.keyDown(screen.getByLabelText('Assignee'), { key: 'Escape' });
    expect(screen.queryByRole('radiogroup', { name: 'Layout' })).toBeNull();
    fireEvent.click(view);
    const display = await screen.findByRole('dialog', { name: 'Display' });
    const layout = within(display).getByRole('radiogroup', { name: 'Layout' });
    expect(within(display).getByText('Saved views')).toBeTruthy();
    expect(within(layout).getByRole('radio', { name: 'Table' }).getAttribute('aria-checked')).toBe(
      'true',
    );
    expect(within(display).getByLabelText('Sort by')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Sort' })).toBeNull();
    // Each longer list waits behind its own row, which says what is chosen inside.
    for (const [name, chosen] of [
      ['Saved views', 'All leads'],
      ['Columns', '9 shown'],
      ['Property columns', '0 of 6'],
    ] as const) {
      const part = within(display).getByRole('button', { name, expanded: false });
      const summary = document.getElementById(part.getAttribute('aria-describedby') ?? '');
      expect(summary?.textContent).toBe(chosen);
    }
    expect(within(display).queryByRole('checkbox')).toBeNull();
    expect(screen.queryByRole('region', { name: 'Active filters' })).toBeNull();
  });

  it('offers the board display settings through Display', async () => {
    mocks.getLeadBoard.mockResolvedValue({
      leadType: 'internet',
      columns: [],
      access: { contacts: true, manage: true },
    });
    navigation.search = 'type=internet&layout=board';
    render(<LeadsInbox workspaceSlug="canadawide" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Display' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Card details', expanded: false }));
    expect(screen.getByRole('checkbox', { name: 'Plan' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Board columns' })).toBeTruthy();
    expect(screen.queryByLabelText('Sort by')).toBeNull();
  });

  it('keeps board filters and the private search when opening a stage in the table', async () => {
    navigation.search = 'type=internet&layout=board&assignee=me';
    vi.useFakeTimers({ shouldAdvanceTime: true });
    mocks.getLeadBoard.mockResolvedValue({
      leadType: 'internet',
      columns: [{ stage: 'new', total: 4, leads: [] }],
      access: { contacts: true, manage: true },
    });
    const view = render(<LeadsInbox workspaceSlug="canadawide" />);
    const link = await screen.findByRole('link', { name: '4 more in the table' });
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search leads' }), {
      target: { value: 'avery' },
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(350);
    });
    await waitFor(() =>
      expect(mocks.getLeadBoard).toHaveBeenLastCalledWith(
        'staff-token',
        WORKSPACE,
        expect.objectContaining({ q: 'avery', assignee: 'me' }),
      ),
    );

    expect(link.getAttribute('href')).toBe(
      '/w/canadawide/leads?type=internet&stage=new&assignee=me',
    );
    fireEvent.click(link);
    expect(navigation.search).toBe('type=internet&stage=new&assignee=me');
    view.rerender(<LeadsInbox workspaceSlug="canadawide" />);
    await waitFor(() =>
      expect(mocks.getStaffLeads).toHaveBeenLastCalledWith(
        'staff-token',
        WORKSPACE,
        expect.objectContaining({ q: 'avery', type: 'internet', stage: 'new', assignee: 'me' }),
      ),
    );
    expect(navigation.search).not.toContain('avery');
  });

  it('opens the archive from ?archived=1, with no board and no trash in its words', async () => {
    navigation.search = 'archived=1';
    render(<LeadsInbox workspaceSlug="canadawide" />);
    await screen.findByText('The archive is empty.');
    expect(screen.queryByRole('tab', { name: /Archive/ })).toBeNull();
    await waitFor(() =>
      expect(mocks.getStaffLeads).toHaveBeenCalledWith(
        'staff-token',
        WORKSPACE,
        expect.objectContaining({ view: 'archived' }),
      ),
    );
    expect(await screen.findByText('The archive is empty.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Display' }));
    const board = screen.getByRole<HTMLButtonElement>('radio', { name: 'Board' });
    expect(board.disabled).toBe(true);
    expect(board.getAttribute('title')).toBe('The archive has no board');
    expect(document.body.textContent ?? '').not.toMatch(/trash/i);
    expect(navigation.replace).not.toHaveBeenCalled();
  });

  it('opens the archived list from the toolbar’s Archived button, and goes back', async () => {
    render(<LeadsInbox workspaceSlug="canadawide" />);
    const button = await screen.findByRole('button', { name: 'Archived' });
    expect(button.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(button);
    await waitFor(() =>
      expect(mocks.getStaffLeads).toHaveBeenCalledWith(
        'staff-token',
        WORKSPACE,
        expect.objectContaining({ view: 'archived' }),
      ),
    );
    expect(navigation.search).toContain('archived=1');
    await waitFor(() => expect(button.getAttribute('aria-pressed')).toBe('true'));
    fireEvent.click(button);
    await waitFor(() => expect(navigation.search).not.toContain('archived'));
  });

  it('reads a link from before Archive, ?trash=1, as the archive and rewrites it as archived=1', async () => {
    navigation.search = 'trash=1';
    render(<LeadsInbox workspaceSlug="canadawide" />);
    await screen.findByText('The archive is empty.');
    expect(screen.queryByRole('tab', { name: /Archive/ })).toBeNull();
    await waitFor(() =>
      expect(navigation.replace).toHaveBeenCalledWith('/w/canadawide/leads?archived=1'),
    );
    expect(mocks.getStaffLeads).toHaveBeenCalledWith(
      'staff-token',
      WORKSPACE,
      expect.objectContaining({ view: 'archived' }),
    );
  });

  it('filters by a tag from the menu', async () => {
    mocks.listLeadTags.mockResolvedValue({
      tags: [{ tag: 'No answer', leads: 2, automations: [] }],
      requestId: 'req-1',
    });
    render(<LeadsInbox workspaceSlug="canadawide" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Filters' }));
    fireEvent.change(await screen.findByRole('combobox', { name: 'Tag' }), {
      target: { value: 'No answer' },
    });
    await waitFor(() => expect(navigation.replace).toHaveBeenCalled());
    const address = String(navigation.replace.mock.lastCall?.[0]);
    expect(new URL(address, 'https://crm.test').searchParams.get('where')).toBe(
      JSON.stringify([{ key: 'tag', op: 'in', value: ['No answer'] }]),
    );
  });

  it('filters an order type by its plan, payment status, carrier commission and quantity', async () => {
    const plans: PlanOption[] = [
      {
        id: '70000000-0000-4000-8000-000000000001',
        name: 'Unlimited 50',
        active: true,
        leadType: 'sim_order',
      },
      {
        id: '70000000-0000-4000-8000-000000000002',
        name: 'Legacy 10',
        active: false,
        leadType: 'sim_order',
      },
      // Another type's plan: the SIM order filter does not list it.
      {
        id: '70000000-0000-4000-8000-000000000003',
        name: 'Fibre 500',
        active: true,
        leadType: 'internet',
      },
    ];
    mocks.getPropertyModel.mockResolvedValue(
      propertyModel(buildPropertyCatalog([], 'lead', { plans }).all, plans),
    );
    navigation.search = 'type=sim_order';
    render(<LeadsInbox workspaceSlug="canadawide" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Filters' }));
    const propertySelect = await screen.findByLabelText('Property');
    const labels = Array.from(propertySelect.querySelectorAll('option')).map(
      (opt) => opt.textContent,
    );
    expect(labels).toEqual(
      expect.arrayContaining(['Plan', 'Quantity', 'Payment status', 'Carrier commission']),
    );
    fireEvent.change(propertySelect, { target: { value: 'paymentStatus' } });
    expect(
      Array.from(screen.getByLabelText('Value').querySelectorAll('option')).map(
        (opt) => opt.textContent,
      ),
    ).toEqual(['Not needed', 'Pending', 'Paid']);
    fireEvent.change(propertySelect, { target: { value: 'plan' } });
    await waitFor(() =>
      expect(
        Array.from(screen.getByLabelText('Value').querySelectorAll('option')).map(
          (opt) => opt.textContent,
        ),
      ).toEqual(['Unlimited 50', 'Legacy 10 (retired)']),
    );
  });

  it('names each plan’s type in the filter across all types', async () => {
    const plans: PlanOption[] = [
      {
        id: '70000000-0000-4000-8000-000000000001',
        name: 'Basic',
        active: true,
        leadType: 'internet',
      },
      {
        id: '70000000-0000-4000-8000-000000000002',
        name: 'Basic',
        active: true,
        leadType: 'mobility',
      },
    ];
    mocks.getPropertyModel.mockResolvedValue(
      propertyModel(buildPropertyCatalog([], 'lead', { plans }).all, plans),
    );
    render(<LeadsInbox workspaceSlug="canadawide" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Filters' }));
    const propertySelect = await screen.findByLabelText('Property');
    await waitFor(() =>
      expect(propertySelect.querySelector('option[value="plan"]')).not.toBeNull(),
    );
    fireEvent.change(propertySelect, { target: { value: 'plan' } });
    await waitFor(() =>
      expect(
        Array.from(screen.getByLabelText('Value').querySelectorAll('option')).map(
          (opt) => opt.textContent,
        ),
      ).toEqual(['Basic (Internet)', 'Basic (Mobility)']),
    );
  });

  describe('properties the site has no data for', () => {
    const optionValues = (select: HTMLElement) =>
      Array.from(select.querySelectorAll('option')).map((option) => option.value);
    const summaryWith = (internet: string[], mobility: string[]) => ({
      types: [
        { leadType: 'internet', total: 5, usedProperties: internet },
        { leadType: 'mobility', total: 2, usedProperties: mobility },
      ],
      archived: 0,
      trash: 0,
      access: { contacts: true, manage: true },
    });

    it('offers only the type’s properties that hold data', async () => {
      mocks.getLeadsSummary.mockResolvedValue(
        summaryWith(['dateOfBirth', 'postalCode', 'city'], ['simType']),
      );
      navigation.search = 'type=internet';
      render(<LeadsInbox workspaceSlug="canadawide" />);
      fireEvent.click(await screen.findByRole('button', { name: 'Filters' }));
      // A to Z, with the lead's own stage and assignee among them; a sensitive
      // property stays out however full it is.
      await waitFor(() =>
        expect(optionValues(screen.getByLabelText('Property'))).toEqual([
          'assignee',
          'city',
          'postalCode',
          'createdAt',
          'stage',
        ]),
      );
      // The operators follow the chosen field.
      fireEvent.change(screen.getByLabelText('Property'), { target: { value: 'city' } });
      expect(optionValues(screen.getByLabelText('Operator'))).toContain('contains');
      fireEvent.change(screen.getByLabelText('Property'), { target: { value: 'stage' } });
      expect(optionValues(screen.getByLabelText('Operator'))).toEqual(['eq']);
    });

    it('filters by a stage picked in the property list, on All leads too', async () => {
      mocks.getLeadsSummary.mockResolvedValue(summaryWith(['city'], ['simType']));
      render(<LeadsInbox workspaceSlug="canadawide" />);
      fireEvent.click(await screen.findByRole('button', { name: 'Filters' }));
      await waitFor(() =>
        expect(optionValues(screen.getByLabelText('Property'))).toContain('stage'),
      );
      fireEvent.change(screen.getByLabelText('Property'), { target: { value: 'stage' } });
      const stages = optionValues(screen.getByLabelText('Value'));
      // Both types' stages, the ones they share once.
      expect(stages).toEqual(expect.arrayContaining(['new', 'installed', 'activated']));
      expect(stages.filter((value) => value === 'new')).toHaveLength(1);
      fireEvent.change(screen.getByLabelText('Value'), { target: { value: 'installed' } });
      fireEvent.click(screen.getByRole('button', { name: 'Apply filter' }));
      expect(navigation.replace).toHaveBeenLastCalledWith('/w/canadawide/leads?stage=installed');
    });

    it('filters by a source as staff read it and by the day a lead was received', async () => {
      const summary = summaryWith(['city'], []);
      mocks.getLeadsSummary.mockResolvedValue({
        ...summary,
        types: summary.types.map((entry) => ({
          ...entry,
          sources: ['direct', 'referrer:facebook.com', 'referrer:m.facebook.com'],
        })),
      });
      navigation.search = 'type=internet';
      render(<LeadsInbox workspaceSlug="canadawide" />);
      fireEvent.click(await screen.findByRole('button', { name: 'Filters' }));
      await waitFor(() =>
        expect(optionValues(screen.getByLabelText('Property'))).toContain('source'),
      );
      const lastWhere = (): unknown => {
        const url = String(navigation.replace.mock.lastCall?.[0]);
        return JSON.parse(new URLSearchParams(url.split('?')[1]).get('where') ?? 'null');
      };
      fireEvent.change(screen.getByLabelText('Property'), { target: { value: 'source' } });
      expect(optionValues(screen.getByLabelText('Value'))).toEqual(['Direct', 'Facebook']);
      fireEvent.change(screen.getByLabelText('Value'), { target: { value: 'Facebook' } });
      fireEvent.click(screen.getByRole('button', { name: 'Apply filter' }));
      expect(lastWhere()).toEqual([
        { key: 'source', op: 'in', value: ['referrer:facebook.com', 'referrer:m.facebook.com'] },
      ]);

      fireEvent.click(screen.getByRole('button', { name: /^Filters/ }));
      fireEvent.change(await screen.findByLabelText('Property'), {
        target: { value: 'createdAt' },
      });
      fireEvent.change(screen.getByLabelText('Value'), { target: { value: '2026-12-23' } });
      fireEvent.click(screen.getByRole('button', { name: 'Apply filter' }));
      expect(lastWhere()).toContainEqual({
        key: 'createdAt',
        op: 'gte',
        value: expect.stringMatching(/^2026-12-23T00:00:00[+-]\d{2}:\d{2}$/),
      });
    });

    it('leaves out a stored key the type does not list as a field', async () => {
      mocks.getLeadsSummary.mockResolvedValue({
        ...summaryWith([], []),
        types: [
          { leadType: 'sim_order', total: 5, usedProperties: ['planLabel', 'planId'] },
          { leadType: 'partner_application', total: 1, usedProperties: ['company'] },
        ],
      });
      render(<LeadsInbox workspaceSlug="canadawide" />);
      fireEvent.click(await screen.findByRole('button', { name: 'Filters' }));
      await waitFor(() =>
        expect(optionValues(screen.getByLabelText('Property'))).toEqual([
          'assignee',
          'company',
          'planId',
          'createdAt',
          'stage',
        ]),
      );
    });

    it('offers every type’s used properties on All leads', async () => {
      mocks.getLeadsSummary.mockResolvedValue(summaryWith(['city'], ['simType']));
      render(<LeadsInbox workspaceSlug="canadawide" />);
      fireEvent.click(await screen.findByRole('button', { name: 'Filters' }));
      await waitFor(() =>
        expect(optionValues(screen.getByLabelText('Property'))).toEqual([
          'assignee',
          'city',
          'createdAt',
          'simType',
          'stage',
        ]),
      );
    });

    it('keeps an unused property the open view already sorts or shows', async () => {
      mocks.getLeadsSummary.mockResolvedValue(summaryWith(['city'], []));
      navigation.search = 'type=internet&sort=prop.state:asc&cols=zipCode';
      render(<LeadsInbox workspaceSlug="canadawide" />);
      fireEvent.click(await screen.findByRole('button', { name: 'Display' }));
      await waitFor(() =>
        expect(
          optionValues(screen.getByLabelText('Sort by')).filter((value) =>
            value.startsWith('prop.'),
          ),
        ).toEqual(['prop.city', 'prop.state']),
      );
      await openPart('Property columns');
      expect(screen.getByRole('checkbox', { name: 'ZIP code' })).toBeTruthy();
      expect(screen.queryByRole('checkbox', { name: 'State' })).toBeNull();
    });
  });

  it('loads the table from the URL filters', async () => {
    navigation.search = 'type=internet&stage=won&assignee=none&page=2';
    render(<LeadsInbox workspaceSlug="canadawide" />);
    await waitFor(() =>
      expect(mocks.getStaffLeads).toHaveBeenCalledWith('staff-token', WORKSPACE, {
        type: 'internet',
        stage: 'won',
        assignee: 'none',
        q: undefined,
        view: 'active',
        page: 2,
        pageSize: 20,
      }),
    );
    expect(await screen.findByText('No leads match these filters.')).toBeTruthy();
  });

  it('offers the follow-ups due with their count, and lists them most overdue first', async () => {
    mocks.getLeadsSummary.mockResolvedValue({
      types: [
        { leadType: 'internet', total: 665, followUpsDue: 2 },
        { leadType: 'mobility', total: 39, followUpsDue: 1 },
      ],
      archived: 3,
      trash: 3,
      access: { contacts: true, manage: true },
    });
    const view = render(<LeadsInbox workspaceSlug="canadawide" />);
    // Due by the viewer's own today.
    expect(mocks.getLeadsSummary).toHaveBeenCalledWith('staff-token', WORKSPACE, {
      dueBy: todayDay(),
      usedProperties: '1',
    });
    fireEvent.click(screen.getByRole('button', { name: 'Filters' }));
    const toggle = await screen.findByRole('button', { name: /Follow-ups due\s*3/ });
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(toggle);
    expect(navigation.replace).toHaveBeenLastCalledWith('/w/canadawide/leads?due=1');

    view.unmount();
    mocks.getStaffLeads.mockClear();
    navigation.search = 'type=mobility&due=1';
    render(<LeadsInbox workspaceSlug="canadawide" />);
    await waitFor(() =>
      expect(mocks.getStaffLeads).toHaveBeenCalledWith(
        'staff-token',
        WORKSPACE,
        expect.objectContaining({ type: 'mobility', dueBy: todayDay() }),
      ),
    );
    expect(await screen.findByText('No follow-ups due today or earlier.')).toBeTruthy();
    // The type's own count, and pressed while on.
    fireEvent.click(screen.getByRole('button', { name: /^Filters, \d+ applied$/ }));
    const on = await screen.findByRole('button', { name: /Follow-ups due\s*1/ });
    expect(on.getAttribute('aria-pressed')).toBe('true');
  });

  it('hides the follow-ups button while nothing is due', async () => {
    render(<LeadsInbox workspaceSlug="canadawide" />);
    await screen.findByRole('tab', { name: /Internet/ });
    expect(screen.queryByRole('button', { name: /Follow-ups due/ })).toBeNull();
  });

  it('shows a SIM order’s arrival and how many days are left', async () => {
    const inThreeDays = new Date();
    inThreeDays.setDate(inThreeDays.getDate() + 3);
    mocks.getStaffLeads.mockResolvedValue({
      leads: [
        {
          id: '90000000-0000-4000-8000-000000000001',
          workspaceId: WORKSPACE,
          leadType: 'sim_order',
          status: 'submitted',
          stage: 'pending',
          contact: { fullName: 'Arjun Patel' },
          contactId: null,
          assignedActorId: null,
          externalRef: 'MS-101',
          source: 'direct',
          attribution: {},
          consentVersion: null,
          openTaskCount: 0,
          nextTaskDueAt: null,
          countdownDate: todayDay(inThreeDays),
          deletedAt: null,
          createdAt: '2026-10-20T09:00:00.000Z',
          updatedAt: '2026-10-21T10:00:00.000Z',
        },
      ],
      page: { page: 1, pageSize: 50, total: 1 },
      access: { contacts: true, manage: true },
    });
    navigation.search = 'type=sim_order';
    render(<LeadsInbox workspaceSlug="canadawide" />);
    expect(await screen.findByRole('columnheader', { name: 'Arrival in Canada' })).toBeTruthy();
    expect(screen.getByText('3 days left')).toBeTruthy();
  });

  it('opens the board for the chosen type', async () => {
    navigation.search = 'type=internet';
    render(<LeadsInbox workspaceSlug="canadawide" />);
    await screen.findByRole('tab', { name: /Internet/ });
    fireEvent.click(screen.getByRole('button', { name: 'Display' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Board' }));
    expect(navigation.replace).toHaveBeenLastCalledWith(
      '/w/canadawide/leads?type=internet&layout=board',
    );
  });

  it('defaults the board from All leads to SIM orders even when partners arrive first', async () => {
    mocks.getLeadsSummary.mockResolvedValue({
      types: [
        { leadType: 'partner_application', total: 5 },
        { leadType: 'sim_order', total: 93 },
      ],
      archived: 0,
      access: { contacts: true, manage: true },
    });
    render(<LeadsInbox workspaceSlug="canadawide" />);
    await screen.findByRole('tab', { name: /SIM order/ });
    fireEvent.click(screen.getByRole('button', { name: 'Display' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Board' }));
    expect(navigation.replace).toHaveBeenLastCalledWith(
      '/w/canadawide/leads?type=sim_order&layout=board',
    );
  });

  it('keeps a tab clicked while a search change is still waiting', async () => {
    navigation.search = 'q=blake';
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<LeadsInbox workspaceSlug="canadawide" />);
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search leads' }), {
      target: { value: '' },
    });
    fireEvent.click(await screen.findByRole('tab', { name: /Mobility/ }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(350);
    });
    expect(navigation.replace).toHaveBeenLastCalledWith('/w/canadawide/leads?type=mobility');
  });

  it('searches once the typing stops, from the first page', async () => {
    navigation.search = 'type=internet&page=3';
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<LeadsInbox workspaceSlug="canadawide" />);
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search leads' }), {
      target: { value: 'avery' },
    });
    expect(navigation.replace).not.toHaveBeenCalled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(350);
    });
    // The search is page state: the address keeps the filters and loses the page, nothing else.
    expect(navigation.replace).toHaveBeenLastCalledWith('/w/canadawide/leads?type=internet');
    await waitFor(() =>
      expect(mocks.getStaffLeads).toHaveBeenLastCalledWith(
        'staff-token',
        WORKSPACE,
        expect.objectContaining({ type: 'internet', q: 'avery', page: 1 }),
      ),
    );
    expect(navigation.replace.mock.calls.some(([url]) => /avery/i.test(url))).toBe(false);
    expect(navigation.search).not.toMatch(/avery/i);
  });

  it('takes a search out of an old link: the list is searched and the address rewritten without it (#83)', async () => {
    navigation.search = 'type=internet&q=blake';
    render(<LeadsInbox workspaceSlug="canadawide" />);
    await waitFor(() =>
      expect(navigation.replace).toHaveBeenCalledWith('/w/canadawide/leads?type=internet'),
    );
    expect(screen.getByRole('searchbox', { name: 'Search leads' })).toHaveProperty(
      'value',
      'blake',
    );
    await waitFor(() =>
      expect(mocks.getStaffLeads).toHaveBeenLastCalledWith(
        'staff-token',
        WORKSPACE,
        expect.objectContaining({ type: 'internet', q: 'blake' }),
      ),
    );
    expect(mocks.getStaffLeads.mock.calls.every(([, , query]) => query?.q === 'blake')).toBe(true);
  });

  it('opens on a search handed over from Ctrl/Cmd K, with nothing in the address (#83)', async () => {
    navigation.search = 'type=internet';
    openLeadSearch('MS-4');
    render(<LeadsInbox workspaceSlug="canadawide" />);
    await waitFor(() =>
      expect(mocks.getStaffLeads).toHaveBeenLastCalledWith(
        'staff-token',
        WORKSPACE,
        expect.objectContaining({ q: 'MS-4' }),
      ),
    );
    expect(navigation.search).toBe('type=internet');
    expect(peekLeadSearch()).toBeUndefined();

    // And while the inbox is already open.
    act(() => openLeadSearch('avery'));
    await waitFor(() =>
      expect(mocks.getStaffLeads).toHaveBeenLastCalledWith(
        'staff-token',
        WORKSPACE,
        expect.objectContaining({ q: 'avery' }),
      ),
    );
    expect(screen.getByRole('searchbox', { name: 'Search leads' })).toHaveProperty(
      'value',
      'avery',
    );
  });

  it('offers operators and value controls by kind, renders removable filter chips, and clears filters', async () => {
    navigation.search = 'type=sim_order&page=3';
    const view = render(<LeadsInbox workspaceSlug="canadawide" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Filters' }));
    const propertySelect = await screen.findByLabelText('Property');

    // Choice property: permitType offers eq, in, empty, notEmpty and a select of options.
    fireEvent.change(propertySelect, { target: { value: 'permitType' } });
    const operatorSelect = screen.getByLabelText('Operator');
    expect(
      Array.from(operatorSelect.querySelectorAll('option')).map((opt) => opt.textContent),
    ).toEqual(['is', 'is any of', 'is empty', 'is not empty']);
    const valueControl = screen.getByLabelText('Value');
    expect(valueControl.tagName).toBe('SELECT');
    fireEvent.change(valueControl, { target: { value: 'student' } });

    // Date property: arrivalDate offers date input and date operators.
    fireEvent.change(propertySelect, { target: { value: 'arrivalDate' } });
    expect(
      Array.from(screen.getByLabelText('Operator').querySelectorAll('option')).map(
        (opt) => opt.textContent,
      ),
    ).toEqual(['is', 'on or before', 'on or after', 'is empty', 'is not empty']);
    expect(screen.getByLabelText('Value').getAttribute('type')).toBe('date');

    // Yes/No property: gotVisa offers Yes/No select and hides value when "is empty".
    fireEvent.change(propertySelect, { target: { value: 'gotVisa' } });
    expect(
      Array.from(screen.getByLabelText('Value').querySelectorAll('option')).map(
        (opt) => opt.textContent,
      ),
    ).toEqual(['Yes', 'No']);
    fireEvent.change(screen.getByLabelText('Operator'), { target: { value: 'empty' } });
    expect(screen.queryByLabelText('Value')).toBeNull();

    // Apply `Visa / permit type is Study permit`.
    fireEvent.change(propertySelect, { target: { value: 'permitType' } });
    fireEvent.change(screen.getByLabelText('Value'), { target: { value: 'student' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply filter' }));

    expect(navigation.replace).toHaveBeenLastCalledWith(
      '/w/canadawide/leads?type=sim_order&where=%5B%7B%22key%22%3A%22permitType%22%2C%22op%22%3A%22eq%22%2C%22value%22%3A%22student%22%7D%5D',
    );

    view.unmount();
    render(<LeadsInbox workspaceSlug="canadawide" />);
    const remove = await screen.findByRole('button', {
      name: 'Remove filter Visa / permit type: is Study permit',
    });
    expect(remove.parentElement?.textContent).toBe('Visa / permit type:is Study permit');
    // The chips row appears under the filter row only while a filter is on.
    const chipsRow = screen.getByRole('region', { name: 'Active filters' });
    expect(chipsRow.contains(remove)).toBe(true);
    // One filter is removed by its own chip; "Clear all" waits for a second.
    expect(within(chipsRow).queryByRole('button', { name: 'Clear all' })).toBeNull();
    expect(
      chipsRow.previousElementSibling?.contains(
        screen.getByRole('button', { name: 'Filters, 1 applied' }),
      ),
    ).toBe(true);

    fireEvent.click(remove);
    expect(navigation.replace).toHaveBeenLastCalledWith('/w/canadawide/leads?type=sim_order');
  });

  it('shows a chip per applied filter and counts them on the Filter button', async () => {
    navigation.search = 'type=internet&stage=contacted&assignee=me&due=1';
    render(<LeadsInbox workspaceSlug="canadawide" />);
    const chips = await screen.findByRole('region', { name: 'Active filters' });
    const button = screen.getByRole('button', { name: 'Filters, 3 applied' });
    expect(button.querySelector('[data-slot="filter-count"]')?.textContent).toBe('3');
    expect(
      within(chips)
        .getAllByRole('button', { name: /^Remove filter/ })
        .map((remove) => remove.getAttribute('aria-label')),
    ).toEqual([
      'Remove filter Stage: Contacted',
      'Remove filter Assignee: Me',
      'Remove filter Follow-ups: Due',
    ]);
    // Two or more: one button clears them all, and leaves the type as it is.
    fireEvent.click(within(chips).getByRole('button', { name: 'Clear all' }));
    expect(navigation.replace).toHaveBeenLastCalledWith('/w/canadawide/leads?type=internet');
  });

  it('removes a filter from its chip exactly as unticking it in the menu does', async () => {
    const start = 'type=internet&stage=contacted&assignee=me&page=2';
    navigation.search = start;
    const first = render(<LeadsInbox workspaceSlug="canadawide" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Remove filter Stage: Contacted' }));
    const fromChip = navigation.replace.mock.lastCall;
    expect(fromChip?.[0]).toBe('/w/canadawide/leads?type=internet&assignee=me');
    first.unmount();

    navigation.replace.mockClear();
    navigation.search = start;
    render(<LeadsInbox workspaceSlug="canadawide" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Filters, 2 applied' }));
    fireEvent.change(await screen.findByLabelText('Stage'), { target: { value: '' } });
    expect(navigation.replace.mock.lastCall).toEqual(fromChip);
  });

  it('names a teammate on the assignee chip, and offers Clear all only for two or more', async () => {
    const SAM = '20000000-0000-4000-8000-000000000002';
    mocks.listWorkspaceMembers.mockResolvedValue({
      members: [
        {
          membershipId: '30000000-0000-4000-8000-000000000002',
          actorId: SAM,
          displayName: 'Sam',
          roles: ['leads'],
          isSelf: false,
        },
      ],
    });
    navigation.search = `type=internet&assignee=${SAM}`;
    render(<LeadsInbox workspaceSlug="canadawide" />);
    const remove = await screen.findByRole('button', { name: 'Remove filter Assignee: Sam' });
    expect(screen.getByRole('button', { name: 'Filters, 1 applied' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Clear all' })).toBeNull();
    fireEvent.click(remove);
    expect(navigation.replace).toHaveBeenLastCalledWith('/w/canadawide/leads?type=internet');
  });

  it('does not count the search text or the type tab as filters', async () => {
    navigation.search = 'type=internet&q=blake';
    render(<LeadsInbox workspaceSlug="canadawide" />);
    const button = await screen.findByRole('button', { name: 'Filters' });
    expect(button.querySelector('[data-slot="filter-count"]')).toBeNull();
    expect(screen.queryByRole('region', { name: 'Active filters' })).toBeNull();
  });

  it('keeps Compact rows as this browser’s own view preference, and Reset view undoes it', async () => {
    mocks.getStaffLeads.mockResolvedValue({
      leads: [
        {
          id: '90000000-0000-4000-8000-000000000001',
          workspaceId: WORKSPACE,
          leadType: 'internet',
          status: 'submitted',
          stage: 'new',
          contact: { fullName: 'Avery Example', email: 'avery@example.test' },
          contactId: null,
          assignedActorId: null,
          externalRef: null,
          source: 'direct',
          attribution: {},
          consentVersion: null,
          openTaskCount: 0,
          nextTaskDueAt: null,
          countdownDate: null,
          deletedAt: null,
          createdAt: '2026-10-20T09:00:00.000Z',
          updatedAt: '2026-10-21T10:00:00.000Z',
        },
      ],
      page: { page: 1, pageSize: 50, total: 1 },
      access: { contacts: true, manage: true },
    });
    navigation.search = 'type=internet';
    const leadCell = () => screen.getByRole('link', { name: 'Avery Example' }).closest('td');
    const first = render(<LeadsInbox workspaceSlug="canadawide" />);
    await screen.findByRole('link', { name: 'Avery Example' });
    expect(leadCell()?.className).toContain('py-2.5');

    fireEvent.click(screen.getByRole('button', { name: 'Display' }));
    const compact = await screen.findByRole('switch', { name: 'Compact rows' });
    expect(compact.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(compact);
    expect(compact.getAttribute('aria-checked')).toBe('true');
    expect(leadCell()?.className).toContain('py-1');
    expect(window.localStorage.getItem('gt-leads-table-density')).toBe('compact');
    // A personal preference, like the board's: not in the URL or a saved view.
    expect(navigation.replace).not.toHaveBeenCalled();
    first.unmount();

    render(<LeadsInbox workspaceSlug="canadawide" />);
    await screen.findByRole('link', { name: 'Avery Example' });
    await waitFor(() => expect(leadCell()?.className).toContain('py-1'));
    fireEvent.click(screen.getByRole('button', { name: 'Display' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Reset view' }));
    await waitFor(() => expect(leadCell()?.className).toContain('py-2.5'));
    expect(window.localStorage.getItem('gt-leads-table-density')).toBe('comfortable');
  });

  it('cycles column header sorting ascending → descending → default with aria-sort', async () => {
    navigation.search = 'type=internet&cols=city';
    const view = render(<LeadsInbox workspaceSlug="canadawide" />);

    const cityHeader = await screen.findByRole('columnheader', { name: /City/ });
    expect(cityHeader.getAttribute('aria-sort')).toBe('none');

    fireEvent.click(screen.getByRole('button', { name: /City/ }));
    expect(navigation.replace).toHaveBeenLastCalledWith(
      '/w/canadawide/leads?type=internet&sort=prop.city%3Aasc&cols=city',
    );

    view.unmount();
    const viewAsc = render(<LeadsInbox workspaceSlug="canadawide" />);
    const ascHeader = await screen.findByRole('columnheader', { name: /City/ });
    expect(ascHeader.getAttribute('aria-sort')).toBe('ascending');

    fireEvent.click(screen.getByRole('button', { name: /City/ }));
    expect(navigation.replace).toHaveBeenLastCalledWith(
      '/w/canadawide/leads?type=internet&sort=prop.city%3Adesc&cols=city',
    );

    viewAsc.unmount();
    render(<LeadsInbox workspaceSlug="canadawide" />);
    const descHeader = await screen.findByRole('columnheader', { name: /City/ });
    expect(descHeader.getAttribute('aria-sort')).toBe('descending');

    fireEvent.click(screen.getByRole('button', { name: /City/ }));
    expect(navigation.replace).toHaveBeenLastCalledWith(
      '/w/canadawide/leads?type=internet&cols=city',
    );
  });

  it('opens a one-type site on its type tab, with no All leads tab repeating it', async () => {
    mocks.getLeadsSummary.mockResolvedValue({
      types: [{ leadType: 'sim_order', total: 6 }],
      archived: 0,
      trash: 0,
      access: { contacts: true, manage: true },
    });
    navigation.search = '';
    render(<LeadsInbox workspaceSlug="canadawide" />);
    await waitFor(() => expect(navigation.replace).toHaveBeenCalled());
    expect(String(navigation.replace.mock.calls.at(-1)?.[0])).toContain('type=sim_order');
    expect(await screen.findByRole('tab', { name: /SIM order\s*6/ })).toBeTruthy();
    expect(screen.queryByRole('tab', { name: /All leads/ })).toBeNull();
  });

  it('keeps the archive and a saved view where they were opened on a one-type site', async () => {
    mocks.getLeadsSummary.mockResolvedValue({
      types: [{ leadType: 'sim_order', total: 6 }],
      archived: 1,
      trash: 1,
      access: { contacts: true, manage: true },
    });
    navigation.search = 'archived=1';
    render(<LeadsInbox workspaceSlug="canadawide" />);
    await screen.findByText('The archive is empty.');
    expect(
      navigation.replace.mock.calls.some((call) => String(call[0]).includes('type=sim_order')),
    ).toBe(false);
  });

  it('keeps contact-property filtering and ordering unavailable without contact access', async () => {
    mocks.getLeadsSummary.mockResolvedValue({
      types: [{ leadType: 'internet', total: 10 }],
      archived: 0,
      trash: 0,
      access: { contacts: false, manage: false },
    });
    mocks.getStaffLeads.mockResolvedValue({
      ...emptyPage,
      access: { contacts: false, manage: false },
    });
    navigation.search = 'type=internet';
    render(<LeadsInbox workspaceSlug="canadawide" />);

    await screen.findByRole('tab', { name: /Internet/ });
    fireEvent.click(screen.getByRole('button', { name: 'Filters' }));
    expect(screen.queryByLabelText('Property')).toBeNull();
    expect(screen.getByLabelText('Assignee')).toBeTruthy();
    fireEvent.keyDown(screen.getByLabelText('Assignee'), { key: 'Escape' });
    await waitFor(() => expect(document.activeElement?.getAttribute('aria-label')).toBe('Filters'));
    // The table's own columns can still be hidden; property columns need contact access.
    fireEvent.click(screen.getByRole('button', { name: 'Display' }));
    expect(screen.queryByLabelText('Sort by')).toBeNull();
    await openPart('Columns');
    expect(screen.getByRole('checkbox', { name: 'Source' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Property columns' })).toBeNull();
    const leadHeader = screen.getByRole('columnheader', { name: 'Lead' });
    expect(leadHeader.getAttribute('aria-sort')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Lead' })).toBeNull();
  });

  it('filters by the site’s own properties and leaves out a property the site hid', async () => {
    mocks.getPropertyModel.mockResolvedValue(siteModel);
    navigation.search = 'type=internet';
    render(<LeadsInbox workspaceSlug="canadawide" />);
    expect(mocks.getPropertyModel).toHaveBeenCalledWith('staff-token', WORKSPACE);

    fireEvent.click(await screen.findByRole('button', { name: 'Filters' }));
    const propertySelect = await screen.findByLabelText('Property');
    await waitFor(() =>
      expect(
        Array.from(propertySelect.querySelectorAll('option')).map((opt) => opt.textContent),
      ).toContain('Referral code'),
    );
    const labels = Array.from(propertySelect.querySelectorAll('option')).map(
      (opt) => opt.textContent,
    );
    // The address's City is hidden; the landing city, also named City, is not.
    expect(labels.filter((label) => label === 'City')).toHaveLength(1);
    expect(propertySelect.querySelector('option[value="city"]')).toBeNull();
    expect(labels).toContain('Street address');

    // A retired option still reads, marked, so old leads can be found.
    fireEvent.change(propertySelect, { target: { value: 'custom_tier' } });
    const tierValue = screen.getByLabelText('Value');
    expect(Array.from(tierValue.querySelectorAll('option')).map((opt) => opt.textContent)).toEqual([
      'Bronze (retired)',
      'Gold',
    ]);
    // The draft starts on an option still offered, not the retired one.
    expect(tierValue).toHaveProperty('value', 'gold');

    fireEvent.change(propertySelect, { target: { value: 'custom_referral_code' } });
    fireEvent.change(screen.getByLabelText('Value'), { target: { value: 'FRIEND' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply filter' }));
    expect(navigation.replace).toHaveBeenLastCalledWith(
      `/w/canadawide/leads?type=internet&where=${encodeURIComponent(
        JSON.stringify([{ key: 'custom_referral_code', op: 'eq', value: 'FRIEND' }]),
      )}`,
    );
  });

  it('waits for the site catalogue before loading a view that names a custom property', async () => {
    let answer: (value: typeof siteModel) => void = () => undefined;
    mocks.getPropertyModel.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    navigation.search = 'type=internet&cols=custom_tier';
    render(<LeadsInbox workspaceSlug="canadawide" />);
    await screen.findByRole('tab', { name: /Internet/ });
    expect(mocks.getStaffLeads).not.toHaveBeenCalled();
    await act(async () => {
      answer(siteModel);
      await Promise.resolve();
    });
    await waitFor(() =>
      expect(mocks.getStaffLeads).toHaveBeenCalledWith(
        'staff-token',
        WORKSPACE,
        expect.objectContaining({ columns: ['custom_tier'] }),
      ),
    );
    expect(mocks.getStaffLeads).toHaveBeenCalledTimes(1);
  });

  it('hides and shows table columns through the URL', async () => {
    navigation.search = 'type=internet';
    const view = render(<LeadsInbox workspaceSlug="canadawide" />);
    expect(await screen.findByRole('columnheader', { name: 'Source' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Display' }));
    await openPart('Columns');
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Source' }));
    expect(navigation.replace).toHaveBeenLastCalledWith(
      '/w/canadawide/leads?type=internet&hide=source',
    );

    view.unmount();
    render(<LeadsInbox workspaceSlug="canadawide" />);
    await screen.findByRole('columnheader', { name: 'Stage' });
    expect(screen.queryByRole('columnheader', { name: 'Source' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Display' }));
    await openPart('Columns');
    const source = await screen.findByRole('checkbox', { name: 'Source' });
    expect(source.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(source);
    expect(navigation.replace).toHaveBeenLastCalledWith('/w/canadawide/leads?type=internet');
  });

  it('moves the hidden columns this browser kept into the URL once', async () => {
    window.localStorage.setItem(
      `gt-table-hidden-cols:${WORKSPACE}`,
      JSON.stringify(['created', 'source', 'nonsense']),
    );
    navigation.search = 'type=internet&q=avery';
    render(<LeadsInbox workspaceSlug="canadawide" />);
    await waitFor(() =>
      expect(navigation.replace).toHaveBeenCalledWith(
        '/w/canadawide/leads?type=internet&hide=created%2Csource',
      ),
    );
    expect(window.localStorage.getItem(`gt-table-hidden-cols:${WORKSPACE}`)).toBeNull();
    expect(navigation.replace).toHaveBeenCalledTimes(1);
  });

  it('rewrites a legacy ?trash=1 link and moves the stored hidden columns in one change', async () => {
    window.localStorage.setItem(
      `gt-table-hidden-cols:${WORKSPACE}`,
      JSON.stringify(['created', 'source']),
    );
    navigation.search = 'trash=1&q=avery';
    render(<LeadsInbox workspaceSlug="canadawide" />);
    await waitFor(() =>
      expect(navigation.replace).toHaveBeenCalledWith(
        '/w/canadawide/leads?archived=1&hide=created%2Csource',
      ),
    );
    expect(navigation.replace).toHaveBeenCalledTimes(1);
    expect(window.localStorage.getItem(`gt-table-hidden-cols:${WORKSPACE}`)).toBeNull();
    // The address it settled on keeps both.
    const settled = new URLSearchParams(navigation.search);
    expect(settled.get('archived')).toBe('1');
    expect(settled.get('hide')).toBe('created,source');
    expect(settled.has('trash')).toBe(false);
  });

  it('sorts from the sort menu', async () => {
    navigation.search = 'type=internet';
    render(<LeadsInbox workspaceSlug="canadawide" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Display' }));
    const menu = await screen.findByRole('dialog');
    fireEvent.change(within(menu).getByLabelText('Sort by'), { target: { value: 'createdAt' } });
    expect(navigation.replace).toHaveBeenLastCalledWith(
      '/w/canadawide/leads?type=internet&sort=createdAt%3Adesc',
    );
  });

  it('says when the site’s properties cannot be read and keeps what the URL asked for', async () => {
    mocks.getPropertyModel.mockRejectedValue(new Error('down'));
    const where = JSON.stringify([{ key: 'custom_referral_code', op: 'eq', value: 'FRIEND' }]);
    navigation.search = `type=internet&where=${encodeURIComponent(where)}&cols=custom_tier`;
    render(<LeadsInbox workspaceSlug="canadawide" />);
    expect(
      await screen.findByText(
        "The CRM had a problem and couldn't load the site's properties. Try again in a minute; if it keeps happening, tell your admin. Showing the built-in properties for now.",
      ),
    ).toBeTruthy();
    expect(screen.getByText(/couldn't load the site's properties/).getAttribute('role')).toBe(
      'alert',
    );

    // Switching tab must not drop the custom filter and column the built-ins cannot read.
    fireEvent.click(await screen.findByRole('tab', { name: /Mobility/ }));
    expect(navigation.replace).toHaveBeenLastCalledWith(
      `/w/canadawide/leads?type=mobility&where=${encodeURIComponent(where)}&cols=custom_tier`,
    );
  });

  it('holds the board until the site catalogue reads a custom filter', async () => {
    let answer: (value: typeof siteModel) => void = () => undefined;
    mocks.getPropertyModel.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    mocks.getLeadBoard.mockResolvedValue({
      leadType: 'internet',
      columns: [],
      access: { contacts: true, manage: true },
    });
    const where = JSON.stringify([{ key: 'custom_referral_code', op: 'eq', value: 'FRIEND' }]);
    navigation.search = `type=internet&layout=board&where=${encodeURIComponent(where)}`;
    render(<LeadsInbox workspaceSlug="canadawide" />);
    await screen.findByRole('tab', { name: /Internet/ });
    expect(mocks.getLeadBoard).not.toHaveBeenCalled();
    await act(async () => {
      answer(siteModel);
      await Promise.resolve();
    });
    await waitFor(() =>
      expect(mocks.getLeadBoard).toHaveBeenCalledWith(
        'staff-token',
        WORKSPACE,
        expect.objectContaining({
          where: [{ key: 'custom_referral_code', op: 'eq', value: 'FRIEND' }],
        }),
      ),
    );
    expect(mocks.getLeadBoard).toHaveBeenCalledTimes(1);
  });

  describe('saved views', () => {
    const READY: SavedView = {
      id: '40000000-0000-4000-8000-000000000001',
      object: 'lead',
      name: 'Ready to call',
      state: {
        ...DEFAULT_LEAD_VIEW_STATE,
        leadType: 'internet',
        assignee: 'me',
        hiddenColumns: ['source'],
      },
      version: 2,
      updatedAt: '2026-10-28T10:00:00.000Z',
    };
    const STUDENTS: SavedView = {
      id: '40000000-0000-4000-8000-000000000002',
      object: 'lead',
      name: 'Students',
      state: { ...DEFAULT_LEAD_VIEW_STATE, leadType: 'mobility' },
      version: 1,
      updatedAt: '2026-10-27T10:00:00.000Z',
    };
    const READY_URL = `type=internet&view=${READY.id}&assignee=me&hide=source`;

    beforeEach(() => {
      mocks.listSavedViews.mockResolvedValue({ views: [READY, STUDENTS], requestId: 'req_test' });
    });

    /** The switcher's trigger, found by the name it currently shows. */
    async function trigger(name: string | RegExp) {
      const button = await screen.findByRole('button', { name: 'Display' });
      await waitFor(() => {
        const title = button.getAttribute('title') ?? '';
        if (typeof name === 'string') expect(title).toContain(name);
        else expect(title).toMatch(name);
      });
      return button;
    }

    it('loads the staff memberâ€™s views once for the site', async () => {
      render(<LeadsInbox workspaceSlug="canadawide" />);
      await trigger('All leads');
      await waitFor(() =>
        expect(mocks.listSavedViews).toHaveBeenCalledWith('staff-token', WORKSPACE),
      );
      expect(mocks.listSavedViews).toHaveBeenCalledTimes(1);
    });

    it('opens a view by rewriting the URL with its state and clearing the search box', async () => {
      navigation.search = 'q=blake';
      render(<LeadsInbox workspaceSlug="canadawide" />);
      fireEvent.click(await trigger('All leads'));
      await openPart('Saved views');
      fireEvent.click(await screen.findByRole('button', { name: 'Ready to call' }));
      expect(navigation.replace).toHaveBeenLastCalledWith(
        `/w/canadawide/leads?type=internet&view=${READY.id}&assignee=me&hide=source`,
      );
      expect(screen.getByRole('searchbox')).toHaveProperty('value', '');
    });

    it('opens a view saved before Archive replaced Trash in the archive', async () => {
      const OLD: SavedView = {
        id: '40000000-0000-4000-8000-000000000003',
        object: 'lead',
        name: 'Old bin',
        // As the contract reads a view saved with the legacy `trash` key.
        state: savedViewStateSchema.parse({
          layout: 'table',
          trash: true,
          due: false,
          where: [],
          columns: [],
          hiddenColumns: [],
        }),
        version: 1,
        updatedAt: '2026-10-26T10:00:00.000Z',
      };
      mocks.listSavedViews.mockResolvedValue({ views: [OLD], requestId: 'req_test' });
      render(<LeadsInbox workspaceSlug="canadawide" />);
      fireEvent.click(await trigger('All leads'));
      await openPart('Saved views');
      fireEvent.click(await screen.findByRole('button', { name: 'Old bin' }));
      expect(navigation.replace).toHaveBeenLastCalledWith(
        `/w/canadawide/leads?archived=1&view=${OLD.id}`,
      );
    });

    it('goes back to All leads with the default state and no view id', async () => {
      navigation.search = `${READY_URL}&sort=createdAt%3Adesc&page=2`;
      render(<LeadsInbox workspaceSlug="canadawide" />);
      fireEvent.click(await trigger(/Ready to call/));
      await openPart('Saved views');
      fireEvent.click(await screen.findByRole('button', { name: 'All leads' }));
      expect(navigation.replace).toHaveBeenLastCalledWith(
        '/w/canadawide/leads?cols=city&hide=nextTask',
      );
    });

    it('names the view the URL points at and starts clean', async () => {
      navigation.search = READY_URL;
      render(<LeadsInbox workspaceSlug="canadawide" />);
      const name = await trigger(/Ready to call/);
      expect(name.textContent).not.toContain('Unsaved changes');
      expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
      expect(navigation.replace).not.toHaveBeenCalled();
    });

    it('keeps saved views in the toolbar menu without rendering a tab row', async () => {
      render(<LeadsInbox workspaceSlug="canadawide" />);
      fireEvent.click(await trigger('All leads'));
      expect(screen.queryByRole('tablist', { name: 'Saved views' })).toBeNull();
      await openPart('Saved views');
      fireEvent.click(await screen.findByRole('button', { name: 'Ready to call' }));
      expect(navigation.replace).toHaveBeenLastCalledWith(`/w/canadawide/leads?${READY_URL}`);
    });

    it('marks the view changed when a filter is edited and keeps its id in the URL', async () => {
      navigation.search = READY_URL;
      const view = render(<LeadsInbox workspaceSlug="canadawide" />);
      await trigger(/Ready to call/);
      fireEvent.click(screen.getByRole('button', { name: /^Filters, \d+ applied$/ }));
      fireEvent.change(screen.getByLabelText('Assignee'), { target: { value: 'none' } });
      expect(navigation.replace).toHaveBeenLastCalledWith(
        `/w/canadawide/leads?type=internet&view=${READY.id}&assignee=none&hide=source`,
      );
      view.rerender(<LeadsInbox workspaceSlug="canadawide" />);
      expect((await trigger(/Ready to call/)).textContent).toContain('Unsaved changes');
      fireEvent.click(screen.getByRole('button', { name: 'Display' }));
      expect(screen.getByRole('button', { name: 'Save' })).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Save as new view' })).toBeTruthy();
    });

    it('does not count the search text or the page as a change', async () => {
      navigation.search = `${READY_URL}&q=blake&page=3`;
      render(<LeadsInbox workspaceSlug="canadawide" />);
      expect((await trigger(/Ready to call/)).textContent).not.toContain('Unsaved changes');
    });

    it('saves the current state over the view with its version', async () => {
      navigation.search = READY_URL;
      const view = render(<LeadsInbox workspaceSlug="canadawide" />);
      await trigger(/Ready to call/);
      fireEvent.click(screen.getByRole('button', { name: /^Filters, \d+ applied$/ }));
      fireEvent.change(screen.getByLabelText('Assignee'), { target: { value: 'none' } });
      view.rerender(<LeadsInbox workspaceSlug="canadawide" />);
      const state = { ...READY.state, assignee: 'none' };
      mocks.updateSavedView.mockResolvedValue({
        view: { ...READY, state, version: 3 },
        requestId: 'req_test',
      });
      fireEvent.click(screen.getByRole('button', { name: 'Display' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Save' }));
      await waitFor(() =>
        expect(mocks.updateSavedView).toHaveBeenCalledWith('staff-token', WORKSPACE, READY.id, {
          expectedVersion: 2,
          state,
        }),
      );
      // The saved copy is now what the list is compared with.
      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'Display' }).textContent).not.toContain(
          'Unsaved changes',
        ),
      );
      expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    });

    it('says when another tab changed the view first', async () => {
      navigation.search = `${READY_URL}&stage=contacted`;
      mocks.updateSavedView.mockRejectedValue(new backend.BackendError('version_conflict'));
      render(<LeadsInbox workspaceSlug="canadawide" />);
      fireEvent.click(screen.getByRole('button', { name: 'Display' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Save' }));
      expect((await screen.findByRole('alert')).textContent).toBe(
        'This view was changed in another tab or window. Reload the page and try again.',
      );
    });

    it('saves the list as a new view and moves onto it', async () => {
      navigation.search = 'type=internet&assignee=me';
      mocks.createSavedView.mockResolvedValue({
        view: {
          ...READY,
          id: '40000000-0000-4000-8000-000000000003',
          name: 'Internet mine',
          version: 1,
          state: { ...DEFAULT_LEAD_VIEW_STATE, leadType: 'internet', assignee: 'me' },
        },
        requestId: 'req_test',
      });
      const view = render(<LeadsInbox workspaceSlug="canadawide" />);
      fireEvent.click(screen.getByRole('button', { name: 'Display' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Save as new view' }));
      const dialog = await screen.findByRole('dialog', { name: 'Save as new view' });
      fireEvent.change(within(dialog).getByLabelText('View name'), {
        target: { value: 'Internet mine' },
      });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Save view' }));
      await waitFor(() =>
        expect(mocks.createSavedView).toHaveBeenCalledWith('staff-token', WORKSPACE, {
          object: 'lead',
          name: 'Internet mine',
          state: { ...DEFAULT_LEAD_VIEW_STATE, leadType: 'internet', assignee: 'me' },
        }),
      );
      await waitFor(() =>
        expect(navigation.replace).toHaveBeenLastCalledWith(
          '/w/canadawide/leads?type=internet&view=40000000-0000-4000-8000-000000000003&assignee=me',
        ),
      );
      view.rerender(<LeadsInbox workspaceSlug="canadawide" />);
      const name = await trigger(/Internet mine/);
      expect(name.textContent).not.toContain('Unsaved changes');
    });

    it.each([
      ['saved_view_name_taken', 'You already have a view with that name. Choose a different name.'],
      ['saved_view_limit', 'You already have 30 views. Delete one you no longer use first.'],
    ])('shows %s in the dialog and keeps it open', async (code, message) => {
      navigation.search = 'type=internet';
      mocks.createSavedView.mockRejectedValue(new backend.BackendError(code));
      render(<LeadsInbox workspaceSlug="canadawide" />);
      fireEvent.click(screen.getByRole('button', { name: 'Display' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Save as new view' }));
      const dialog = await screen.findByRole('dialog');
      fireEvent.change(within(dialog).getByLabelText('View name'), {
        target: { value: 'Students' },
      });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Save view' }));
      expect((await within(dialog).findByRole('alert')).textContent).toBe(message);
      expect(navigation.replace).not.toHaveBeenCalled();
    });

    it('renames a view with its version', async () => {
      render(<LeadsInbox workspaceSlug="canadawide" />);
      fireEvent.click(await trigger('All leads'));
      await openPart('Saved views');
      fireEvent.click(await screen.findByRole('button', { name: 'Rename Students' }));
      mocks.updateSavedView.mockResolvedValue({
        view: { ...STUDENTS, name: 'Mobility', version: 2 },
        requestId: 'req_test',
      });
      const dialog = await screen.findByRole('dialog', { name: 'Rename view' });
      fireEvent.change(within(dialog).getByLabelText('View name'), {
        target: { value: 'Mobility' },
      });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Rename' }));
      await waitFor(() =>
        expect(mocks.updateSavedView).toHaveBeenCalledWith('staff-token', WORKSPACE, STUDENTS.id, {
          expectedVersion: 1,
          name: 'Mobility',
        }),
      );
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      fireEvent.click(screen.getByRole('button', { name: 'Display' }));
      await openPart('Saved views');
      expect(await screen.findByRole('button', { name: 'Mobility' })).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Students' })).toBeNull();
    });

    it('deletes the open view and drops its id, keeping the filters', async () => {
      navigation.search = READY_URL;
      mocks.deleteSavedView.mockResolvedValue({ viewId: READY.id, requestId: 'req_test' });
      render(<LeadsInbox workspaceSlug="canadawide" />);
      fireEvent.click(await trigger(/Ready to call/));
      await openPart('Saved views');
      fireEvent.click(await screen.findByRole('button', { name: 'Delete Ready to call' }));
      const dialog = await screen.findByRole('dialog', { name: 'Delete view' });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Delete view' }));
      await waitFor(() =>
        expect(mocks.deleteSavedView).toHaveBeenCalledWith('staff-token', WORKSPACE, READY.id),
      );
      await waitFor(() =>
        expect(navigation.replace).toHaveBeenLastCalledWith(
          '/w/canadawide/leads?type=internet&assignee=me&hide=source',
        ),
      );
    });

    it('shows All leads for a view id the list does not have, leaving the URL alone', async () => {
      navigation.search = 'type=internet&view=40000000-0000-4000-8000-0000000000ff';
      const view = render(<LeadsInbox workspaceSlug="canadawide" />);
      fireEvent.click(await trigger(/All leads/));
      await openPart('Saved views');
      // The list is here once it names the views.
      await screen.findByRole('button', { name: 'Ready to call' });
      fireEvent.keyDown(screen.getByRole('button', { name: 'Ready to call' }), { key: 'Escape' });
      expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
      expect(navigation.replace).not.toHaveBeenCalled();
      // Until the user acts: the next change drops the dead id.
      fireEvent.click(screen.getByRole('button', { name: 'Filters' }));
      fireEvent.change(screen.getByLabelText('Assignee'), { target: { value: 'me' } });
      expect(navigation.replace).toHaveBeenLastCalledWith(
        '/w/canadawide/leads?type=internet&assignee=me',
      );
      view.unmount();
    });

    it('opens a view naming a property the site hides without it: clean, and never asks for it', async () => {
      const CITY: SavedView = {
        id: '40000000-0000-4000-8000-000000000003',
        object: 'lead',
        name: 'Calgary installs',
        state: {
          ...DEFAULT_LEAD_VIEW_STATE,
          leadType: 'internet',
          where: [
            { key: 'city', op: 'eq', value: 'Calgary' },
            { key: 'planId', op: 'notEmpty' },
          ],
          sort: 'prop.city:desc',
          columns: ['city', 'planId'],
        },
        version: 1,
        updatedAt: '2026-10-28T10:00:00.000Z',
      };
      mocks.listSavedViews.mockResolvedValue({ views: [CITY], requestId: 'req_test' });
      // The site hid the built-in City since the view was saved.
      mocks.getPropertyModel.mockResolvedValue(siteModel);
      // As the backend answers a list that filters, sorts or shows a hidden property.
      mocks.getStaffLeads.mockImplementation(
        async (_token: string, _site: string, query: unknown) => {
          if (JSON.stringify(query).includes('city'))
            throw new backend.BackendError('invalid_request');
          return { ...emptyPage, access: { contacts: true, manage: true } };
        },
      );

      const view = render(<LeadsInbox workspaceSlug="canadawide" />);
      fireEvent.click(await trigger('All leads'));
      await openPart('Saved views');
      fireEvent.click(await screen.findByRole('button', { name: 'Calgary installs' }));

      const url = navigation.replace.mock.lastCall?.[0];
      expect(typeof url).toBe('string');
      expect(String(url)).not.toContain('city');
      const params = new URLSearchParams(String(url).split('?')[1]);
      expect(params.get('view')).toBe(CITY.id);
      expect(params.get('type')).toBe('internet');
      expect(params.get('cols')).toBe('planId');
      expect(JSON.parse(params.get('where') ?? '[]')).toEqual([{ key: 'planId', op: 'notEmpty' }]);
      expect(params.get('sort')).toBeNull();

      view.rerender(<LeadsInbox workspaceSlug="canadawide" />);
      expect((await trigger(/Calgary installs/)).textContent).not.toContain('Unsaved changes');
      expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
      await waitFor(() =>
        expect(mocks.getStaffLeads).toHaveBeenCalledWith(
          'staff-token',
          WORKSPACE,
          expect.objectContaining({ columns: ['planId'] }),
        ),
      );
      // No list request named the hidden property, so none was refused with a 400.
      for (const [, , query] of mocks.getStaffLeads.mock.calls) {
        expect(JSON.stringify(query)).not.toContain('city');
      }
      expect(screen.queryByText(/invalid_request/)).toBeNull();
    });

    it('says when the views could not be loaded and still works as All leads', async () => {
      mocks.listSavedViews.mockRejectedValue(new backend.BackendError('internal_error'));
      render(<LeadsInbox workspaceSlug="canadawide" />);
      expect(await screen.findByText(/couldn't load your saved views/)).toBeTruthy();
      expect(await trigger(/All leads/)).toBeTruthy();
    });
  });
});

describe('LeadsInbox side panel', () => {
  function finishPanelMotion() {
    const panel = screen.getByRole('complementary', { name: 'Lead' });
    fireEvent.transitionEnd(panel);
    fireEvent(panel, new Event('webkitTransitionEnd', { bubbles: true }));
  }
  const LEAD_ID = '90000000-0000-4000-8000-0000000000aa';
  const NOW = '2026-10-26T12:00:00.000Z';
  const row = {
    id: LEAD_ID,
    workspaceId: WORKSPACE,
    leadType: 'internet',
    status: 'submitted',
    stage: 'new',
    contact: { fullName: 'Avery Example', email: 'avery@example.test' },
    contactId: null,
    assignedActorId: null,
    externalRef: null,
    source: 'direct',
    attribution: {},
    consentVersion: null,
    openTaskCount: 0,
    nextTaskDueAt: null,
    deletedAt: null,
    createdAt: NOW,
    updatedAt: NOW,
  };

  beforeEach(() => {
    navigation.replace.mockClear();
    navigation.push.mockClear();
    navigation.search = '';
    window.localStorage.clear();
    window.localStorage.setItem(`gt-leads-table-columns:${WORKSPACE}`, NO_COLUMN_CHOICE);
    for (const mock of Object.values(mocks)) mock.mockReset();
    mocks.listWorkspaceMembers.mockResolvedValue({ members: [] });
    mocks.listSavedViews.mockResolvedValue({ views: [], requestId: 'req_test' });
    mocks.getPropertyModel.mockResolvedValue(propertyModel());
    mocks.getLeadsSummary.mockResolvedValue({
      types: [{ leadType: 'internet', total: 1 }],
      archived: 0,
      trash: 0,
      access: { contacts: true, manage: true },
    });
    mocks.getStaffLeads.mockResolvedValue({
      leads: [row],
      page: { page: 2, pageSize: 50, total: 51 },
      access: { contacts: true, manage: true },
    });
    mocks.getStaffLead.mockResolvedValue({
      lead: {
        ...row,
        form: { schemaVersion: 1, payload: { streetAddress: '12 Example Street' } },
        customValues: {},
      },
      activities: [],
      tasks: [],
      related: [],
      identities: [],
      documents: [],
      allowedMoves: [],
      access: { contacts: true, manage: true },
      requestId: 'req_test',
    });
  });

  it('opens the lead named by ?lead= beside the list, with a link to its full page', async () => {
    navigation.search = `type=internet&lead=${LEAD_ID}`;
    render(<LeadsInbox workspaceSlug="canadawide" />);
    const panel = await screen.findByRole('complementary', { name: 'Lead' });
    expect(
      await within(panel).findByRole('heading', { level: 2, name: 'Avery Example' }),
    ).toBeTruthy();
    expect(within(panel).getAllByText('12 Example Street').length).toBeGreaterThan(0);
    expect(mocks.getStaffLead).toHaveBeenCalledWith('staff-token', WORKSPACE, LEAD_ID, {
      quiet: true,
    });
    expect(within(panel).getByRole('link', { name: 'Open full page' }).getAttribute('href')).toBe(
      `/w/canadawide/leads/${LEAD_ID}`,
    );
    expect(mocks.getPropertyModel).toHaveBeenCalledTimes(1);
    expect(mocks.listWorkspaceMembers).toHaveBeenCalledTimes(1);
    // The list stays where it was.
    expect(screen.getByRole('table')).toBeTruthy();
  });

  it('keeps the table and toolbar mounted while opening the lead panel', async () => {
    navigation.search = `type=internet&lead=${LEAD_ID}`;
    render(<LeadsInbox workspaceSlug="canadawide" />);
    const panel = await screen.findByRole('complementary', { name: 'Lead' });
    expect(panel.getAttribute('data-docked')).toBe('true');
    // The panel is separate from the table and its controls.
    const tabs = screen.getByRole('tablist', { name: 'Lead types' });
    const column = tabs.parentElement?.parentElement;
    expect(column?.contains(screen.getByRole('table'))).toBe(true);
    expect(column?.contains(panel)).toBe(false);
    // The toolbar stays visible so the table does not move vertically.
    const toolbar = screen
      .getByRole('searchbox', { name: 'Search leads' })
      .closest('[data-slot="inbox-toolbar"]');
    expect(toolbar?.className).not.toContain('md:hidden');
  });

  it('steps to the previous and next lead of the list, and over the end of a page', async () => {
    const row = (await mocks.getStaffLeads('', '', {})).leads[0];
    const second = { ...row, id: '90000000-0000-4000-8000-0000000000b2' };
    const third = { ...row, id: '90000000-0000-4000-8000-0000000000b3' };
    mocks.getStaffLeads.mockImplementation(async (_token, _site, request: { page?: number }) => ({
      leads: request.page === 2 ? [third] : [row, second],
      page: { page: request.page ?? 1, pageSize: 2, total: 3 },
      access: { contacts: true, manage: true },
    }));
    navigation.search = `type=internet&lead=${LEAD_ID}`;
    const view = render(<LeadsInbox workspaceSlug="canadawide" />);
    const show = () => view.rerender(<LeadsInbox workspaceSlug="canadawide" />);
    const step = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
    const open = () => new URLSearchParams(navigation.search).get('lead');
    expect(await screen.findByText('1 of 3')).toBeTruthy();
    expect(step('Previous lead').disabled).toBe(true);
    fireEvent.click(step('Next lead'));
    expect(open()).toBe(second.id);
    show();
    expect(await screen.findByText('2 of 3')).toBeTruthy();
    // The third lead is on page 2: the page comes first, then its lead opens.
    fireEvent.click(step('Next lead'));
    expect(new URLSearchParams(navigation.search).get('page')).toBe('2');
    show();
    await waitFor(() => expect(open()).toBe(third.id));
    show();
    expect(await screen.findByText('3 of 3')).toBeTruthy();
    expect(step('Next lead').disabled).toBe(true);
    fireEvent.click(step('Previous lead'));
    show();
    await waitFor(() => expect(open()).toBe(second.id));
  });

  it('opens the panel from a row or its name, keeping the filters and the page', async () => {
    navigation.search = 'type=internet&page=2';
    render(<LeadsInbox workspaceSlug="canadawide" />);
    const name = await screen.findByRole('link', { name: 'Avery Example' });
    expect(name.getAttribute('href')).toBe(
      `/w/canadawide/leads?type=internet&page=2&lead=${LEAD_ID}`,
    );

    fireEvent.click(name);
    expect(navigation.replace).toHaveBeenLastCalledWith(
      `/w/canadawide/leads?type=internet&page=2&lead=${LEAD_ID}`,
    );
    navigation.replace.mockClear();
    fireEvent.click(within(screen.getByRole('table')).getByText('Direct'));
    expect(navigation.replace).toHaveBeenLastCalledWith(
      `/w/canadawide/leads?type=internet&page=2&lead=${LEAD_ID}`,
    );
    expect(navigation.push).not.toHaveBeenCalled();
  });

  it('closes from Escape or its button, clearing only ?lead=, and hands focus back', async () => {
    navigation.search = `type=internet&page=2&lead=${LEAD_ID}`;
    const view = render(<LeadsInbox workspaceSlug="canadawide" />);
    const panel = await screen.findByRole('complementary', { name: 'Lead' });
    await within(panel).findByRole('heading', { name: 'Avery Example' });

    fireEvent.keyDown(document.body, { key: 'Escape' });
    finishPanelMotion();
    expect(navigation.replace).toHaveBeenLastCalledWith('/w/canadawide/leads?type=internet&page=2');
    view.rerender(<LeadsInbox workspaceSlug="canadawide" />);
    await waitFor(() => expect(screen.queryByRole('complementary', { name: 'Lead' })).toBeNull());
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('link', { name: 'Avery Example' })),
    );

    navigation.search = `type=internet&lead=${LEAD_ID}`;
    view.rerender(<LeadsInbox workspaceSlug="canadawide" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Close panel' }));
    finishPanelMotion();
    expect(navigation.replace).toHaveBeenLastCalledWith('/w/canadawide/leads?type=internet');
  });

  it('opens a lead clicked while the panel closes, whether another or the same one', async () => {
    const second = {
      ...row,
      id: '90000000-0000-4000-8000-0000000000b2',
      contact: { ...row.contact, fullName: 'Blake Example' },
    };
    mocks.getStaffLeads.mockResolvedValue({
      leads: [row, second],
      page: { page: 1, pageSize: 50, total: 2 },
      access: { contacts: true, manage: true },
    });
    navigation.search = `type=internet&lead=${LEAD_ID}`;
    const view = render(<LeadsInbox workspaceSlug="canadawide" />);
    const open = () => new URLSearchParams(navigation.search).get('lead');
    const close = () => fireEvent.click(screen.getByRole('button', { name: 'Close panel' }));
    await screen.findByRole('link', { name: 'Blake Example' });

    // The same lead: its panel comes back.
    close();
    fireEvent.click(screen.getByRole('link', { name: 'Avery Example' }));
    expect(screen.getByRole('complementary').getAttribute('data-state')).toBe('open');
    finishPanelMotion();
    expect(open()).toBe(LEAD_ID);

    // Another: the first one finishes closing before the new address has drawn.
    close();
    fireEvent.click(screen.getByRole('link', { name: 'Blake Example' }));
    expect(open()).toBe(second.id);
    finishPanelMotion();
    expect(open()).toBe(second.id);
    view.rerender(<LeadsInbox workspaceSlug="canadawide" />);
    expect(screen.getByRole('complementary').getAttribute('data-state')).toBe('open');
  });

  it('refreshes the list once when the panel saves and keeps its query', async () => {
    mocks.updateStaffLead.mockResolvedValue({
      lead: { ...row, stage: 'contacted', form: null, customValues: {} },
      activities: [],
      allowedMoves: [],
      requestId: 'req_test',
    });
    navigation.search = `type=internet&page=2&lead=${LEAD_ID}`;
    const view = render(<LeadsInbox workspaceSlug="canadawide" />);
    const panel = await screen.findByRole('complementary', { name: 'Lead' });
    await waitFor(() => expect(mocks.getStaffLeads).toHaveBeenCalledTimes(1));
    const [listCall] = mocks.getStaffLeads.mock.calls;

    fireEvent.change(await within(panel).findByLabelText('Stage'), {
      target: { value: 'contacted' },
    });
    await waitFor(() => expect(mocks.updateStaffLead).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(within(panel).getByLabelText<HTMLSelectElement>('Stage').value).toBe('contacted'),
    );
    await waitFor(() => expect(mocks.getStaffLeads).toHaveBeenCalledTimes(2));
    expect(mocks.getStaffLeads.mock.calls[1]).toEqual(listCall);
    expect(screen.getByRole('complementary', { name: 'Lead' })).toBeTruthy();

    fireEvent.click(within(panel).getByRole('button', { name: 'Close panel' }));
    finishPanelMotion();
    view.rerender(<LeadsInbox workspaceSlug="canadawide" />);
    await waitFor(() => expect(screen.queryByRole('complementary', { name: 'Lead' })).toBeNull());

    // Closing a panel where nothing changed asks for nothing.
    navigation.search = `type=internet&page=2&lead=${LEAD_ID}`;
    view.rerender(<LeadsInbox workspaceSlug="canadawide" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Close panel' }));
    finishPanelMotion();
    view.rerender(<LeadsInbox workspaceSlug="canadawide" />);
    await waitFor(() => expect(screen.queryByRole('complementary', { name: 'Lead' })).toBeNull());
    expect(mocks.getStaffLeads).toHaveBeenCalledTimes(2);
  });

  it.each(['table', 'board'])(
    'opening a new lead clears its badge in the %s and the counts, without reading the list again',
    async (layout) => {
      const fresh = { ...row, isNew: true };
      mocks.getStaffLeads.mockResolvedValue({
        leads: [fresh],
        page: { page: 1, pageSize: 50, total: 1 },
        access: { contacts: true, manage: true },
      });
      mocks.getLeadBoard.mockResolvedValue({
        leadType: 'internet',
        columns: [{ stage: 'new', total: 1, leads: [fresh] }],
        access: { contacts: true, manage: true },
      });
      const detail = await mocks.getStaffLead();
      mocks.getStaffLead.mockResolvedValue({ ...detail, lead: { ...detail.lead, isNew: true } });
      mocks.markLeadOpened.mockResolvedValue({ activity: null, requestId: 'req_test' });
      const read = layout === 'board' ? mocks.getLeadBoard : mocks.getStaffLeads;
      const base = `type=internet${layout === 'board' ? '&layout=board' : ''}`;
      navigation.search = base;
      const view = render(<LeadsInbox workspaceSlug="canadawide" />);
      expect(await screen.findByText('New', { selector: '.sr-only' })).toBeTruthy();
      await waitFor(() => expect(mocks.getLeadsSummary).toHaveBeenCalledTimes(1));

      navigation.search = `${base}&lead=${LEAD_ID}`;
      view.rerender(<LeadsInbox workspaceSlug="canadawide" />);
      await waitFor(() => expect(mocks.markLeadOpened).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(mocks.getLeadsSummary).toHaveBeenCalledTimes(2));
      await waitFor(() => expect(screen.queryByText('New', { selector: '.sr-only' })).toBeNull());

      fireEvent.click(await screen.findByRole('button', { name: 'Close panel' }));
      finishPanelMotion();
      navigation.search = base;
      view.rerender(<LeadsInbox workspaceSlug="canadawide" />);
      await waitFor(() => expect(screen.queryByRole('complementary', { name: 'Lead' })).toBeNull());
      expect(read).toHaveBeenCalledTimes(1);

      // The other layout asks once too, not again for the lead opened before.
      const otherRead = layout === 'board' ? mocks.getStaffLeads : mocks.getLeadBoard;
      navigation.search = `type=internet${layout === 'board' ? '' : '&layout=board'}`;
      view.rerender(<LeadsInbox workspaceSlug="canadawide" />);
      await waitFor(() => expect(otherRead).toHaveBeenCalled());
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
      expect(otherRead).toHaveBeenCalledTimes(1);
    },
  );

  it('opening and closing a panel keeps the table with a property filter and column', async () => {
    const where = encodeURIComponent(
      JSON.stringify([{ key: 'permitType', op: 'eq', value: 'student' }]),
    );
    const base = `type=sim_order&cols=permitType&where=${where}`;
    navigation.search = base;
    const view = render(<LeadsInbox workspaceSlug="canadawide" />);
    await waitFor(() => expect(mocks.getStaffLeads).toHaveBeenCalledTimes(1));

    navigation.search = `${base}&lead=${LEAD_ID}`;
    view.rerender(<LeadsInbox workspaceSlug="canadawide" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Close panel' }));
    finishPanelMotion();
    navigation.search = base;
    view.rerender(<LeadsInbox workspaceSlug="canadawide" />);
    await waitFor(() => expect(screen.queryByRole('complementary', { name: 'Lead' })).toBeNull());
    expect(mocks.getStaffLeads).toHaveBeenCalledTimes(1);
  });

  it('opening and closing a panel keeps the board with a property filter', async () => {
    mocks.getLeadBoard.mockResolvedValue({
      leadType: 'sim_order',
      columns: [],
      access: { contacts: true, manage: true },
    });
    const where = encodeURIComponent(
      JSON.stringify([{ key: 'permitType', op: 'eq', value: 'student' }]),
    );
    const base = `type=sim_order&layout=board&cols=permitType&where=${where}`;
    navigation.search = base;
    const view = render(<LeadsInbox workspaceSlug="canadawide" />);
    await waitFor(() => expect(mocks.getLeadBoard).toHaveBeenCalledTimes(1));

    navigation.search = `${base}&lead=${LEAD_ID}`;
    view.rerender(<LeadsInbox workspaceSlug="canadawide" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Close panel' }));
    finishPanelMotion();
    navigation.search = base;
    view.rerender(<LeadsInbox workspaceSlug="canadawide" />);
    await waitFor(() => expect(screen.queryByRole('complementary', { name: 'Lead' })).toBeNull());
    expect(mocks.getLeadBoard).toHaveBeenCalledTimes(1);
  });

  it('refreshes counts on save and skips refresh when closing without edits', async () => {
    mocks.updateStaffLead.mockResolvedValue({
      lead: { ...row, stage: 'contacted', form: null, customValues: {} },
      activities: [],
      allowedMoves: [],
      requestId: 'req_test',
    });
    navigation.search = `type=internet&lead=${LEAD_ID}`;
    const view = render(<LeadsInbox workspaceSlug="canadawide" />);
    const panel = await screen.findByRole('complementary', { name: 'Lead' });
    await waitFor(() => expect(mocks.getLeadsSummary).toHaveBeenCalledTimes(1));

    // Nothing changed: closing asks for no counts.
    fireEvent.click(within(panel).getByRole('button', { name: 'Close panel' }));
    finishPanelMotion();
    view.rerender(<LeadsInbox workspaceSlug="canadawide" />);
    await waitFor(() => expect(screen.queryByRole('complementary', { name: 'Lead' })).toBeNull());
    expect(mocks.getLeadsSummary).toHaveBeenCalledTimes(1);

    // A saved change refreshes counts before the panel closes.
    mocks.getLeadsSummary.mockResolvedValue({
      types: [{ leadType: 'internet', total: 0 }],
      archived: 1,
      trash: 1,
      access: { contacts: true, manage: true },
    });
    navigation.search = `type=internet&lead=${LEAD_ID}`;
    view.rerender(<LeadsInbox workspaceSlug="canadawide" />);
    const reopened = await screen.findByRole('complementary', { name: 'Lead' });
    fireEvent.change(await within(reopened).findByLabelText('Stage'), {
      target: { value: 'contacted' },
    });
    await waitFor(() => expect(mocks.updateStaffLead).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(mocks.getLeadsSummary).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole('tab', { name: /Archive/ })).toBeNull();
    fireEvent.click(within(reopened).getByRole('button', { name: 'Close panel' }));
    finishPanelMotion();
    view.rerender(<LeadsInbox workspaceSlug="canadawide" />);
    await waitFor(() => expect(screen.queryByRole('complementary', { name: 'Lead' })).toBeNull());
    expect(mocks.getLeadsSummary).toHaveBeenCalledTimes(2);
  });
});

describe('LeadsInbox export', () => {
  const LEAD_1 = '90000000-0000-4000-8000-000000000001';
  const LEAD_2 = '90000000-0000-4000-8000-000000000002';

  function simOrder(id: string, fullName: string) {
    return {
      id,
      workspaceId: WORKSPACE,
      leadType: 'sim_order',
      status: 'submitted',
      stage: 'pending',
      contact: { fullName },
      contactId: null,
      assignedActorId: null,
      externalRef: null,
      source: 'direct',
      attribution: {},
      consentVersion: null,
      openTaskCount: 0,
      nextTaskDueAt: null,
      countdownDate: '2026-12-01',
      deletedAt: null,
      createdAt: '2026-10-20T09:00:00.000Z',
      updatedAt: '2026-10-21T10:00:00.000Z',
    };
  }

  const exporter = { contacts: true, manage: true, export: true, revenue: false };

  beforeEach(() => {
    navigation.replace.mockClear();
    navigation.search = 'type=sim_order';
    window.localStorage.clear();
    window.localStorage.setItem(`gt-leads-table-columns:${WORKSPACE}`, NO_COLUMN_CHOICE);
    for (const mock of Object.values(mocks)) mock.mockReset();
    download.saveBlob.mockReset();
    mocks.listWorkspaceMembers.mockResolvedValue({ members: [] });
    mocks.listSavedViews.mockResolvedValue({ views: [], requestId: 'req_test' });
    mocks.getPropertyModel.mockResolvedValue(propertyModel());
    mocks.getLeadsSummary.mockResolvedValue({
      types: [
        { leadType: 'sim_order', total: 132 },
        { leadType: 'internet', total: 20 },
      ],
      archived: 0,
      trash: 0,
      access: exporter,
    });
    mocks.getStaffLeads.mockResolvedValue({
      leads: [simOrder(LEAD_1, 'Avery Example'), simOrder(LEAD_2, 'Blake Example')],
      page: { page: 1, pageSize: 50, total: 132 },
      access: exporter,
    });
    mocks.exportLeads.mockResolvedValue({
      blob: new Blob(['PK']),
      fileName: 'canadawide-leads-sim-order-2026-11-11.xlsx',
      rowCount: 2,
    });
  });

  it('has no Export button and no checkboxes for someone who may neither export nor archive', async () => {
    const access = { contacts: true, manage: false };
    mocks.getLeadsSummary.mockResolvedValue({
      types: [{ leadType: 'sim_order', total: 132 }],
      archived: 0,
      trash: 0,
      access,
    });
    mocks.getStaffLeads.mockResolvedValue({
      leads: [simOrder(LEAD_1, 'Avery Example')],
      page: { page: 1, pageSize: 50, total: 1 },
      access,
    });
    render(<LeadsInbox workspaceSlug="canadawide" />);
    await screen.findByRole('link', { name: 'Avery Example' });
    expect(screen.queryByRole('button', { name: 'Export' })).toBeNull();
    expect(screen.queryByRole('checkbox', { name: /^Select / })).toBeNull();
  });

  it('ticks leads for archiving without export access, with no Export action', async () => {
    const access = { contacts: true, manage: true };
    mocks.getLeadsSummary.mockResolvedValue({
      types: [{ leadType: 'sim_order', total: 132 }],
      archived: 0,
      trash: 0,
      access,
    });
    mocks.getStaffLeads.mockResolvedValue({
      leads: [simOrder(LEAD_1, 'Avery Example')],
      page: { page: 1, pageSize: 50, total: 1 },
      access,
    });
    render(<LeadsInbox workspaceSlug="canadawide" />);
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Select Avery Example' }));
    const bar = screen.getByRole('group', { name: 'Selected leads' });
    expect(within(bar).getByRole('button', { name: 'Archive' })).toBeTruthy();
    expect(within(bar).queryByRole('button', { name: 'Export' })).toBeNull();
  });

  it('exports every lead matching the filters, as the list asked for them', async () => {
    navigation.search = `type=sim_order&stage=pending&q=ada&sort=${encodeURIComponent(
      'prop.arrivalDate:asc',
    )}&cols=permitType&hide=source&where=${encodeURIComponent(
      JSON.stringify([{ key: 'permitType', op: 'eq', value: 'student' }]),
    )}`;
    render(<LeadsInbox workspaceSlug="canadawide" />);
    await screen.findByRole('link', { name: 'Avery Example' });
    expect(screen.queryByRole('button', { name: 'Export' })).toBeNull();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select all leads on this page' }));
    const selection = within(screen.getByRole('group', { name: 'Selected leads' }));
    fireEvent.click(selection.getByRole('button', { name: 'Select all 132' }));
    fireEvent.click(selection.getByRole('button', { name: 'Export' }));

    const dialog = await screen.findByRole('dialog', { name: 'Export leads to Excel' });
    expect(within(dialog).getByText('All leads matching the current filters (132)')).toBeTruthy();
    // The table's columns are ticked: next task, the arrival countdown, the property column
    // and last activity; Source is hidden in this view, so it is offered but not ticked.
    const ticked = (name: string) =>
      within(dialog).getByRole('checkbox', { name }).getAttribute('aria-checked') === 'true';
    expect(ticked('Arrival in Canada')).toBe(true);
    expect(ticked('Visa / permit type')).toBe(true);
    expect(ticked('Next task due')).toBe(true);
    expect(ticked('Updated (UTC)')).toBe(true);
    expect(ticked('Source')).toBe(false);
    // Money is the owner's.
    expect(within(dialog).queryByRole('checkbox', { name: 'Commission' })).toBeNull();

    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Export' }));
    });
    const listed = mocks.getStaffLeads.mock.lastCall?.[2];
    expect(mocks.exportLeads).toHaveBeenCalledWith('staff-token', WORKSPACE, {
      scope: {
        kind: 'filter',
        // The same filters the table sent the list, minus the page and the columns.
        filter: {
          type: listed.type,
          stage: listed.stage,
          q: listed.q,
          view: listed.view,
          where: listed.where,
          sort: listed.sort,
        },
      },
      fields: [
        'prop.arrivalDate',
        'prop.permitType',
        'updatedAt',
        'openTaskCount',
        'nextTaskDueAt',
      ],
    });
    expect(listed).toMatchObject({
      type: 'sim_order',
      stage: 'pending',
      q: 'ada',
      view: 'active',
      sort: 'prop.arrivalDate:asc',
      where: [{ key: 'permitType', op: 'eq', value: 'student' }],
    });
    expect(download.saveBlob).toHaveBeenCalledWith(
      expect.any(Blob),
      'canadawide-leads-sim-order-2026-11-11.xlsx',
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(
      screen.getByText('Exported 2 leads to canadawide-leads-sim-order-2026-11-11.xlsx.'),
    ).toBeTruthy();
  });

  it('exports the ticked leads, and lets the ticks go when the filters change', async () => {
    const view = render(<LeadsInbox workspaceSlug="canadawide" />);
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Select Avery Example' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Blake Example' }));
    // Ticking opens no lead.
    expect(navigation.replace).not.toHaveBeenCalledWith(
      expect.stringContaining('lead='),
      expect.anything(),
    );
    // The selection's actions sit together above the table.
    const bar = screen.getByRole('group', { name: 'Selected leads' });
    expect(within(bar).getByText('2 selected')).toBeTruthy();
    expect(screen.queryByRole('status', { name: 'Selected leads' })).toBeNull();

    fireEvent.click(within(bar).getByRole('button', { name: 'Export' }));
    const dialog = await screen.findByRole('dialog', { name: 'Export leads to Excel' });
    const selected = within(dialog).getByRole('radio', { name: 'Selected leads (2)' });
    expect(selected instanceof HTMLInputElement && selected.checked).toBe(true);
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Export' }));
    });
    expect(mocks.exportLeads.mock.lastCall?.[2].scope).toEqual({
      kind: 'ids',
      ids: [LEAD_1, LEAD_2],
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // The ticks stay after an export, for another with other fields.
    expect(screen.getByText('2 selected')).toBeTruthy();

    // Another page keeps them; another tab does not.
    navigation.search = 'type=sim_order&page=2';
    view.rerender(<LeadsInbox workspaceSlug="canadawide" />);
    expect(await screen.findByText('2 selected')).toBeTruthy();
    navigation.search = 'type=sim_order&stage=verified';
    view.rerender(<LeadsInbox workspaceSlug="canadawide" />);
    await waitFor(() => expect(screen.queryByRole('group', { name: 'Selected leads' })).toBeNull());
  });

  it('archives the ticked leads after asking, then lists and counts again', async () => {
    mocks.setLeadArchived.mockResolvedValue({ requestId: 'req_test' });
    render(<LeadsInbox workspaceSlug="canadawide" />);
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Select Avery Example' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Blake Example' }));
    const listsBefore = mocks.getStaffLeads.mock.calls.length;
    const bar = screen.getByRole('group', { name: 'Selected leads' });
    fireEvent.click(within(bar).getByRole('button', { name: 'Archive' }));
    const dialog = await screen.findByRole('dialog', { name: 'Archive 2 leads?' });
    expect(mocks.setLeadArchived).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Archive' }));
    });
    expect(mocks.setLeadArchived.mock.calls.map((call) => [call[2], call[3]])).toEqual([
      [LEAD_1, true],
      [LEAD_2, true],
    ]);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByText('Archived 2 leads.')).toBeTruthy();
    expect(screen.queryByRole('group', { name: 'Selected leads' })).toBeNull();
    await waitFor(() => expect(mocks.getStaffLeads.mock.calls.length).toBeGreaterThan(listsBefore));
  });

  it('adds one tag to every ticked lead', async () => {
    mocks.listLeadTags.mockResolvedValue({
      tags: [{ tag: 'No answer', leads: 2, automations: ['Follow up'] }],
      requestId: 'req-1',
    });
    mocks.updateStaffLead.mockResolvedValue({});
    render(<LeadsInbox workspaceSlug="canadawide" />);
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Select Avery Example' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Blake Example' }));
    const bar = screen.getByRole('group', { name: 'Selected leads' });
    fireEvent.click(within(bar).getByRole('button', { name: 'Add tag' }));
    await act(async () => {
      fireEvent.click(await screen.findByRole('option', { name: /No answer/ }));
    });
    expect(mocks.updateStaffLead.mock.calls.map((call) => [call[2], call[3]])).toEqual([
      [LEAD_1, { addTags: ['No answer'] }],
      [LEAD_2, { addTags: ['No answer'] }],
    ]);
    expect(await screen.findByText('Added “No answer” to 2 leads.')).toBeTruthy();
  });

  it('says how many could not be archived', async () => {
    mocks.setLeadArchived
      .mockResolvedValueOnce({ requestId: 'req_test' })
      .mockRejectedValueOnce(new backend.BackendError('internal_error'));
    render(<LeadsInbox workspaceSlug="canadawide" />);
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Select Avery Example' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Blake Example' }));
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Selected leads' })).getByRole('button', {
        name: 'Archive',
      }),
    );
    const dialog = await screen.findByRole('dialog', { name: 'Archive 2 leads?' });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Archive' }));
    });
    expect(
      await screen.findByText('Archived 1 of 2. 1 couldn’t be changed; try those again.'),
    ).toBeTruthy();
  });

  it('“select all matching” exports by the filters, not by ids', async () => {
    render(<LeadsInbox workspaceSlug="canadawide" />);
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Select all leads on this page' }));
    const bar = screen.getByRole('group', { name: 'Selected leads' });
    fireEvent.click(within(bar).getByRole('button', { name: 'Select all 132' }));
    expect(within(bar).getByText('All 132')).toBeTruthy();
    // Archive works on ticked leads only.
    expect(within(bar).getByRole('button', { name: 'Archive' }).hasAttribute('disabled')).toBe(
      true,
    );
    fireEvent.click(within(bar).getByRole('button', { name: 'Export' }));
    const dialog = await screen.findByRole('dialog', { name: 'Export leads to Excel' });
    expect(within(dialog).queryByRole('radio')).toBeNull();
    expect(within(dialog).getByText('All leads matching the current filters (132)')).toBeTruthy();
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Export' }));
    });
    expect(mocks.exportLeads.mock.lastCall?.[2].scope).toEqual({
      kind: 'filter',
      filter: { type: 'sim_order', view: 'active' },
    });
  });

  it('keeps the dialog open with the reason when the export is refused', async () => {
    mocks.exportLeads.mockRejectedValue(new backend.BackendError('rate_limited'));
    render(<LeadsInbox workspaceSlug="canadawide" />);
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Select Avery Example' }));
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Selected leads' })).getByRole('button', {
        name: 'Export',
      }),
    );
    const dialog = await screen.findByRole('dialog', { name: 'Export leads to Excel' });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Export' }));
    });
    expect((await within(dialog).findByRole('alert')).textContent).toBe(
      'Too many exports just now. Try again in a few minutes.',
    );
    expect(download.saveBlob).not.toHaveBeenCalled();
    expect(screen.queryByText(/^Exported/)).toBeNull();
  });
});

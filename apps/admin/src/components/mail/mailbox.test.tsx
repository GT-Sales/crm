import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mailboxResponseSchema } from '@gt-sales/contracts';

import { BackendError } from '../../lib/api';
import { Mailbox } from './mailbox';

const mocks = vi.hoisted(() => ({
  listMailbox: vi.fn(),
  getStaffLeads: vi.fn(),
  emailLeadCustomer: vi.fn(),
  replace: vi.fn(),
  // An empty text stands for no `?lead=`.
  lead: { current: '' },
  assistant: {
    open: vi.fn(),
    send: vi.fn<(text: string) => boolean>(),
    newChat: vi.fn(),
    available: true,
    load: 'idle',
  },
}));
vi.mock('../../lib/api', async (original) => ({
  ...(await original<typeof import('../../lib/api')>()),
  listMailbox: mocks.listMailbox,
  getStaffLeads: mocks.getStaffLeads,
  emailLeadCustomer: mocks.emailLeadCustomer,
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: mocks.replace }),
  usePathname: () => '/w/getcanadasim/mail',
  useSearchParams: () => ({
    get: (name: string) => (name === 'lead' && mocks.lead.current ? mocks.lead.current : null),
  }),
}));
vi.mock('../ai/assistant-provider', () => ({
  useOptionalAssistant: () => ({
    capabilities: { status: 'ready', data: { available: mocks.assistant.available } },
    open: mocks.assistant.open,
    send: mocks.assistant.send,
    newChat: mocks.assistant.newChat,
    conversations: {
      get load() {
        return { status: mocks.assistant.load };
      },
    },
  }),
}));
const SELF = '20000000-0000-4000-8000-000000000001';
const WORKSPACE = '10000000-0000-4000-8000-000000000001';
vi.mock('../leads/use-lead-workspace', () => ({
  useLeadWorkspace: () => ({
    workspaceId: WORKSPACE,
    accessToken: 'staff-token',
    members: [
      {
        membershipId: '30000000-0000-4000-8000-000000000001',
        actorId: SELF,
        displayName: 'Takib',
        roles: ['owner'],
        isSelf: true,
      },
    ],
  }),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  mocks.lead.current = '';
  mocks.assistant.available = true;
  mocks.assistant.load = 'idle';
  mocks.assistant.send.mockReset();
  mocks.assistant.send.mockReturnValue(true);
});

const NOW = '2026-11-13T10:00:00.000Z';
const NADIA = '90000000-0000-4000-8000-000000000001';
const MARCO = '90000000-0000-4000-8000-000000000002';
const nadia = { id: NADIA, leadType: 'sim_order', name: 'Nadia Khan' };
const page = (items: Record<string, unknown>[], total = items.length, repliesEnabled = false) =>
  mailboxResponseSchema.parse({
    // A mail the CRM sent, unless the fixture says it is the customer's reply.
    items: items.map((item) => ({ direction: 'out', ...item })),
    repliesEnabled,
    page: { page: 1, pageSize: 50, total },
    requestId: '70000000-0000-4000-8000-000000000001',
  });
const people = () =>
  page([
    {
      id: '92000000-0000-4000-8000-000000000001',
      createdAt: NOW,
      actorId: SELF,
      subject: 'Your SIM is on its way',
      text: 'Hi Nadia,\nit was mailed today.',
      mailStatus: 'delivered',
      mails: 2,
      lead: nadia,
    },
    {
      id: '92000000-0000-4000-8000-000000000002',
      createdAt: NOW,
      actorId: SELF,
      automation: 'order_received',
      automationName: 'Order received email',
      template: 'order_received',
      mails: 1,
      lead: { id: MARCO, leadType: 'sim_order', name: 'Marco Rossi' },
    },
  ]);
/** Nadia's conversation as the backend sends it: newest first. */
const thread = () =>
  page([
    {
      id: '92000000-0000-4000-8000-000000000001',
      createdAt: NOW,
      actorId: SELF,
      subject: 'Your SIM is on its way',
      text: 'Hi Nadia,\nit was mailed today.',
      mailStatus: 'delivered',
      lead: nadia,
    },
    {
      id: '92000000-0000-4000-8000-000000000003',
      createdAt: '2026-11-10T10:00:00.000Z',
      actorId: SELF,
      automation: 'order_received',
      automationName: 'Order received email',
      template: 'order_received',
      lead: nadia,
    },
  ]);
const answer = () =>
  mocks.listMailbox.mockImplementation(async (_token, _site, query: { leadId?: string }) =>
    query.leadId ? thread() : people(),
  );

describe('Mailbox', () => {
  it('puts focus on the thread and returns it to the customer when going back', async () => {
    answer();
    const view = render(<Mailbox workspaceSlug="getcanadasim" />);
    const customer = await screen.findByRole('button', { name: /Nadia Khan/ });
    fireEvent.click(customer);

    mocks.lead.current = NADIA;
    view.rerender(<Mailbox workspaceSlug="getcanadasim" />);
    expect(await screen.findByRole('heading', { name: 'Nadia Khan' })).toBe(document.activeElement);
    fireEvent.click(screen.getByRole('button', { name: 'Back to the list' }));

    mocks.lead.current = '';
    view.rerender(<Mailbox workspaceSlug="getcanadasim" />);
    expect(document.activeElement).toBe(customer);
  });

  it('lists each customer once and opens one from the list', async () => {
    answer();
    render(<Mailbox workspaceSlug="getcanadasim" />);

    const list = await screen.findByRole('list', { name: 'Conversations' });
    expect(mocks.listMailbox).toHaveBeenCalledWith('staff-token', WORKSPACE, { page: 1 });
    const rows = within(list).getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(rows[0]?.textContent).toContain('Nadia Khan');
    expect(rows[0]?.textContent).toContain('Your SIM is on its way');
    expect(within(list).getByTitle('2 emails')).toBeTruthy();
    expect(rows[1]?.textContent).toContain('Order received email');
    // Nothing is open until a customer is chosen.
    expect(screen.queryByRole('form', { name: 'New email' })).toBeNull();

    const first = rows[0];
    if (!first) throw new Error('expected a customer');
    fireEvent.click(within(first).getByRole('button'));
    expect(mocks.replace).toHaveBeenCalledWith(`/w/getcanadasim/mail?lead=${NADIA}`, {
      scroll: false,
    });
  });

  it('shows the chosen customer’s emails oldest first and sends from the reply composer', async () => {
    mocks.lead.current = NADIA;
    answer();
    mocks.emailLeadCustomer.mockResolvedValue({ activity: { id: 'x' } });
    render(<Mailbox workspaceSlug="getcanadasim" />);

    const conversation = await screen.findByRole('region', { name: 'Emails to Nadia Khan' });
    const mails = await within(conversation).findAllByRole('listitem');
    expect(mocks.listMailbox).toHaveBeenCalledWith('staff-token', WORKSPACE, { leadId: NADIA });
    expect(mails).toHaveLength(2);
    expect(mails[0]?.textContent).toContain('Order received email');
    expect(mails[0]?.textContent).toContain('were not kept');
    expect(mails[1]?.textContent).toContain('it was mailed today.');
    expect(mails[1]?.textContent).toContain('Delivered');
    expect(
      within(conversation)
        .getByRole('link', { name: /Open lead/ })
        .getAttribute('href'),
    ).toBe(`/w/getcanadasim/leads/${NADIA}`);

    expect(within(conversation).queryByRole('form', { name: 'New email' })).toBeNull();
    fireEvent.click(within(conversation).getByRole('button', { name: 'Reply' }));
    const form = within(conversation).getByRole('form', { name: 'New email' });
    const send = within(form).getByRole('button', { name: 'Send' });
    expect(send).toHaveProperty('disabled', true);
    fireEvent.change(within(form).getByLabelText('Subject'), { target: { value: ' Hello ' } });
    fireEvent.change(within(form).getByLabelText('Message'), { target: { value: 'All set.' } });
    const before = mocks.listMailbox.mock.calls.length;
    fireEvent.click(send);
    await waitFor(() =>
      expect(mocks.emailLeadCustomer).toHaveBeenCalledWith('staff-token', WORKSPACE, NADIA, {
        subject: 'Hello',
        body: 'All set.',
      }),
    );
    // The box empties and both the conversation and the list are read again.
    await waitFor(() => expect(within(form).getByLabelText('Message')).toHaveProperty('value', ''));
    await waitFor(() => expect(mocks.listMailbox.mock.calls.length).toBeGreaterThan(before + 1));
  });

  it('keeps an unsent draft when closing and reopening the composer', async () => {
    mocks.lead.current = NADIA;
    answer();
    render(<Mailbox workspaceSlug="getcanadasim" />);
    const conversation = within(
      await screen.findByRole('region', { name: 'Emails to Nadia Khan' }),
    );
    fireEvent.click(conversation.getByRole('button', { name: 'Reply' }));
    expect(conversation.getByLabelText('Subject')).toBe(document.activeElement);
    fireEvent.change(conversation.getByLabelText('Message'), { target: { value: 'A draft' } });
    fireEvent.click(conversation.getByRole('button', { name: 'Close composer' }));
    expect(conversation.queryByRole('form', { name: 'New email' })).toBeNull();
    const reply = conversation.getByRole('button', { name: 'Reply' });
    expect(reply).toBe(document.activeElement);
    fireEvent.click(reply);
    expect(conversation.getByLabelText('Message')).toHaveProperty('value', 'A draft');
    expect(mocks.emailLeadCustomer).not.toHaveBeenCalled();
  });

  it('hands a brief to Ask AI, which drafts the email for this customer', async () => {
    mocks.lead.current = NADIA;
    answer();
    render(<Mailbox workspaceSlug="getcanadasim" />);
    const conversation = await screen.findByRole('region', { name: 'Emails to Nadia Khan' });

    fireEvent.click(within(conversation).getByRole('button', { name: 'Reply' }));
    fireEvent.click(within(conversation).getByRole('button', { name: 'Write with AI' }));
    const ask = within(conversation).getByRole('form', { name: 'Write with AI' });
    fireEvent.change(within(ask).getByLabelText('What should the email say?'), {
      target: { value: 'Say the SIM ships tomorrow.' },
    });
    fireEvent.click(within(ask).getByRole('button', { name: 'Write the draft' }));

    expect(mocks.assistant.open).toHaveBeenCalled();
    expect(mocks.assistant.send).toHaveBeenCalledWith(
      'Write an email to this customer (Nadia Khan). Say the SIM ships tomorrow.',
    );
    // Nothing was sent by the page itself.
    expect(mocks.emailLeadCustomer).not.toHaveBeenCalled();
  });

  it('keeps the brief when Ask AI could not take it, and starts a new chat when the open one is not usable', async () => {
    mocks.lead.current = NADIA;
    answer();
    render(<Mailbox workspaceSlug="getcanadasim" />);
    const conversation = await screen.findByRole('region', { name: 'Emails to Nadia Khan' });
    fireEvent.click(within(conversation).getByRole('button', { name: 'Reply' }));
    fireEvent.click(within(conversation).getByRole('button', { name: 'Write with AI' }));
    const ask = within(conversation).getByRole('form', { name: 'Write with AI' });
    const box = within(ask).getByLabelText('What should the email say?');
    fireEvent.change(box, { target: { value: 'Say the SIM ships tomorrow.' } });

    // An answer is still coming: nothing is sent and the brief stays.
    mocks.assistant.send.mockReturnValue(false);
    fireEvent.click(within(ask).getByRole('button', { name: 'Write the draft' }));
    expect(box).toHaveProperty('value', 'Say the SIM ships tomorrow.');
    expect(mocks.assistant.newChat).not.toHaveBeenCalled();

    // The open conversation is gone: a new chat takes the brief.
    mocks.assistant.load = 'not_found';
    mocks.assistant.send.mockReturnValueOnce(false).mockReturnValueOnce(true);
    fireEvent.click(within(ask).getByRole('button', { name: 'Write the draft' }));
    expect(mocks.assistant.newChat).toHaveBeenCalledTimes(1);
    expect(mocks.assistant.send).toHaveBeenLastCalledWith(
      'Write an email to this customer (Nadia Khan). Say the SIM ships tomorrow.',
    );
    expect(within(conversation).queryByRole('form', { name: 'Write with AI' })).toBeNull();
  });

  it('offers no AI button where Ask AI is not available', async () => {
    mocks.lead.current = NADIA;
    mocks.assistant.available = false;
    answer();
    render(<Mailbox workspaceSlug="getcanadasim" />);
    const conversation = await screen.findByRole('region', { name: 'Emails to Nadia Khan' });
    fireEvent.click(within(conversation).getByRole('button', { name: 'Reply' }));
    expect(screen.queryByRole('button', { name: 'Write with AI' })).toBeNull();
  });

  it('finds a customer to write to with New email', async () => {
    answer();
    mocks.getStaffLeads.mockResolvedValue({
      leads: [
        {
          id: '90000000-0000-4000-8000-000000000003',
          leadType: 'sim_order',
          contact: { fullName: 'Priya Sharma', email: 'priya@example.test', phone: null },
        },
      ],
    });
    const view = render(<Mailbox workspaceSlug="getcanadasim" />);
    await screen.findByRole('list', { name: 'Conversations' });

    fireEvent.click(screen.getByRole('button', { name: 'New email' }));
    fireEvent.change(screen.getByLabelText('Write to'), { target: { value: 'priya' } });
    const found = await screen.findByRole('list', { name: 'Customers found' });
    expect(mocks.getStaffLeads).toHaveBeenCalledWith('staff-token', WORKSPACE, {
      q: 'priya',
      view: 'active',
      pageSize: 6,
    });
    fireEvent.click(within(found).getByRole('button', { name: /Priya Sharma/ }));
    expect(mocks.replace).toHaveBeenCalledWith(
      '/w/getcanadasim/mail?lead=90000000-0000-4000-8000-000000000003',
      { scroll: false },
    );
    mocks.lead.current = '90000000-0000-4000-8000-000000000003';
    view.rerender(<Mailbox workspaceSlug="getcanadasim" />);
    expect(await screen.findByRole('form', { name: 'New email' })).toBeTruthy();
    expect(screen.getByLabelText('Subject')).toBe(document.activeElement);
  });

  it('shows the customer’s reply in the conversation, set apart from the site’s mails', async () => {
    mocks.lead.current = NADIA;
    const reply = {
      id: '92000000-0000-4000-8000-000000000009',
      createdAt: '2026-11-13T12:00:00.000Z',
      actorId: '00000000-0000-4000-8000-00000000a002',
      direction: 'in',
      subject: 'Re: Your SIM is on its way',
      text: 'Thanks, got it.',
      lead: nadia,
    };
    mocks.listMailbox.mockImplementation(async (_token, _site, query: { leadId?: string }) =>
      query.leadId
        ? page([reply, ...thread().items], 3, true)
        : page([{ ...reply, mails: 3 }], 1, true),
    );
    render(<Mailbox workspaceSlug="getcanadasim" />);

    const conversation = await screen.findByRole('region', { name: 'Emails to Nadia Khan' });
    const mails = await within(conversation).findAllByRole('listitem');
    // Oldest first, so the reply is last.
    expect(mails).toHaveLength(3);
    expect(mails[2]?.getAttribute('data-direction')).toBe('in');
    expect(mails[2]?.textContent).toContain('Nadia Khan replied');
    expect(mails[2]?.textContent).toContain('Thanks, got it.');
    expect(mails[1]?.getAttribute('data-direction')).toBe('out');
    // The list marks a customer who had the last word.
    const list = screen.getByRole('list', { name: 'Conversations' });
    expect(within(list).getByLabelText('Replied')).toBeTruthy();
  });

  it('says so when nothing was sent, and when the role cannot read mail', async () => {
    mocks.listMailbox.mockResolvedValueOnce(page([]));
    const first = render(<Mailbox workspaceSlug="getcanadasim" />);
    expect(await screen.findByText('No emails have been sent to customers yet.')).toBeTruthy();
    first.unmount();

    mocks.listMailbox.mockRejectedValueOnce(new BackendError('permission_denied', 403, NOW));
    render(<Mailbox workspaceSlug="getcanadasim" />);
    expect((await screen.findByRole('alert')).textContent).toContain(
      "Your role doesn't show customer emails",
    );
  });

  it('filters loaded conversations by customer or subject as you type, with no new request', async () => {
    answer();
    render(<Mailbox workspaceSlug="getcanadasim" />);
    const list = await screen.findByRole('list', { name: 'Conversations' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
    const calls = mocks.listMailbox.mock.calls.length;

    const search = screen.getByRole('textbox', { name: 'Search conversations' });
    fireEvent.change(search, { target: { value: ' marc ' } });
    const narrowed = screen.getByRole('list', { name: 'Conversations' });
    expect(within(narrowed).getAllByRole('listitem')).toHaveLength(1);
    expect(narrowed.textContent).toContain('Marco Rossi');
    fireEvent.change(search, { target: { value: 'on its way' } });
    expect(within(narrowed).getAllByRole('listitem')).toHaveLength(1);
    expect(narrowed.textContent).toContain('Nadia Khan');
    expect(mocks.listMailbox.mock.calls.length).toBe(calls);

    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(search).toHaveProperty('value', '');
    expect(
      within(screen.getByRole('list', { name: 'Conversations' })).getAllByRole('listitem'),
    ).toHaveLength(2);
    expect(screen.queryByRole('button', { name: 'Clear search' })).toBeNull();
  });

  it('says no conversations match, and clears the search from there', async () => {
    answer();
    render(<Mailbox workspaceSlug="getcanadasim" />);
    await screen.findByRole('list', { name: 'Conversations' });
    fireEvent.change(screen.getByRole('textbox', { name: 'Search conversations' }), {
      target: { value: 'zzz' },
    });
    expect(screen.getByText('No conversations match')).toBeTruthy();
    expect(screen.queryByRole('list', { name: 'Conversations' })).toBeNull();
    // The input's own clear button and the empty state's.
    const clear = screen.getAllByRole('button', { name: 'Clear search' });
    expect(clear).toHaveLength(2);
    const emptyStateClear = clear[1];
    if (!emptyStateClear) throw new Error('expected the empty state button');
    fireEvent.click(emptyStateClear);
    expect(screen.getByRole('list', { name: 'Conversations' })).toBeTruthy();
  });

  it('offers no search while there is nothing to search', async () => {
    mocks.listMailbox.mockResolvedValueOnce(page([]));
    render(<Mailbox workspaceSlug="getcanadasim" />);
    await screen.findByText('No emails have been sent to customers yet.');
    expect(screen.queryByRole('textbox', { name: 'Search conversations' })).toBeNull();
    expect(screen.getByText('Press New email to write the first one.')).toBeTruthy();
  });

  it('groups sent mail and lets staff collapse or reopen the group', async () => {
    answer();
    render(<Mailbox workspaceSlug="getcanadasim" />);
    const group = await screen.findByRole('button', { name: /Sent mail/ });
    expect(group.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(group);
    expect(group.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('button', { name: /Nadia Khan/ })).toBeNull();
    fireEvent.click(group);
    expect(screen.getByRole('button', { name: /Nadia Khan/ })).toBeTruthy();
  });

  it('on a phone shows the list first, then the thread with a way back', async () => {
    answer();
    const first = render(<Mailbox workspaceSlug="getcanadasim" />);
    await screen.findByRole('list', { name: 'Conversations' });
    // No customer open: the list pane is not hidden, no thread.
    expect(screen.getByRole('complementary', { name: 'Customers' }).className).not.toContain(
      'hidden',
    );
    expect(screen.queryByRole('button', { name: 'Back to the list' })).toBeNull();
    first.unmount();

    mocks.lead.current = NADIA;
    render(<Mailbox workspaceSlug="getcanadasim" />);
    await screen.findByRole('region', { name: 'Emails to Nadia Khan' });
    // A customer open: the list pane steps aside below lg and the thread has a back button.
    expect(screen.getByRole('complementary', { name: 'Customers' }).className).toContain('hidden');
    fireEvent.click(screen.getByRole('button', { name: 'Back to the list' }));
    expect(mocks.replace).toHaveBeenCalledWith('/w/getcanadasim/mail', { scroll: false });
  });
});

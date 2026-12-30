import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mailboxResponseSchema } from '@gt-sales/contracts';

import { BackendError } from '../../lib/api';
import { clearKeptAnswers } from '../../lib/kept-answers';
import { Mailbox } from './mailbox';

const mocks = vi.hoisted(() => ({
  listLeadTags: vi.fn(),
  listMailbox: vi.fn(),
  searchMailbox: vi.fn(),
  assistAiMail: vi.fn(),
  toast: vi.fn(),
  push: vi.fn(),
  getStaffLeads: vi.fn(),
  emailLeadCustomer: vi.fn(),
  replace: vi.fn(),
  // An empty text stands for no `?lead=`.
  lead: { current: '' },
  ai: vi.fn<() => { reads: boolean } | undefined>(),
}));
vi.mock('../../lib/api', async (original) => ({
  ...(await original<typeof import('../../lib/api')>()),
  listLeadTags: mocks.listLeadTags,
  listMailbox: mocks.listMailbox,
  searchMailbox: mocks.searchMailbox,
  assistAiMail: mocks.assistAiMail,
  getStaffLeads: mocks.getStaffLeads,
  emailLeadCustomer: mocks.emailLeadCustomer,
}));
vi.mock('../../lib/toast', () => ({ toast: mocks.toast }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: mocks.replace, push: mocks.push }),
  usePathname: () => '/w/getcanadasim/mail',
  useSearchParams: () => ({
    get: (name: string) => (name === 'lead' && mocks.lead.current ? mocks.lead.current : null),
  }),
}));
vi.mock('../ai/assistant-provider', () => ({
  useOptionalAssistant: () => ({
    capabilities: { status: 'ready', data: { available: true, mail: mocks.ai() } },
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
  clearKeptAnswers();
  mocks.lead.current = '';
  mocks.ai.mockReset();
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
    // A step of its own, so the browser's Back returns to the list.
    expect(mocks.push).toHaveBeenCalledWith(`/w/getcanadasim/mail?lead=${NADIA}`, {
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
    // It answers the last mail, so only the message is left to write.
    expect(within(form).getByLabelText('Subject')).toHaveProperty(
      'value',
      'Re: Your SIM is on its way',
    );
    expect(within(form).getByLabelText('Message')).toBe(document.activeElement);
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
    // The box closes, says so, and both the conversation and the list are read again.
    await waitFor(() =>
      expect(within(conversation).queryByRole('form', { name: 'New email' })).toBeNull(),
    );
    expect(mocks.toast).toHaveBeenCalledWith('Email to Nadia Khan is on its way.');
    fireEvent.click(await within(conversation).findByRole('button', { name: 'Reply' }));
    expect(within(conversation).getByLabelText('Message')).toHaveProperty('value', '');
    await waitFor(() => expect(mocks.listMailbox.mock.calls.length).toBeGreaterThan(before + 1));
  });

  it('keeps an unsent draft when closing and reopening the composer', async () => {
    mocks.lead.current = NADIA;
    answer();
    render(<Mailbox workspaceSlug="getcanadasim" />);
    const conversation = within(
      await screen.findByRole('region', { name: 'Emails to Nadia Khan' }),
    );
    fireEvent.click(await conversation.findByRole('button', { name: 'Reply' }));
    fireEvent.change(conversation.getByLabelText('Message'), { target: { value: 'A draft' } });
    fireEvent.click(conversation.getByRole('button', { name: 'Close composer' }));
    expect(conversation.queryByRole('form', { name: 'New email' })).toBeNull();
    const reply = conversation.getByRole('button', { name: 'Continue draft' });
    expect(reply).toBe(document.activeElement);
    fireEvent.click(reply);
    expect(conversation.getByLabelText('Message')).toHaveProperty('value', 'A draft');
    expect(mocks.emailLeadCustomer).not.toHaveBeenCalled();
  });

  it('keeps a draft while another conversation is open, and marks it in the list', async () => {
    mocks.lead.current = NADIA;
    answer();
    const view = render(<Mailbox workspaceSlug="getcanadasim" />);
    const first = within(await screen.findByRole('region', { name: 'Emails to Nadia Khan' }));
    fireEvent.click(await first.findByRole('button', { name: 'Reply' }));
    fireEvent.change(first.getByLabelText('Message'), { target: { value: 'Half written' } });

    const list = screen.getByRole('list', { name: 'Conversations' });
    fireEvent.click(within(list).getByRole('button', { name: /Marco Rossi/ }));
    mocks.lead.current = MARCO;
    view.rerender(<Mailbox workspaceSlug="getcanadasim" />);
    expect(within(list).getByText('Draft')).toBeTruthy();

    fireEvent.click(within(list).getByRole('button', { name: /Nadia Khan/ }));
    mocks.lead.current = NADIA;
    view.rerender(<Mailbox workspaceSlug="getcanadasim" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Continue draft' }));
    expect(screen.getByLabelText('Message')).toHaveProperty('value', 'Half written');
  });

  /** Nadia's conversation with her question last. */
  const asked = () => {
    mocks.lead.current = NADIA;
    const question = {
      id: '92000000-0000-4000-8000-000000000009',
      createdAt: '2026-11-13T12:00:00.000Z',
      actorId: SELF,
      direction: 'in',
      subject: 'Re: Your SIM is on its way',
      text: 'When will it arrive?',
      lead: nadia,
    };
    mocks.listMailbox.mockImplementation(async (_token, _site, query: { leadId?: string }) =>
      query.leadId ? page([question, ...thread().items], 3, true) : page([question], 1, true),
    );
  };

  it('waits for the thread before opening a reply with its subject', async () => {
    mocks.lead.current = NADIA;
    let finish: () => void = () => undefined;
    const pending = new Promise<ReturnType<typeof thread>>((resolve) => {
      finish = () => resolve(thread());
    });
    mocks.listMailbox.mockImplementation(async (_token, _site, query: { leadId?: string }) =>
      query.leadId ? pending : people(),
    );
    render(<Mailbox workspaceSlug="getcanadasim" />);

    await screen.findByRole('region', { name: 'Emails to Nadia Khan' });
    expect(screen.queryByRole('button', { name: 'Reply' })).toBeNull();
    finish();
    fireEvent.click(await screen.findByRole('button', { name: 'Reply' }));
    expect(screen.getByLabelText('Subject')).toHaveProperty('value', 'Re: Your SIM is on its way');
  });

  it('writes from a few words into the box, and undoes it', async () => {
    mocks.lead.current = NADIA;
    mocks.ai.mockReturnValue({ reads: false });
    answer();
    mocks.assistAiMail.mockResolvedValue({
      draft: { subject: 'Shipping', body: 'It ships tomorrow.' },
    });
    render(<Mailbox workspaceSlug="getcanadasim" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Reply' }));
    // This site's AI may not read mail: nothing offers to.
    expect(screen.queryByRole('button', { name: 'Suggest a reply' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Summarize with AI' })).toBeNull();
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'mine' } });
    fireEvent.change(screen.getByLabelText('What should the email say?'), {
      target: { value: 'ships tomorrow' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Write' }));

    await waitFor(() =>
      expect(screen.getByLabelText('Message')).toHaveProperty('value', 'It ships tomorrow.'),
    );
    expect(mocks.assistAiMail.mock.calls[0]?.[2]).toEqual({
      task: 'write',
      leadId: NADIA,
      instruction: 'ships tomorrow',
    });
    // The subject being answered stays.
    expect(screen.getByLabelText('Subject')).toHaveProperty('value', 'Re: Your SIM is on its way');
    fireEvent.click(screen.getByRole('button', { name: 'Undo AI' }));
    expect(screen.getByLabelText('Message')).toHaveProperty('value', 'mine');
    expect(mocks.emailLeadCustomer).not.toHaveBeenCalled();
  });

  it('suggests a reply in one press, and holds Send until its gaps are filled', async () => {
    asked();
    mocks.ai.mockReturnValue({ reads: true });
    mocks.assistAiMail.mockResolvedValueOnce({ draft: { body: 'It arrives [delivery date].' } });
    render(<Mailbox workspaceSlug="getcanadasim" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Reply with AI' }));
    await waitFor(() =>
      expect(screen.getByLabelText('Message')).toHaveProperty(
        'value',
        'It arrives [delivery date].',
      ),
    );
    expect(mocks.assistAiMail.mock.calls[0]?.[2]).toEqual({ task: 'reply', leadId: NADIA });
    const send = screen.getByRole('button', { name: 'Send' });
    expect(send).toHaveProperty('disabled', true);
    expect(screen.getByText(/Fill in or remove \[delivery date\]/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'It arrives Friday.' } });
    expect(send).toHaveProperty('disabled', false);

    mocks.assistAiMail.mockResolvedValueOnce({ draft: { body: 'Friday.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Shorter' }));
    await waitFor(() =>
      expect(screen.getByLabelText('Message')).toHaveProperty('value', 'Friday.'),
    );
    expect(mocks.assistAiMail.mock.calls[1]?.[2]).toEqual({
      task: 'improve',
      leadId: NADIA,
      change: 'shorter',
      body: 'It arrives Friday.',
    });
  });

  it('keeps the text and says so when AI fails', async () => {
    asked();
    mocks.ai.mockReturnValue({ reads: true });
    mocks.assistAiMail.mockRejectedValue(new BackendError('ai_rate_limited', 429, NOW));
    render(<Mailbox workspaceSlug="getcanadasim" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Reply' }));
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'mine' } });
    fireEvent.click(screen.getByRole('button', { name: 'Fix grammar' }));
    expect((await screen.findByRole('alert')).textContent).toContain('too many requests');
    expect(screen.getByLabelText('Message')).toHaveProperty('value', 'mine');
  });

  it('summarizes the conversation above it', async () => {
    asked();
    mocks.ai.mockReturnValue({ reads: true });
    mocks.assistAiMail.mockResolvedValue({ summary: '- Wants a delivery date.' });
    render(<Mailbox workspaceSlug="getcanadasim" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Summarize with AI' }));
    const summary = screen.getByRole('region', { name: 'AI summary' });
    expect(await within(summary).findByText('- Wants a delivery date.')).toBeTruthy();
    fireEvent.click(within(summary).getByRole('button', { name: 'Close summary' }));
    expect(screen.queryByRole('region', { name: 'AI summary' })).toBeNull();
  });

  it('offers no AI where Ask AI is not available', async () => {
    asked();
    render(<Mailbox workspaceSlug="getcanadasim" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Reply' }));
    expect(screen.queryByRole('form', { name: 'Write with AI' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Reply with AI' })).toBeNull();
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
    expect(mocks.push).toHaveBeenCalledWith(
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

  it('searches every conversation on the server, and clears from the box', async () => {
    answer();
    const [, marco] = people().items;
    if (!marco) throw new Error('expected Marco');
    mocks.searchMailbox.mockResolvedValue(page([{ ...marco }]));
    render(<Mailbox workspaceSlug="getcanadasim" />);
    await screen.findByRole('list', { name: 'Conversations' });
    const search = screen.getByRole('textbox', { name: 'Search conversations' });
    fireEvent.change(search, { target: { value: ' marc ' } });
    await waitFor(() =>
      expect(mocks.searchMailbox).toHaveBeenCalledWith('staff-token', WORKSPACE, {
        page: 1,
        q: 'marc',
      }),
    );
    await waitFor(() => expect(screen.queryByRole('button', { name: /Nadia Khan/ })).toBeNull());
    expect(screen.getByRole('button', { name: /Marco Rossi/ })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(search).toHaveProperty('value', '');
    expect(await screen.findByRole('button', { name: /Nadia Khan/ })).toBeTruthy();
  });

  it('says no conversations match, and shows all from there', async () => {
    answer();
    mocks.searchMailbox.mockResolvedValue(page([]));
    render(<Mailbox workspaceSlug="getcanadasim" />);
    await screen.findByRole('list', { name: 'Conversations' });
    fireEvent.change(screen.getByRole('textbox', { name: 'Search conversations' }), {
      target: { value: 'zzz' },
    });
    expect(await screen.findByText('No conversations match')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Show all' }));
    expect(await screen.findByRole('list', { name: 'Conversations' })).toBeTruthy();
  });

  it('shows the site’s own counts and narrows to replies', async () => {
    mocks.listMailbox.mockImplementation(async (_token, _site, query: { box?: string }) => ({
      ...(query.box ? page([]) : people()),
      counts: { all: 120, replies: 7, problems: 3 },
    }));
    render(<Mailbox workspaceSlug="getcanadasim" />);
    const replies = await screen.findByRole('radio', { name: /Replies/ });
    expect(replies.textContent).toContain('7');
    // The group counts every page too, not the two rows here.
    expect(screen.getByRole('button', { name: /Sent mail/ }).textContent).toContain('113');
    fireEvent.click(replies);
    expect(await screen.findByText('No replies are waiting')).toBeTruthy();
    expect(mocks.listMailbox).toHaveBeenLastCalledWith('staff-token', WORKSPACE, {
      page: 1,
      box: 'replies',
    });
  });

  it('narrows to a tag, and says so when nobody with it has emails', async () => {
    mocks.listLeadTags.mockResolvedValue({
      tags: [{ tag: 'VIP', leads: 1, automations: [] }],
      requestId: 'req-1',
    });
    mocks.listMailbox.mockImplementation(async (_token, _site, query: { tag?: string }) =>
      query.tag ? page([]) : people(),
    );
    render(<Mailbox workspaceSlug="getcanadasim" />);
    fireEvent.change(await screen.findByRole('combobox', { name: 'Tag' }), {
      target: { value: 'VIP' },
    });
    expect(await screen.findByText('No customer tagged “VIP” has emails here.')).toBeTruthy();
    expect(mocks.listMailbox).toHaveBeenLastCalledWith('staff-token', WORKSPACE, {
      page: 1,
      tag: 'VIP',
    });
    fireEvent.click(screen.getByRole('button', { name: 'Show all' }));
    expect((await screen.findAllByText('Nadia Khan')).length).toBeGreaterThan(0);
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

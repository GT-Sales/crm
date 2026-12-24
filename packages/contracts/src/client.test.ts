import { describe, expect, it, vi } from 'vitest';

import {
  aiChatRequestSchema,
  BackendError,
  createBackendClient,
  type AiChatRequest,
  type AiStreamPart,
  type BackendClient,
} from './index';

const UUID = '00000000-0000-4000-8000-000000000001';

it('confirms AI actions with only the signed token and validates the receipt', async () => {
  const { client, calls } = harness(200, {
    status: 'saved',
    actionId: UUID,
    recordId: UUID,
    kind: 'note',
    requestId: UUID,
  });
  const result = await client.staff.confirmAiAction(UUID, { token: 'signed-token' });
  expect(result.actionId).toBe(UUID);
  expect(calls[0]?.url).toBe(
    `https://api.example.test/api/v1/staff/workspaces/${UUID}/ai/actions/confirm`,
  );
  expect(calls[0]?.method).toBe('POST');
  expect(JSON.parse(calls[0]?.body ?? '{}')).toEqual({ token: 'signed-token' });
});

interface Captured {
  url: string;
  method: string;
  headers: Headers;
  body: string | undefined;
}

/** Builds a client whose fetch records the request and returns a canned response. */
function harness(status: number, body: unknown) {
  const calls: Captured[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    calls.push({
      url: String(input),
      method: init?.method ?? 'GET',
      headers: new Headers(init?.headers),
      body: typeof init?.body === 'string' ? init.body : undefined,
    });
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  };
  const client = createBackendClient({
    baseUrl: 'https://api.example.test',
    credential: 'gtsk_test',
    fetch: fetchImpl,
  });
  return { client, calls };
}

it('requests central access without submitting a role or workspace', async () => {
  const session = { capabilities: { centralAccess: true }, requestId: UUID };
  const { client, calls } = harness(200, session);
  await expect(client.staff.centralSession()).resolves.toEqual(session);
  expect(calls[0]?.method).toBe('GET');
  expect(calls[0]?.url).toBe('https://api.example.test/api/v1/staff/central/session');
  expect(calls[0]?.headers.get('authorization')).toBe('Bearer gtsk_test');
  expect(calls[0]?.body).toBeUndefined();
});

it('rejects a success response without an affirmative central grant', async () => {
  const { client } = harness(200, { capabilities: { centralAccess: false }, requestId: UUID });
  await expect(client.staff.centralSession()).rejects.toThrow();
});

const leadCreateBody = {
  leadType: 'sim_order',
  contact: { email: 'a@b.co' },
  consentVersion: 'terms-2026-09',
};

describe('createBackendClient transport', () => {
  it('reads a personal draft using the grant header without a proof or body', async () => {
    const draft = {
      leadId: UUID,
      leadType: 'sim_order',
      contact: { fullName: 'Saved' },
      form: null,
    };
    const { client, calls } = harness(200, { draft, requestId: UUID });
    expect(await client.leads.read(UUID, { draftGrant: 'private-grant' })).toEqual({
      draft,
      requestId: UUID,
    });
    expect(calls[0]?.headers.get('x-draft-grant')).toBe('private-grant');
    expect(calls[0]?.headers.has('x-turnstile-token')).toBe(false);
    expect(calls[0]?.body).toBeUndefined();
    expect(calls[0]?.method).toBe('GET');
    expect(calls[0]?.url).toBe(`https://api.example.test/api/v1/website/leads/${UUID}`);
  });
  it('sends a bearer credential, JSON accept and a request id, and validates the response', async () => {
    const { client, calls } = harness(200, { ok: true, requestId: UUID });
    const result = await client.health();
    expect(result).toEqual({ ok: true, requestId: UUID });

    const call = calls[0];
    expect(call?.url).toBe('https://api.example.test/api/v1/health');
    expect(call?.headers.get('authorization')).toBe('Bearer gtsk_test');
    expect(call?.headers.get('accept')).toBe('application/json');
    expect(call?.headers.get('x-request-id')).toMatch(/^[0-9a-f-]{36}$/i);
  });

  it('serialises a JSON body with content-type on writes', async () => {
    const { client, calls } = harness(201, {
      lead: {
        id: UUID,
        workspaceId: UUID,
        status: 'incomplete',
        externalRef: null,
        updatedAt: '2026-09-14T00:00:00.000Z',
      },
      draftGrant: { token: 't', expiresAt: '2026-09-14T00:00:00.000Z' },
      requestId: UUID,
    });
    await client.leads.create(leadCreateBody);
    const call = calls[0];
    expect(call?.method).toBe('POST');
    expect(call?.headers.get('content-type')).toBe('application/json');
    expect(JSON.parse(call?.body ?? '{}')).toEqual(leadCreateBody);
  });

  it('attaches the draft grant as a header when resuming a draft', async () => {
    const { client, calls } = harness(200, {
      lead: {
        id: UUID,
        workspaceId: UUID,
        status: 'incomplete',
        externalRef: null,
        updatedAt: '2026-09-14T00:00:00.000Z',
      },
      orderLink: null,
      requestId: UUID,
    });
    await client.leads.update(
      UUID,
      { contact: { fullName: 'A B' } },
      { draftGrant: 'grant-token' },
    );
    const call = calls[0];
    expect(call?.method).toBe('PATCH');
    expect(call?.url).toBe(`https://api.example.test/api/v1/website/leads/${UUID}`);
    expect(call?.headers.get('x-draft-grant')).toBe('grant-token');
  });

  it('sends the Idempotency-Key header on create and update only when given', async () => {
    const summary = {
      id: UUID,
      workspaceId: UUID,
      status: 'submitted',
      externalRef: 'MS-153',
      updatedAt: '2026-09-14T00:00:00.000Z',
    };
    const created = harness(201, { lead: summary, draftGrant: null, requestId: UUID });
    await created.client.leads.create(leadCreateBody);
    await created.client.leads.create(leadCreateBody, {
      turnstileToken: 'proof',
      idempotencyKey: 'cp_9f2c:retry.1',
    });
    expect(created.calls[0]?.headers.has('idempotency-key')).toBe(false);
    expect(created.calls[1]?.headers.get('idempotency-key')).toBe('cp_9f2c:retry.1');
    expect(created.calls[1]?.headers.get('x-turnstile-token')).toBe('proof');

    const orderLink = { token: `gtol_${'A'.repeat(43)}`, expiresAt: '2026-10-14T00:00:00.000Z' };
    const updated = harness(200, { lead: summary, replayed: true, orderLink, requestId: UUID });
    await updated.client.leads.update(UUID, { submit: true }, { draftGrant: 'g' });
    const replay = await updated.client.leads.update(
      UUID,
      { submit: true, issueOrderLink: true },
      { draftGrant: 'g', idempotencyKey: 'cp_9f2c:retry.1' },
    );
    expect(updated.calls[0]?.headers.has('idempotency-key')).toBe(false);
    expect(updated.calls[1]?.headers.get('idempotency-key')).toBe('cp_9f2c:retry.1');
    expect(replay.replayed).toBe(true);
    expect(replay.orderLink).toEqual(orderLink);
  });

  it('refuses a malformed idempotency key before sending', async () => {
    const { client, calls } = harness(201, {});
    expect(() => client.leads.create(leadCreateBody, { idempotencyKey: 'short' })).toThrow();
    expect(calls).toHaveLength(0);
  });

  it('calls the email settings, template and automation endpoints', async () => {
    const settings = {
      fromName: 'Get Canada Sim',
      fromAddress: 'orders@example.com',
      replyTo: null,
      logoUrl: null,
      siteUrl: null,
    };
    const saved = await harness(200, {
      settings: {
        ...settings,
        brandColor: '#d72638',
        footerText: '',
        updatedAt: '2026-10-30T12:00:00.000Z',
        updatedBy: UUID,
      },
      requestId: UUID,
    });
    await saved.client.staff.getEmailSettings(UUID);
    await saved.client.staff.updateEmailSettings(UUID, settings);
    expect(saved.calls.map((call) => [call.method, call.url])).toEqual([
      ['GET', `https://api.example.test/api/v1/staff/workspaces/${UUID}/email/settings`],
      ['PUT', `https://api.example.test/api/v1/staff/workspaces/${UUID}/email/settings`],
    ]);
    expect(JSON.parse(saved.calls[1]?.body ?? '{}')).toEqual({
      ...settings,
      brandColor: '#d72638',
      footerText: '',
      style: 'classic',
      accentColor: null,
    });

    const template = {
      key: 'dispatched',
      subject: 'On its way',
      body: 'Hi {first name}',
      version: 1,
      updatedAt: '2026-10-30T12:00:00.000Z',
      updatedBy: UUID,
    };
    const templates = harness(200, {
      template: { ...template, name: 'Dispatched', archived: false, usedBy: [] },
      requestId: UUID,
    });
    await templates.client.staff.updateEmailTemplate(UUID, 'dispatched', {
      expectedVersion: 0,
      subject: 'On its way',
      body: 'Hi {first name}',
    });
    expect(templates.calls[0]?.method).toBe('PUT');
    expect(templates.calls[0]?.url).toBe(
      `https://api.example.test/api/v1/staff/workspaces/${UUID}/email/templates/dispatched`,
    );

    const flow = {
      key: 'order_received',
      origin: 'builtin',
      name: 'When an order is submitted on the website → send the Order received email',
      description: null,
      enabled: true,
      archived: false,
      trigger: { kind: 'lead_submitted', leadTypes: ['sim_order'], when: null },
      activeVersion: 1,
      hasDraft: false,
      lastRunAt: null,
      runCount: 0,
      needsAttention: null,
    };
    const automations = harness(200, { automation: flow, requestId: UUID });
    await automations.client.staff.updateAutomation(UUID, 'order_received', { enabled: true });
    expect(automations.calls[0]?.method).toBe('PUT');
    expect(automations.calls[0]?.url).toBe(
      `https://api.example.test/api/v1/staff/workspaces/${UUID}/automations/order_received`,
    );
    expect(JSON.parse(automations.calls[0]?.body ?? '{}')).toEqual({ enabled: true });

    const list = harness(200, {
      automations: [flow],
      nextBefore: null,
      warnings: [],
      canManage: true,
      hasSender: true,
      limit: 50,
      requestId: UUID,
    });
    await list.client.staff.listAutomations(UUID);
    await list.client.staff.listAutomations(UUID, {
      archived: '1',
      before: 'flow_abcdefghij012345',
    });
    expect(list.calls.map((call) => call.url)).toEqual([
      `https://api.example.test/api/v1/staff/workspaces/${UUID}/automations`,
      `https://api.example.test/api/v1/staff/workspaces/${UUID}/automations?archived=1&before=flow_abcdefghij012345`,
    ]);

    const runs = harness(200, { runs: [], nextBefore: null, requestId: UUID });
    await runs.client.staff.listAutomationRuns(UUID, 'order_received');
    await runs.client.staff.listAutomationRuns(UUID, 'order_received', { before: UUID });
    expect(runs.calls.map((call) => call.url)).toEqual([
      `https://api.example.test/api/v1/staff/workspaces/${UUID}/automations/order_received/runs`,
      `https://api.example.test/api/v1/staff/workspaces/${UUID}/automations/order_received/runs?before=${UUID}`,
    ]);

    const preview = harness(200, { subject: 'S', html: '<p>x</p>', text: 'x', requestId: UUID });
    await preview.client.staff.previewEmailTemplate(UUID, 'dispatched', {
      subject: 'S',
      body: 'B',
    });
    expect(preview.calls[0]?.method).toBe('POST');
    expect(preview.calls[0]?.url).toBe(
      `https://api.example.test/api/v1/staff/workspaces/${UUID}/email/templates/dispatched/preview`,
    );

    const test = harness(202, { queued: true, requestId: UUID });
    await test.client.staff.sendTestEmail(UUID, 'dispatched');
    expect(test.calls[0]?.method).toBe('POST');
    expect(test.calls[0]?.url).toBe(
      `https://api.example.test/api/v1/staff/workspaces/${UUID}/email/templates/dispatched/test`,
    );
    expect(test.calls[0]?.body).toBeUndefined();
  });

  it('throws a BackendError carrying the code and request id from the error envelope', async () => {
    const { client } = harness(409, {
      error: { code: 'draft_already_submitted', message: 'submitted', requestId: UUID },
    });
    await expect(
      client.leads.update(UUID, { contact: { fullName: 'A B' } }, { draftGrant: 'g' }),
    ).rejects.toMatchObject({
      name: 'BackendError',
      code: 'draft_already_submitted',
      status: 409,
      requestId: UUID,
    });
  });

  it('carries the error envelope details on the BackendError', async () => {
    const { client } = harness(409, {
      error: {
        code: 'property_in_use',
        message: 'in use',
        requestId: UUID,
        details: { leadCount: 3 },
      },
    });
    await expect(client.health()).rejects.toMatchObject({
      code: 'property_in_use',
      details: { leadCount: 3 },
    });
  });

  it('rejects a 200 response that does not match the contract', async () => {
    const { client } = harness(200, { ok: 'yes' });
    await expect(client.health()).rejects.toThrow();
  });

  it('falls back to internal_error when the error body is unparseable', async () => {
    const { client } = harness(500, { unexpected: true });
    await expect(client.health()).rejects.toBeInstanceOf(BackendError);
  });

  /** A client whose fetch answers with a raw (non-JSON) body. */
  function rawClient(response: () => Response) {
    return createBackendClient({
      baseUrl: 'https://api.example.test',
      credential: 'gtsk_test',
      fetch: async () => response(),
    });
  }

  it('turns an HTML 404 into a BackendError with the real status, not a SyntaxError', async () => {
    const client = rawClient(
      () =>
        new Response('<html>Cannot GET /api/v1/health</html>', {
          status: 404,
          headers: { 'content-type': 'text/html' },
        }),
    );
    const error: unknown = await client.health().catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(BackendError);
    expect(error).toMatchObject({ code: 'internal_error', status: 404 });
  });

  it('turns an empty edge 502 into a BackendError carrying the sent request id', async () => {
    const client = rawClient(() => new Response('', { status: 502 }));
    const error: unknown = await client.health().catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(BackendError);
    expect(error).toMatchObject({
      status: 502,
      requestId: expect.stringMatching(/^[0-9a-f-]{36}$/),
    });
  });

  it('keeps transport failures distinct from HTTP answers so callers can retry safely', async () => {
    const client = createBackendClient({
      baseUrl: 'https://api.example.test',
      credential: 'gtsk_test',
      fetch: async () => {
        throw new TypeError('fetch failed');
      },
    });
    const error: unknown = await client.health().catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(TypeError);
    expect(error).not.toBeInstanceOf(BackendError);
  });
});

/**
 * Compile-time proof that method types are derived from the schemas: a schema
 * change breaks these call sites at build time. Never executed; each call is a
 * single line so the `@ts-expect-error` covers the offending token.
 */
function _typeContracts(c: BackendClient): void {
  // @ts-expect-error leadType must be a string, not a number
  void c.leads.create({ leadType: 1, consentVersion: 'v1' });
  // @ts-expect-error `teleport` is not a review decision
  void c.staff.reviewFile('w', 'f', { decision: 'teleport' });
}

describe('website proof transport', () => {
  it('forwards a fresh proof per call in a fixed header, without putting it in the body', async () => {
    const { client, calls } = harness(201, {
      lead: {
        id: UUID,
        workspaceId: UUID,
        status: 'incomplete',
        externalRef: null,
        updatedAt: '2026-09-14T00:00:00.000Z',
      },
      draftGrant: { token: 't', expiresAt: '2026-09-14T00:00:00.000Z' },
      requestId: UUID,
    });
    for (const turnstileToken of ['proof-first', 'proof-second']) {
      await client.leads.create(leadCreateBody, { turnstileToken });
    }
    expect(calls.map((entry) => entry.headers.get('x-turnstile-token'))).toEqual([
      'proof-first',
      'proof-second',
    ]);
    expect(calls.every((entry) => !entry.body?.includes('proof-'))).toBe(true);
    expect(() =>
      client.leads.create(leadCreateBody, { turnstileToken: 'x'.repeat(2049) }),
    ).toThrow();
    expect(calls).toHaveLength(2);
  });
  it('adds only a validated server-owned visitor assertion', async () => {
    const requests: Headers[] = [];
    let assertion = 'a'.repeat(64);
    const client = createBackendClient({
      baseUrl: 'https://api.example.test',
      credential: 'synthetic',
      websiteVisitorId: async () => assertion,
      fetch: async (_url, options) => {
        requests.push(new Headers(options?.headers));
        return Response.json({ ok: true, requestId: UUID });
      },
    });
    await client.health();
    expect(requests[0]?.get('x-website-visitor-id')).toBe(assertion);
    assertion = 'untrusted-header';
    await expect(client.health()).rejects.toThrow('Invalid website visitor assertion');
    expect(requests).toHaveLength(1);
  });
});

describe('createBackendClient ID step', () => {
  // A made-up number that passes the Luhn check, never a real person's.
  const sin = {
    idType: 'sin',
    sin: '046454286',
    dateOfBirth: '1990-01-31',
    creditCheckConsent: true,
  } as const;

  it('sends a SIN to the lead it belongs to and never sends one that fails its check', async () => {
    const { client, calls } = harness(201, {
      identity: { id: UUID, idType: 'sin', createdAt: '2026-10-27T12:00:00.000Z' },
      requestId: UUID,
    });
    await client.leads.submitIdentity(UUID, sin);
    expect(calls[0]?.method).toBe('POST');
    expect(calls[0]?.url).toBe(`https://api.example.test/api/v1/website/leads/${UUID}/identity`);

    expect(() => client.leads.submitIdentity(UUID, { ...sin, sin: '046454287' })).toThrow();
    expect(calls).toHaveLength(1);
  });

  it('asks for a licence upload and reveals a SIN at their own paths', async () => {
    const upload = harness(201, {
      uploadId: UUID,
      url: 'https://storage.example.test/put',
      method: 'PUT',
      headers: { 'content-type': 'image/jpeg' },
      expiresAt: '2026-10-27T12:10:00.000Z',
      requestId: UUID,
    });
    await upload.client.leads.createIdentityUpload(UUID, {
      contentType: 'image/jpeg',
      sizeBytes: 10,
    });
    expect(upload.calls[0]?.url).toBe(
      `https://api.example.test/api/v1/website/leads/${UUID}/identity/uploads`,
    );

    const reveal = harness(200, { sin: '046454286', requestId: UUID });
    expect(await reveal.client.staff.revealLeadIdentity(UUID, UUID, UUID)).toEqual({
      sin: '046454286',
      requestId: UUID,
    });
    expect(reveal.calls[0]?.method).toBe('POST');
    expect(reveal.calls[0]?.url).toBe(
      `https://api.example.test/api/v1/staff/workspaces/${UUID}/leads/${UUID}/identities/${UUID}/reveal`,
    );
  });
});

describe('property client methods', () => {
  const layout = {
    object: 'plan',
    leadType: '',
    layout: { sections: [{ id: 'main', label: 'Main', keys: [] }] },
    version: 1,
    updatedAt: '2026-10-30T00:00:00.000Z',
  };

  it('sends object=plan when asked and nothing for leads', async () => {
    const model = {
      properties: [],
      layouts: {},
      capabilities: { canManage: true },
      requestId: UUID,
    };
    const plan = harness(200, model);
    await plan.client.staff.getPropertyModel(UUID, { object: 'plan' });
    expect(plan.calls[0]?.url).toBe(
      `https://api.example.test/api/v1/staff/workspaces/${UUID}/properties?object=plan`,
    );
    const lead = harness(200, model);
    await lead.client.staff.getPropertyModel(UUID);
    expect(lead.calls[0]?.url).toBe(
      `https://api.example.test/api/v1/staff/workspaces/${UUID}/properties`,
    );

    const removed = harness(200, { key: 'custom_network', requestId: UUID });
    await removed.client.staff.deleteProperty(UUID, 'custom_network', { object: 'plan' });
    expect(removed.calls[0]?.url).toBe(
      `https://api.example.test/api/v1/staff/workspaces/${UUID}/properties/custom_network?object=plan`,
    );
  });

  it('saves the plan layout under no lead type', async () => {
    const saved = harness(200, { layout, requestId: UUID });
    await saved.client.staff.savePropertyLayout(
      UUID,
      '',
      { layout: layout.layout },
      { object: 'plan' },
    );
    expect(saved.calls[0]?.method).toBe('PATCH');
    expect(saved.calls[0]?.url).toBe(
      `https://api.example.test/api/v1/staff/workspaces/${UUID}/properties/layouts/?object=plan`,
    );
  });
});

describe('tracking client methods', () => {
  const NOW = '2026-10-30T12:00:00.000Z';
  const pending = {
    requestNo: 3,
    fields: { phone: '+1 647 555 0123' },
    documents: [],
    createdAt: NOW,
    updatedAt: NOW,
  };

  it('asks for a code and verifies it with the website credential only', async () => {
    const code = harness(200, { status: 'code_sent', requestId: UUID });
    expect(await code.client.tracking.requestCode({ email: 'nadia@example.com' })).toEqual({
      status: 'code_sent',
      requestId: UUID,
    });
    expect(code.calls[0]?.method).toBe('POST');
    expect(code.calls[0]?.url).toBe('https://api.example.test/api/v1/website/tracking/code');
    expect(code.calls[0]?.headers.has('x-customer-grant')).toBe(false);
    expect(JSON.parse(code.calls[0]?.body ?? '{}')).toEqual({ email: 'nadia@example.com' });

    const grant = { token: 'v1.abc.def', expiresAt: NOW };
    const verify = harness(200, { grant, requestId: UUID });
    expect(
      (await verify.client.tracking.verify({ email: 'nadia@example.com', code: '012345' })).grant,
    ).toEqual(grant);
    expect(verify.calls[0]?.url).toBe('https://api.example.test/api/v1/website/tracking/verify');
  });

  it('sends the customer grant on every call after the code', async () => {
    const orders = harness(200, { orders: [], requestId: UUID });
    await orders.client.tracking.orders({ customerGrant: 'grant-1' });
    expect(orders.calls[0]?.method).toBe('GET');
    expect(orders.calls[0]?.url).toBe('https://api.example.test/api/v1/website/tracking/orders');
    expect(orders.calls[0]?.headers.get('x-customer-grant')).toBe('grant-1');

    const change = harness(201, { changeRequest: pending, requestId: UUID });
    expect(
      (
        await change.client.tracking.requestChange(
          'MS-153',
          { fields: { phone: '+1 647 555 0123' } },
          { customerGrant: 'grant-2' },
        )
      ).changeRequest,
    ).toEqual(pending);
    expect(change.calls[0]?.url).toBe(
      'https://api.example.test/api/v1/website/tracking/orders/MS-153/changes',
    );
    expect(change.calls[0]?.headers.get('x-customer-grant')).toBe('grant-2');

    const intent = harness(201, {
      uploadId: UUID,
      url: 'https://storage.example.test/put',
      method: 'PUT',
      headers: {},
      expiresAt: NOW,
      requestId: UUID,
    });
    await intent.client.tracking.createUpload(
      'MS-153',
      { documentType: 'passport', contentType: 'image/png', sizeBytes: 10 },
      { customerGrant: 'grant-3' },
    );
    expect(intent.calls[0]?.url).toBe(
      'https://api.example.test/api/v1/website/tracking/orders/MS-153/uploads/intents',
    );
    expect(intent.calls[0]?.headers.get('x-customer-grant')).toBe('grant-3');

    const finalize = harness(200, { changeRequest: pending, requestId: UUID });
    await finalize.client.tracking.finalizeUpload(
      'MS-153',
      UUID,
      { checksumSha256: 'a'.repeat(64) },
      { customerGrant: 'grant-4' },
    );
    expect(finalize.calls[0]?.url).toBe(
      `https://api.example.test/api/v1/website/tracking/orders/MS-153/uploads/${UUID}/finalize`,
    );
    expect(finalize.calls[0]?.headers.get('x-customer-grant')).toBe('grant-4');
  });

  it('refuses a tracked order that carries a payment status', async () => {
    const { client } = harness(200, {
      orders: [{ reference: 'MS-1', paymentStatus: 'paid' }],
      requestId: UUID,
    });
    await expect(client.tracking.orders({ customerGrant: 'grant' })).rejects.toThrow();
  });

  it('approves and rejects a change request with the version staff saw', async () => {
    const lead = {
      id: UUID,
      workspaceId: UUID,
      leadType: 'sim_order',
      status: 'submitted',
      stage: 'pending',
      contact: {},
      contactId: null,
      assignedActorId: null,
      externalRef: 'MS-153',
      source: 'direct',
      attribution: {},
      consentVersion: 'getcanadasim-order-2026-10',
      openTaskCount: 0,
      nextTaskDueAt: null,
      deletedAt: null,
      createdAt: NOW,
      updatedAt: NOW,
      form: null,
    };
    for (const decision of ['approve', 'reject'] as const) {
      const { client, calls } = harness(200, {
        lead,
        activities: [],
        allowedMoves: [],
        emailSkipped: { template: 'change_approved', reason: 'no_sender' },
        requestId: UUID,
      });
      const call =
        decision === 'approve'
          ? client.staff.approveChangeRequest(UUID, UUID, UUID, { expectedVersion: 2 })
          : client.staff.rejectChangeRequest(UUID, UUID, UUID, { expectedVersion: 2 });
      expect((await call).emailSkipped?.reason).toBe('no_sender');
      expect(calls[0]?.method).toBe('POST');
      expect(calls[0]?.url).toBe(
        `https://api.example.test/api/v1/staff/workspaces/${UUID}/leads/${UUID}/change-requests/${UUID}/${decision}`,
      );
      expect(JSON.parse(calls[0]?.body ?? '{}')).toEqual({ expectedVersion: 2 });
    }
  });
});

describe('source report client method', () => {
  const report = {
    leadType: 'internet',
    days: 30,
    totals: { received: 1, submitted: 1, madeIt: 0 },
    rows: [
      { source: 'direct', kind: 'direct', received: 1, submitted: 1, madeIt: 0, campaigns: [] },
    ],
    withSourceData: 0,
    requestId: UUID,
  };

  it('reads one type over a window, and all time without days', async () => {
    const windowed = harness(200, report);
    expect(
      await windowed.client.staff.sourceReport(UUID, { leadType: 'internet', days: 30 }),
    ).toEqual(report);
    expect(windowed.calls[0]?.method).toBe('GET');
    expect(windowed.calls[0]?.url).toBe(
      `https://api.example.test/api/v1/staff/workspaces/${UUID}/reports/sources?leadType=internet&days=30`,
    );

    const allTime = harness(200, { ...report, days: null });
    await allTime.client.staff.sourceReport(UUID, { leadType: 'internet' });
    expect(allTime.calls[0]?.url).toBe(
      `https://api.example.test/api/v1/staff/workspaces/${UUID}/reports/sources?leadType=internet`,
    );
  });
});

describe('createBackendClient leads summary', () => {
  // The client names each query parameter itself, so one it forgets is never sent.
  it('sends the day follow-ups are due by and asks for the properties in use', async () => {
    const response = {
      types: [{ leadType: 'internet', total: 2, followUpsDue: 1, usedProperties: ['city'] }],
      archived: 0,
      trash: 0,
      access: { contacts: true, manage: true },
      requestId: UUID,
    };
    const { client, calls } = harness(200, response);
    const summary = await client.staff.leadsSummary(UUID, {
      dueBy: '2026-12-23',
      usedProperties: '1',
    });
    expect(calls[0]?.url).toBe(
      `https://api.example.test/api/v1/staff/workspaces/${UUID}/leads/summary?dueBy=2026-12-23&usedProperties=1`,
    );
    expect(summary.types[0]?.usedProperties).toEqual(['city']);
  });
});

describe('createBackendClient automation flows and site-made templates', () => {
  const FLOW = 'flow_abcdefghij012345';
  const AT = '2026-10-31T12:00:00.000Z';
  const base = `https://api.example.test/api/v1/staff/workspaces/${UUID}`;
  const summary = {
    key: FLOW,
    origin: 'custom',
    name: 'My flow',
    description: null,
    enabled: false,
    archived: false,
    trigger: null,
    activeVersion: null,
    hasDraft: true,
    lastRunAt: null,
    runCount: 0,
    needsAttention: null,
  };
  const detail = {
    automation: summary,
    revision: 3,
    draft: { version: 1, definition: { schemaVersion: 1, trigger: null, steps: [] }, issues: [] },
    active: null,
    versions: [{ version: 1, status: 'draft', activatedAt: null, activatedBy: null }],
    canManage: true,
    requestId: UUID,
  };
  const template = {
    key: 'tpl_abcdefghij012345',
    name: 'My note',
    subject: 'S',
    body: 'B',
    version: 1,
    updatedAt: AT,
    updatedBy: UUID,
    archived: false,
    usedBy: [],
  };
  const run = {
    id: UUID,
    leadId: UUID,
    leadName: null,
    status: 'completed',
    reason: null,
    detail: null,
    triggerKind: 'stage_entered',
    version: 1,
    startedAt: AT,
    finishedAt: AT,
    resumeAt: null,
    legacy: false,
    steps: [],
  };
  const catalog = {
    leadTypes: [],
    templates: [],
    members: [],
    plans: [],
    properties: [],
    taskVariables: [],
    requestId: UUID,
  };

  const connectionBody = {
    name: 'Zapier',
    format: 'json',
    url: 'https://hooks.example.com/abc',
    auth: 'none',
    headerName: null,
  } as const;
  const connection = {
    ...connectionBody,
    id: UUID,
    hasSecret: false,
    lastSentAt: null,
    lastErrorCode: null,
    lastErrorAt: null,
  };

  it('issues each flow method on its path', async () => {
    const cases: [
      (client: BackendClient) => Promise<unknown>,
      number,
      unknown,
      string,
      string,
      unknown,
    ][] = [
      [
        (c) => c.staff.createAutomation(UUID, { name: 'My flow' }),
        201,
        detail,
        'POST',
        '/automations',
        { name: 'My flow' },
      ],
      [
        (c) => c.staff.getAutomationCatalog(UUID),
        200,
        catalog,
        'GET',
        '/automations/catalog',
        undefined,
      ],
      [
        (c) => c.staff.listAutomationConnections(UUID),
        200,
        { connections: [connection], requestId: UUID },
        'GET',
        '/automation-connections',
        undefined,
      ],
      [
        (c) => c.staff.createAutomationConnection(UUID, connectionBody),
        201,
        { connection, requestId: UUID },
        'POST',
        '/automation-connections',
        connectionBody,
      ],
      [
        (c) => c.staff.updateAutomationConnection(UUID, UUID, connectionBody),
        200,
        { connection, requestId: UUID },
        'PUT',
        `/automation-connections/${UUID}`,
        connectionBody,
      ],
      [
        (c) => c.staff.archiveAutomationConnection(UUID, UUID),
        200,
        { archived: true, requestId: UUID },
        'POST',
        `/automation-connections/${UUID}/archive`,
        undefined,
      ],
      [
        (c) => c.staff.testAutomationConnection(UUID, UUID),
        200,
        { delivered: false, errorCode: 'http_401', requestId: UUID },
        'POST',
        `/automation-connections/${UUID}/test`,
        undefined,
      ],
      [
        (c) => c.staff.getAutomation(UUID, FLOW),
        200,
        detail,
        'GET',
        `/automations/${FLOW}`,
        undefined,
      ],
      [
        (c) => c.staff.updateAutomationDetails(UUID, FLOW, { expectedRevision: 3, name: 'New' }),
        200,
        detail,
        'PATCH',
        `/automations/${FLOW}`,
        { expectedRevision: 3, name: 'New' },
      ],
      [
        (c) =>
          c.staff.saveAutomationDraft(UUID, FLOW, {
            expectedRevision: 3,
            definition: { schemaVersion: 1, trigger: null, steps: [] },
          }),
        200,
        detail,
        'PUT',
        `/automations/${FLOW}/draft`,
        { expectedRevision: 3, definition: { schemaVersion: 1, trigger: null, steps: [] } },
      ],
      [
        (c) => c.staff.discardAutomationDraft(UUID, FLOW),
        200,
        detail,
        'POST',
        `/automations/${FLOW}/draft/discard`,
        undefined,
      ],
      [
        (c) => c.staff.activateAutomation(UUID, FLOW, { expectedRevision: 3 }),
        200,
        detail,
        'POST',
        `/automations/${FLOW}/activate`,
        { expectedRevision: 3 },
      ],
      [
        (c) => c.staff.resetAutomation(UUID, 'order_received'),
        200,
        detail,
        'POST',
        '/automations/order_received/reset',
        undefined,
      ],
      [
        (c) => c.staff.archiveAutomation(UUID, FLOW),
        200,
        detail,
        'POST',
        `/automations/${FLOW}/archive`,
        undefined,
      ],
      [
        (c) => c.staff.restoreAutomation(UUID, FLOW),
        200,
        detail,
        'POST',
        `/automations/${FLOW}/restore`,
        undefined,
      ],
      [
        (c) => c.staff.getAutomationVersion(UUID, FLOW, 2),
        200,
        {
          version: {
            version: 2,
            status: 'active',
            activatedAt: AT,
            activatedBy: UUID,
            definition: {},
          },
          requestId: UUID,
        },
        'GET',
        `/automations/${FLOW}/versions/2`,
        undefined,
      ],
      [
        (c) => c.staff.getAutomationRun(UUID, FLOW, UUID),
        200,
        { run, requestId: UUID },
        'GET',
        `/automations/${FLOW}/runs/${UUID}`,
        undefined,
      ],
      [
        (c) => c.staff.createEmailTemplate(UUID, { name: 'My note', subject: 'S', body: 'B' }),
        201,
        { template, requestId: UUID },
        'POST',
        '/email/templates',
        { name: 'My note', subject: 'S', body: 'B' },
      ],
      [
        (c) => c.staff.archiveEmailTemplate(UUID, template.key),
        200,
        { template, requestId: UUID },
        'POST',
        `/email/templates/${template.key}/archive`,
        undefined,
      ],
      [
        (c) => c.staff.restoreEmailTemplate(UUID, template.key),
        200,
        { template, requestId: UUID },
        'POST',
        `/email/templates/${template.key}/restore`,
        undefined,
      ],
    ];
    for (const [invoke, status, response, method, path, body] of cases) {
      const { client, calls } = harness(status, response);
      await invoke(client);
      expect(calls[0]?.method, path).toBe(method);
      expect(calls[0]?.url).toBe(`${base}${path}`);
      expect(calls[0]?.body === undefined ? undefined : JSON.parse(calls[0].body)).toEqual(body);
    }
  });
});

describe('createBackendClient Ask AI stream', () => {
  const SSE_HEADERS = { 'content-type': 'text/event-stream' };
  const encoder = new TextEncoder();

  /** One SSE frame, exactly as the backend writes it. */
  function frame(part: unknown): string {
    return `event: part\ndata: ${JSON.stringify(part)}\n\n`;
  }

  /** A response body the client reads one transport chunk at a time. */
  function byteStream(parts: readonly string[]): ReadableStream<Uint8Array> {
    return new ReadableStream<Uint8Array>({
      start(controller) {
        for (const part of parts) controller.enqueue(encoder.encode(part));
        controller.close();
      },
    });
  }

  function sseStream(frames: readonly string[]): Response {
    return new Response(byteStream(frames), { headers: SSE_HEADERS });
  }

  interface StreamCall {
    url: string;
    method: string;
    headers: Headers;
    body: string | undefined;
    signal: AbortSignal | undefined;
  }

  /** A client whose fetch records the request and answers with a test response. */
  function streamClient(respond: (signal: AbortSignal | undefined) => Response): {
    client: BackendClient;
    calls: StreamCall[];
  } {
    const calls: StreamCall[] = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      calls.push({
        url: String(input),
        method: init?.method ?? 'GET',
        headers: new Headers(init?.headers),
        body: typeof init?.body === 'string' ? init.body : undefined,
        signal: init?.signal ?? undefined,
      });
      return respond(init?.signal ?? undefined);
    };
    const client = createBackendClient({
      baseUrl: 'https://api.example.test',
      credential: 'gtsk_test',
      fetch: fetchImpl,
    });
    return { client, calls };
  }

  async function collect(
    stream: AsyncGenerator<AiStreamPart, void, undefined>,
  ): Promise<AiStreamPart[]> {
    const parts: AiStreamPart[] = [];
    for await (const part of stream) parts.push(part);
    return parts;
  }

  /** Fails loudly if the client calls `response.json()` on a body it must read as text. */
  class StreamErrorResponse extends Response {
    override json(): Promise<unknown> {
      throw new Error('response.json() must not be called while reading a stream');
    }
  }

  const requestId = '00000000-0000-4000-8000-000000000002';
  const UUID_PATTERN = /^[0-9a-f-]{36}$/i;
  const chatUrl = `https://api.example.test/api/v1/staff/workspaces/${UUID}/ai/chat`;

  const progress: AiStreamPart = { type: 'progress', label: 'Reading leads' };
  const answer: AiStreamPart = { type: 'text', text: 'Two leads came in today.' };
  const sources: AiStreamPart = {
    type: 'sources',
    sources: [
      {
        id: 'lead-1',
        kind: 'lead',
        label: 'MS-153',
        href: `/w/get-canada-sim/leads/${UUID}`,
        asOf: '2026-11-01T12:00:00.000Z',
        scope: 'today',
      },
    ],
  };
  const errorPart: AiStreamPart = {
    type: 'error',
    code: 'rate_limited',
    message: 'Too many questions, try again shortly.',
  };
  const done: AiStreamPart = { type: 'done' };
  const request: AiChatRequest = {
    requestId,
    message: 'How many leads came in today?',
    history: [{ role: 'user', text: 'Hello' }],
  };

  it('yields each validated part in order and skips unknown or invalid frames', async () => {
    const { client } = streamClient(() =>
      sseStream([
        frame(progress),
        // Unknown part type: never rendered.
        frame({ type: 'tool_call', name: 'search_leads' }),
        // Not JSON at all.
        'event: part\ndata: {"type":"text"\n\n',
        frame(answer),
        // Known type, invalid payload (empty text).
        frame({ type: 'text', text: '' }),
        frame(sources),
        frame(errorPart),
        frame(done),
      ]),
    );

    const parts = await collect(client.staff.askAi(UUID, request));

    expect(parts).toEqual([progress, answer, sources, errorPart, done]);
    expect(parts.at(-1)).toEqual(done);
  });

  it('yields the saved chat parts, bare or in the UI-message wrapper, and posts the conversation id', async () => {
    const conversationId = '00000000-0000-4000-8000-0000000000c1';
    const conversationPart: AiStreamPart = {
      type: 'conversation',
      conversationId,
      userMessageId: '00000000-0000-4000-8000-0000000000c2',
      title: 'How many leads came in today',
      created: true,
    };
    const savedDone: AiStreamPart = {
      type: 'done',
      messageId: '00000000-0000-4000-8000-0000000000c3',
    };
    const { client, calls } = streamClient(() =>
      sseStream([
        frame({ type: 'data-assistant', data: conversationPart, transient: true }),
        frame(answer),
        // A part a later backend may add is skipped, never thrown.
        frame({ type: 'data-assistant', data: { type: 'thinking_time', ms: 5 }, transient: true }),
        frame(savedDone),
      ]),
    );
    const stored: AiChatRequest = {
      requestId,
      message: 'How many leads came in today?',
      history: [],
      conversationId,
      attachmentIds: ['00000000-0000-4000-8000-0000000000c4'],
    };

    expect(await collect(client.staff.askAi(UUID, stored))).toEqual([
      conversationPart,
      answer,
      savedDone,
    ]);
    expect(JSON.parse(calls[0]?.body ?? 'null')).toEqual(stored);
  });

  it('refuses a stored-conversation request that also sends history, before any request', async () => {
    const { client, calls } = streamClient(() => sseStream([frame(done)]));
    await expect(
      client.staff
        .askAi(UUID, { ...request, conversationId: '00000000-0000-4000-8000-0000000000c1' })
        .next(),
    ).rejects.toThrow();
    expect(calls).toHaveLength(0);
  });

  it('reassembles a split frame, accepts CRLF separators and ignores keep-alive comments', async () => {
    const { client } = streamClient(() =>
      sseStream([
        ': ping\n\n',
        'event: part\r\ndata: {"type":"pro',
        'gress","label":"Reading leads"}\r\n\r\n: ping\r\n\r\nevent: part\ndata: {"type":"do',
        'ne"}\n\n',
      ]),
    );

    expect(await collect(client.staff.askAi(UUID, request))).toEqual([progress, done]);
  });

  it('throws a pre-stream JSON error as BackendError and consumes the body as text', async () => {
    let answered: Response | undefined;
    const { client } = streamClient(() => {
      answered = new StreamErrorResponse(
        byteStream([
          JSON.stringify({
            error: {
              code: 'ai_rate_limited',
              message: 'Too many assistant requests.',
              requestId: UUID,
            },
          }),
        ]),
        { status: 429, headers: { 'content-type': 'application/json' } },
      );
      return answered;
    });

    const thrown: unknown = await client.staff
      .askAi(UUID, request)
      .next()
      .catch((cause: unknown) => cause);

    expect(thrown).toBeInstanceOf(BackendError);
    expect(thrown).toMatchObject({ code: 'ai_rate_limited', status: 429, requestId: UUID });
    expect(answered?.bodyUsed).toBe(true);
  });

  it('rejects a 200 response whose content type is not an event stream', async () => {
    const { client } = streamClient(
      () =>
        new Response(JSON.stringify({ parts: [] }), {
          headers: { 'content-type': 'application/json' },
        }),
    );

    const thrown: unknown = await client.staff
      .askAi(UUID, request)
      .next()
      .catch((cause: unknown) => cause);

    expect(thrown).toBeInstanceOf(BackendError);
    expect(thrown).toMatchObject({
      code: 'internal_error',
      status: 200,
      requestId: expect.stringMatching(UUID_PATTERN),
    });
  });

  it('posts the validated request with stream headers and forwards the caller signal', async () => {
    const abort = new AbortController();
    const { client, calls } = streamClient(() => sseStream([frame(done)]));

    expect(await collect(client.staff.askAi(UUID, request, { signal: abort.signal }))).toEqual([
      done,
    ]);

    expect(calls).toHaveLength(1);
    const call = calls[0];
    expect(call?.method).toBe('POST');
    expect(call?.url).toBe(chatUrl);
    expect(call?.headers.get('accept')).toBe('text/event-stream');
    expect(call?.headers.get('content-type')).toBe('application/json');
    expect(call?.headers.get('authorization')).toBe('Bearer gtsk_test');
    expect(call?.headers.get('x-request-id')).toMatch(UUID_PATTERN);
    expect(JSON.parse(call?.body ?? 'null')).toEqual(aiChatRequestSchema.parse(request));
    expect(call?.signal?.aborted).toBe(false);

    abort.abort();
    expect(call?.signal?.aborted).toBe(true);
  });

  it('hands on a refusal’s retry-after in seconds, and nothing without one', async () => {
    const refusal = (headers: Record<string, string>) =>
      streamClient(
        () =>
          new Response(
            JSON.stringify({
              error: { code: 'ai_rate_limited', message: 'Slow down.', requestId },
            }),
            { status: 429, headers: { 'content-type': 'application/json', ...headers } },
          ),
      ).client;
    const caught = async (headers: Record<string, string>) => {
      try {
        await collect(refusal(headers).staff.askAi(UUID, request));
      } catch (error) {
        return error;
      }
      throw new Error('expected a refusal');
    };
    expect(await caught({ 'retry-after': '30' })).toMatchObject({
      code: 'ai_rate_limited',
      status: 429,
      retryAfterSeconds: 30,
    });
    const unreadable: Record<string, string>[] = [
      {},
      { 'retry-after': 'soon' },
      { 'retry-after': '-5' },
    ];
    for (const headers of unreadable) {
      const error = await caught(headers);
      if (!(error instanceof BackendError)) throw new Error('expected a BackendError');
      expect(error.retryAfterSeconds, JSON.stringify(headers)).toBeUndefined();
    }
  });

  it('gives a High question the High whole-turn timeout and a Normal one the usual 90 s', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    try {
      const { client } = streamClient(() => sseStream([frame(done)]));
      await collect(client.staff.askAi(UUID, request));
      expect(timeout).toHaveBeenLastCalledWith(90_000);
      await collect(client.staff.askAi(UUID, { ...request, effort: 'normal' }));
      expect(timeout).toHaveBeenLastCalledWith(90_000);
      await collect(client.staff.askAi(UUID, { ...request, effort: 'high' }));
      // The backend's 180 s High turn plus the same 30 s of room for the transport.
      expect(timeout).toHaveBeenLastCalledWith(210_000);
    } finally {
      timeout.mockRestore();
    }
  });

  it('surfaces an aborted stream as a rejected iteration, never a clean done', async () => {
    const abort = new AbortController();
    const { client, calls } = streamClient((signal) => {
      if (!signal) throw new Error('the client must pass an abort signal to fetch');
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode(frame(answer)));
        },
        pull(controller) {
          // The caller's abort reaches the transport while the next read waits.
          abort.abort();
          controller.error(new DOMException('The operation was aborted.', 'AbortError'));
        },
      });
      return new Response(body, { headers: SSE_HEADERS });
    });

    const parts: AiStreamPart[] = [];
    let thrown: unknown;
    try {
      for await (const part of client.staff.askAi(UUID, request, { signal: abort.signal })) {
        parts.push(part);
      }
    } catch (cause: unknown) {
      thrown = cause;
    }

    expect(parts.some((part) => part.type === 'done')).toBe(false);
    expect(thrown).toBeInstanceOf(DOMException);
    expect(thrown).toMatchObject({ name: 'AbortError' });
    expect(calls[0]?.signal?.aborted).toBe(true);
  });
});

describe('Ask AI saved chat client methods', () => {
  const base = `https://api.example.test/api/v1/staff/workspaces/${UUID}/ai`;
  const OTHER = '00000000-0000-4000-8000-000000000003';
  const NOW = '2026-11-18T12:00:00.000Z';
  const CURSOR = `1794999600123456.${OTHER}`;
  const conversation = {
    id: OTHER,
    title: 'SIM orders this week',
    createdAt: NOW,
    updatedAt: NOW,
    lastMessageAt: NOW,
  };
  const attachment = {
    id: OTHER,
    kind: 'pdf',
    mediaType: 'application/pdf',
    fileName: 'letter.pdf',
    byteSize: 2048,
  };

  it('lists conversations with the cursor, limit and search in the query', async () => {
    const page = { conversations: [conversation], nextCursor: CURSOR, requestId: UUID };
    const { client, calls } = harness(200, page);
    expect(
      await client.staff.listAiConversations(UUID, { cursor: CURSOR, limit: 10, q: 'sim & co' }),
    ).toEqual(page);
    const url = new URL(calls[0]?.url ?? '');
    expect(`${url.origin}${url.pathname}`).toBe(`${base}/conversations`);
    expect(calls[0]?.method).toBe('GET');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      cursor: CURSOR,
      limit: '10',
      q: 'sim & co',
    });
    expect(calls[0]?.body).toBeUndefined();
  });

  it('lists the first page with no query at all, and refuses a bad cursor before sending', async () => {
    const { client, calls } = harness(200, { conversations: [], requestId: UUID });
    await client.staff.listAiConversations(UUID);
    expect(calls[0]?.url).toBe(`${base}/conversations`);
    await expect(client.staff.listAiConversations(UUID, { cursor: 'nope' })).rejects.toThrow();
    expect(calls).toHaveLength(1);
  });

  it('gets one conversation by its encoded id and validates the messages', async () => {
    const detail = {
      conversation,
      messages: [
        {
          id: OTHER,
          role: 'user',
          text: 'What does this letter ask for?',
          outcome: 'completed',
          sources: [],
          expiredDrafts: 0,
          createdAt: NOW,
          attachments: [attachment],
        },
      ],
      requestId: UUID,
    };
    const { client, calls } = harness(200, detail);
    expect(await client.staff.getAiConversation(UUID, OTHER)).toEqual(detail);
    expect(calls[0]?.url).toBe(`${base}/conversations/${OTHER}`);
    expect(calls[0]?.method).toBe('GET');

    const drifted = harness(200, { ...detail, messages: [{ ...detail.messages[0], role: 'x' }] });
    await expect(drifted.client.staff.getAiConversation(UUID, OTHER)).rejects.toThrow();
    const encoded = harness(200, detail);
    await encoded.client.staff.getAiConversation(UUID, '../x').catch(() => undefined);
    expect(encoded.calls[0]?.url).toBe(`${base}/conversations/..%2Fx`);
  });

  it('renames with a trimmed title and deletes, each answered with JSON', async () => {
    const renamed = harness(200, { conversation, requestId: UUID });
    await renamed.client.staff.renameAiConversation(UUID, OTHER, { title: '  New name ' });
    expect(renamed.calls[0]?.method).toBe('PATCH');
    expect(renamed.calls[0]?.url).toBe(`${base}/conversations/${OTHER}`);
    expect(JSON.parse(renamed.calls[0]?.body ?? '{}')).toEqual({ title: 'New name' });
    await expect(
      renamed.client.staff.renameAiConversation(UUID, OTHER, { title: 'two\nlines' }),
    ).rejects.toThrow();
    expect(renamed.calls).toHaveLength(1);

    const deleted = harness(200, { conversationId: OTHER, requestId: UUID });
    expect(await deleted.client.staff.deleteAiConversation(UUID, OTHER)).toEqual({
      conversationId: OTHER,
      requestId: UUID,
    });
    expect(deleted.calls[0]?.method).toBe('DELETE');
    expect(deleted.calls[0]?.url).toBe(`${base}/conversations/${OTHER}`);
    expect(deleted.calls[0]?.body).toBeUndefined();
  });

  it('throws conversation_not_found as a BackendError', async () => {
    const { client } = harness(404, {
      error: { code: 'conversation_not_found', message: 'Not found.', requestId: UUID },
    });
    const thrown: unknown = await client.staff
      .getAiConversation(UUID, OTHER)
      .catch((cause: unknown) => cause);
    expect(thrown).toBeInstanceOf(BackendError);
    expect(thrown).toMatchObject({ code: 'conversation_not_found', status: 404 });
  });

  it('asks for an upload target, finalizes with the checksum, links and deletes an attachment', async () => {
    const target = {
      uploadId: OTHER,
      url: 'https://storage.example.com/put?sig=1',
      method: 'PUT',
      headers: { 'content-type': 'application/pdf' },
      expiresAt: NOW,
      requestId: UUID,
    };
    const intent = harness(201, target);
    expect(
      await intent.client.staff.createAiAttachmentIntent(UUID, {
        fileName: 'letter.pdf',
        mediaType: 'application/pdf',
        byteSize: 2048,
      }),
    ).toEqual(target);
    expect(intent.calls[0]?.method).toBe('POST');
    expect(intent.calls[0]?.url).toBe(`${base}/attachments/intents`);
    expect(JSON.parse(intent.calls[0]?.body ?? '{}')).toEqual({
      fileName: 'letter.pdf',
      mediaType: 'application/pdf',
      byteSize: 2048,
    });
    await expect(
      intent.client.staff.createAiAttachmentIntent(UUID, {
        fileName: 'clip.gif',
        // @ts-expect-error a type the contract does not accept
        mediaType: 'image/gif',
        byteSize: 10,
      }),
    ).rejects.toThrow();

    const finalized = harness(200, { attachment, requestId: UUID });
    expect(
      await finalized.client.staff.finalizeAiAttachment(UUID, OTHER, {
        checksumSha256: 'c'.repeat(64),
      }),
    ).toEqual({ attachment, requestId: UUID });
    expect(finalized.calls[0]?.method).toBe('POST');
    expect(finalized.calls[0]?.url).toBe(`${base}/attachments/${OTHER}/finalize`);
    expect(JSON.parse(finalized.calls[0]?.body ?? '{}')).toEqual({
      checksumSha256: 'c'.repeat(64),
    });

    const link = { url: 'https://storage.example.com/get?sig=1', expiresAt: NOW, requestId: UUID };
    const linked = harness(200, link);
    expect(await linked.client.staff.getAiAttachmentLink(UUID, OTHER)).toEqual(link);
    expect(linked.calls[0]?.method).toBe('GET');
    expect(linked.calls[0]?.url).toBe(`${base}/attachments/${OTHER}/link`);

    const removed = harness(200, { attachmentId: OTHER, requestId: UUID });
    expect(await removed.client.staff.deleteAiAttachment(UUID, OTHER)).toEqual({
      attachmentId: OTHER,
      requestId: UUID,
    });
    expect(removed.calls[0]?.method).toBe('DELETE');
    expect(removed.calls[0]?.url).toBe(`${base}/attachments/${OTHER}`);
  });

  it('reads a refused file’s reason from the envelope details', async () => {
    const { client } = harness(400, {
      error: {
        code: 'attachment_rejected',
        message: 'Refused.',
        requestId: UUID,
        details: { reason: 'size' },
      },
    });
    const thrown: unknown = await client.staff
      .finalizeAiAttachment(UUID, OTHER, { checksumSha256: 'c'.repeat(64) })
      .catch((cause: unknown) => cause);
    expect(thrown).toMatchObject({
      code: 'attachment_rejected',
      status: 400,
      details: { reason: 'size' },
    });
  });

  it('reads usage for a period, with no query by default, and validates the counts', async () => {
    const usage = {
      period: 90,
      totals: { turns: 1, inputTokens: 10, outputTokens: 5 },
      members: [
        {
          actorId: OTHER,
          displayName: null,
          turns: 1,
          inputTokens: 10,
          outputTokens: 5,
          lastUsedAt: NOW,
        },
      ],
      requestId: UUID,
    };
    const { client, calls } = harness(200, usage);
    expect(await client.staff.getAiUsage(UUID, { period: 90 })).toEqual(usage);
    expect(calls[0]?.url).toBe(`${base}/usage?period=90`);
    expect(calls[0]?.method).toBe('GET');
    await client.staff.getAiUsage(UUID);
    expect(calls[1]?.url).toBe(`${base}/usage`);
    await expect(client.staff.getAiUsage(UUID, { period: 14 })).rejects.toThrow();
    const drifted = harness(200, { ...usage, totals: { ...usage.totals, turns: -1 } });
    await expect(drifted.client.staff.getAiUsage(UUID)).rejects.toThrow();
  });

  it('passes the monitoring fields through and refuses a drifted one', async () => {
    const usage = {
      period: 7,
      totals: {
        turns: 1,
        inputTokens: 10,
        outputTokens: 5,
        failedTurns: 1,
        averageDurationMs: null,
      },
      members: [],
      assistant: {
        enabled: false,
        configuredModel: null,
        providers: [],
        conversations: true,
        attachmentKinds: [],
      },
      models: [],
      daily: [{ day: '2026-11-18', turns: 1, failedTurns: 1, inputTokens: 10, outputTokens: 5 }],
      failures: [{ code: 'timeout', turns: 1 }],
      requestId: UUID,
    };
    expect(await harness(200, usage).client.staff.getAiUsage(UUID, { period: 7 })).toEqual(usage);
    const drifted = harness(200, { ...usage, failures: [{ code: 'Timeout!', turns: 1 }] });
    await expect(drifted.client.staff.getAiUsage(UUID)).rejects.toThrow();
  });
});

describe('lead search stays out of the request URL (#83)', () => {
  const list = {
    leads: [],
    page: { page: 1, pageSize: 50, total: 0 },
    access: { contacts: true, manage: true },
    requestId: UUID,
  };
  const board = {
    leadType: 'internet',
    columns: [],
    access: { contacts: true, manage: true },
    requestId: UUID,
  };
  const filter = { key: 'permitType', op: 'eq', value: 'student' } as const;

  it('posts a searched list to /leads/search with the text and the filters in the body', async () => {
    const { client, calls } = harness(200, list);
    await client.staff.listLeads(UUID, {
      q: 'Avery Example',
      type: 'sim_order',
      where: [filter],
      columns: ['permitType'],
      sort: 'createdAt:desc',
      page: 2,
    });
    expect(calls[0]?.method).toBe('POST');
    expect(calls[0]?.url).toBe(
      `https://api.example.test/api/v1/staff/workspaces/${UUID}/leads/search`,
    );
    expect(calls[0]?.url).not.toMatch(/avery/i);
    expect(JSON.parse(calls[0]?.body ?? '{}')).toEqual({
      q: 'Avery Example',
      type: 'sim_order',
      where: [filter],
      columns: ['permitType'],
      sort: 'createdAt:desc',
      page: 2,
    });
  });

  it('still reads an unsearched list with GET and its filters in the query', async () => {
    const { client, calls } = harness(200, list);
    await client.staff.listLeads(UUID, { type: 'sim_order', where: [filter], pageSize: 8 });
    expect(calls[0]?.method).toBe('GET');
    const url = new URL(calls[0]?.url ?? '');
    expect(url.pathname).toBe(`/api/v1/staff/workspaces/${UUID}/leads`);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      type: 'sim_order',
      where: JSON.stringify([filter]),
      pageSize: '8',
    });
    expect(calls[0]?.body).toBeUndefined();
  });

  it('posts a searched board to /leads/board/search', async () => {
    const { client, calls } = harness(200, board);
    await client.staff.leadBoard(UUID, { type: 'internet', q: 'avery@example.test', perStage: 20 });
    expect(calls[0]?.method).toBe('POST');
    expect(calls[0]?.url).toBe(
      `https://api.example.test/api/v1/staff/workspaces/${UUID}/leads/board/search`,
    );
    expect(JSON.parse(calls[0]?.body ?? '{}')).toEqual({
      q: 'avery@example.test',
      type: 'internet',
      perStage: 20,
    });

    await client.staff.leadBoard(UUID, { type: 'internet' });
    expect(calls[1]?.method).toBe('GET');
    expect(calls[1]?.url).toBe(
      `https://api.example.test/api/v1/staff/workspaces/${UUID}/leads/board?type=internet`,
    );
  });
});

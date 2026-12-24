import { describe, expect, it } from 'vitest';

import { isClaudeRoutineUrl, saveConnectionRequestSchema } from './automation-connections';
import {
  checkFlowAgainstSite,
  flowDefinitionSchema,
  flowDraftSchema,
  flowNeedsLeadManage,
  type FlowSite,
} from './automation-flows';
import { buildPropertyCatalog } from './properties';

const ROUTINE = 'https://api.anthropic.com/v1/claude_code/routines/trig_01ABC/fire';
const APP = '40000000-0000-4000-8000-000000000001';

const json = {
  name: 'Zapier',
  format: 'json',
  url: 'https://hooks.example.com/abc',
  auth: 'none',
  headerName: null,
};
const accepts = (input: unknown) => saveConnectionRequestSchema.safeParse(input).success;

describe('saveConnectionRequestSchema', () => {
  it('takes an https address, with or without a key', () => {
    expect(accepts(json)).toBe(true);
    expect(accepts({ ...json, auth: 'bearer', secret: ' abc 123 ' })).toBe(true);
    // No key: the server decides whether the stored one may stay.
    expect(accepts({ ...json, auth: 'bearer' })).toBe(true);
    expect(accepts({ ...json, auth: 'header', headerName: 'X-Api-Key', secret: 'k' })).toBe(true);
  });

  it.each([
    ['plain http', { url: 'http://hooks.example.com/abc' }],
    ['a password in the address', { url: 'https://me:pw@hooks.example.com/' }],
    ['no address', { url: 'hooks' }],
    ['a header without its name', { auth: 'header', secret: 'k' }],
    ['a name without a header', { headerName: 'X-Api-Key' }],
    ['a header the request sets itself', { auth: 'header', headerName: 'Host', secret: 'k' }],
    ['a key nobody asked for', { secret: 'k' }],
    ['a key with a line break', { auth: 'bearer', secret: 'a\nX-Other: b' }],
    ['no name', { name: '  ' }],
  ])('refuses %s', (_what, change) => {
    expect(accepts({ ...json, ...change })).toBe(false);
  });

  it('keeps a Claude token for a routine’s own address', () => {
    const claude = { ...json, format: 'claude_routine', url: ROUTINE, auth: 'bearer', secret: 't' };
    expect(accepts(claude)).toBe(true);
    expect(accepts({ ...claude, auth: 'none', secret: undefined })).toBe(false);
    expect(accepts({ ...claude, url: 'https://api.anthropic.com/v1/messages' })).toBe(false);
    expect(isClaudeRoutineUrl(ROUTINE.replace('anthropic.com', 'anthropic.com.evil.test'))).toBe(
      false,
    );
  });
});

describe('the send_data step', () => {
  const flow = (step: Record<string, unknown>) => ({
    schemaVersion: 1,
    trigger: { kind: 'lead_submitted', leadTypes: ['internet'], when: null },
    steps: [{ id: 's_send', kind: 'send_data', connectionId: APP, note: '', ...step }],
  });
  const site = (connectionIds?: ReadonlySet<string>): FlowSite => ({
    templates: new Map(),
    memberIds: new Set(),
    plans: new Map(),
    catalog: buildPropertyCatalog([]),
    ...(connectionIds ? { connectionIds } : {}),
  });

  it('may wait for its app only in a draft', () => {
    expect(flowDraftSchema.safeParse(flow({ connectionId: null })).success).toBe(true);
    expect(flowDefinitionSchema.safeParse(flow({ connectionId: null })).success).toBe(false);
    expect(flowDefinitionSchema.safeParse(flow({ fields: ['name', 'city'] })).success).toBe(true);
    expect(flowDefinitionSchema.safeParse(flow({ fields: ['name', 'name'] })).success).toBe(false);
    expect(flowDefinitionSchema.safeParse(flow({ fields: [] })).success).toBe(false);
  });

  it('needs an app the site still has, and someone who may work leads', () => {
    const definition = flowDefinitionSchema.parse(flow({}));
    expect(flowNeedsLeadManage(definition.steps)).toBe(true);
    expect(checkFlowAgainstSite(definition, site(new Set([APP])))).toEqual([]);
    expect(checkFlowAgainstSite(definition, site())).toEqual([
      { path: 'steps.0.connectionId', code: 'connection_unavailable', ref: APP },
    ]);
  });
});

import { describe, expect, it } from 'vitest';

import {
  createAppKeyRequestSchema,
  listAppLeadsQuerySchema,
  saveAppSubscriptionRequestSchema,
  sendAppEmailRequestSchema,
  updateAppLeadRequestSchema,
} from './connected-apps';

const ok = (schema: { safeParse(input: unknown): { success: boolean } }, input: unknown) =>
  schema.safeParse(input).success;

describe('connected apps', () => {
  it('takes a saved email or a written one, never both and never half of one', () => {
    expect(sendAppEmailRequestSchema.parse({ template: 'Router reminder' }).kind).toBe('follow_up');
    expect(ok(sendAppEmailRequestSchema, { subject: 'Hi', body: 'Hello' })).toBe(true);
    for (const input of [
      {},
      { subject: 'Hi' },
      { body: 'Hello' },
      { template: 'a', body: 'Hello' },
      { subject: 'Hi\nBcc: x@example.test', body: 'Hello' },
      { template: 'a', to: 'someone@example.test' },
      { template: 'a', startedAt: 'yesterday' },
    ]) {
      expect(ok(sendAppEmailRequestSchema, input)).toBe(false);
    }
  });

  it('needs something to change, a name and a permission', () => {
    expect(ok(updateAppLeadRequestSchema, { status: 'Won' })).toBe(true);
    expect(ok(updateAppLeadRequestSchema, { details: { custom_x: null } })).toBe(true);
    expect(ok(updateAppLeadRequestSchema, {})).toBe(false);
    expect(ok(updateAppLeadRequestSchema, { details: {} })).toBe(false);
    expect(ok(createAppKeyRequestSchema, { name: 'n8n', permissions: ['leads:read'] })).toBe(true);
    expect(ok(createAppKeyRequestSchema, { name: ' ', permissions: ['leads:read'] })).toBe(false);
    expect(ok(createAppKeyRequestSchema, { name: 'n8n', permissions: [] })).toBe(false);
  });

  it('takes each event once, and none to stop', () => {
    expect(ok(saveAppSubscriptionRequestSchema, { events: [] })).toBe(true);
    expect(ok(saveAppSubscriptionRequestSchema, { events: ['lead.created', 'lead.created'] })).toBe(
      false,
    );
    expect(ok(saveAppSubscriptionRequestSchema, { events: ['lead.deleted'] })).toBe(false);
  });

  it('reads a query as an app writes it', () => {
    expect(listAppLeadsQuerySchema.parse({ limit: '10' }).limit).toBe(10);
    expect(ok(listAppLeadsQuerySchema, { receivedSince: '2026-12-25T00:00:00-05:00' })).toBe(true);
    expect(ok(listAppLeadsQuerySchema, { limit: '101' })).toBe(false);
  });
});

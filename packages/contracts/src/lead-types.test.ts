import { describe, expect, it } from 'vitest';

import { internetLeadPayloadSchema, requiredDocumentsFor } from './lead-types';

describe('requiredDocumentsFor', () => {
  const required = ['visa', 'passport', 'photo', 'passport'];

  it('drops the visa for a tourist SIM order and preserves the remaining order', () => {
    expect(requiredDocumentsFor('sim_order', { permitType: 'tourist' }, required)).toEqual([
      'passport',
      'photo',
    ]);
  });

  it.each(['student', 'newcomer', 'worker', undefined, ['tourist'], null])(
    'keeps all unique requirements for a SIM order with permit type %j',
    (permitType) => {
      expect(requiredDocumentsFor('sim_order', { permitType }, required)).toEqual([
        'visa',
        'passport',
        'photo',
      ]);
    },
  );

  it('leaves the visa required for another lead type or a malformed form', () => {
    expect(requiredDocumentsFor('mobility', { permitType: 'tourist' }, required)).toEqual([
      'visa',
      'passport',
      'photo',
    ]);
    expect(requiredDocumentsFor('sim_order', null, required)).toEqual([
      'visa',
      'passport',
      'photo',
    ]);
  });
});

describe('internetLeadPayloadSchema addresses', () => {
  const base = {
    planId: 'fiber-1-gig',
    planLabel: 'Fiber 1 Gig',
    dateOfBirth: '1990-04-12',
    streetAddress: '123 Main St',
    city: 'Austin',
    consent: true,
    consentedAt: '2026-12-16T07:00:00.000Z',
  };

  it('accepts a Canadian postal code, a US state and ZIP, or neither', () => {
    expect(internetLeadPayloadSchema.safeParse({ ...base, postalCode: 'T2P 1J9' }).success).toBe(
      true,
    );
    expect(
      internetLeadPayloadSchema.safeParse({ ...base, state: 'TX', zipCode: '73301' }).success,
    ).toBe(true);
    expect(
      internetLeadPayloadSchema.safeParse({ ...base, state: 'TX', zipCode: '73301-1234' }).success,
    ).toBe(true);
    expect(internetLeadPayloadSchema.safeParse(base).success).toBe(true);
  });

  it('refuses a bad state or ZIP, and a Canadian and US address together', () => {
    expect(internetLeadPayloadSchema.safeParse({ ...base, state: 'tx' }).success).toBe(false);
    expect(internetLeadPayloadSchema.safeParse({ ...base, state: 'ON' }).success).toBe(false);
    expect(internetLeadPayloadSchema.safeParse({ ...base, zipCode: '7330' }).success).toBe(false);
    expect(internetLeadPayloadSchema.safeParse({ ...base, zipCode: 'T2P 1J9' }).success).toBe(
      false,
    );
    expect(
      internetLeadPayloadSchema.safeParse({ ...base, postalCode: 'T2P 1J9', zipCode: '73301' })
        .success,
    ).toBe(false);
  });
});

describe('internetLeadPayloadSchema rogersFidoCustomer', () => {
  const base = {
    planId: 'mb-2000',
    planLabel: '2Gbps Unlimited Data',
    dateOfBirth: '1990-04-12',
    streetAddress: '123 Main St',
    city: 'Winnipeg',
    consent: true,
    consentedAt: '2026-12-16T07:00:00.000Z',
  };

  it('keeps a yes or a no, and stays optional for sites that do not ask', () => {
    for (const rogersFidoCustomer of [true, false]) {
      expect(internetLeadPayloadSchema.parse({ ...base, rogersFidoCustomer })).toMatchObject({
        rogersFidoCustomer,
      });
    }
    expect(internetLeadPayloadSchema.parse(base)).not.toHaveProperty('rogersFidoCustomer');
  });

  it('refuses anything but a boolean', () => {
    expect(
      internetLeadPayloadSchema.safeParse({ ...base, rogersFidoCustomer: 'true' }).success,
    ).toBe(false);
  });
});

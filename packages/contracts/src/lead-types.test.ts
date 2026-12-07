import { describe, expect, it } from 'vitest';

import { requiredDocumentsFor } from './lead-types';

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

import { describe, expect, it } from 'vitest';

import { rangeLabel } from './filter-bar';

describe('rangeLabel', () => {
  it('leaves the years out inside the current year and shows them otherwise', () => {
    expect(rangeLabel('2026-11-25', '2026-12-24', '2026-12-24')).toBe('Nov 25 – Dec 24');
    expect(rangeLabel('2026-12-24', '2026-12-24', '2026-12-24')).toBe('Dec 24');
    expect(rangeLabel('2026-12-20', '2027-01-05', '2027-01-05')).toBe('Dec 20, 2026 – Jan 5, 2027');
  });
});

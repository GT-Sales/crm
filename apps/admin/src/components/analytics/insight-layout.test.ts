import { describe, expect, it } from 'vitest';

import { arrivalsOf, flowLayout, outcomesOf, treemap, winRatesOf } from './insight-layout';

describe('outcomesOf', () => {
  it('sorts stages into won, open and not sold, and leaves empty ones out', () => {
    const outcomes = outcomesOf([
      { leadType: 'internet', stage: 'old_due', total: 107 },
      { leadType: 'internet', stage: 'existing_shaw', total: 64 },
      { leadType: 'internet', stage: 'old_dealer', total: 12 },
      { leadType: 'internet', stage: 'qualified', total: 39 },
      { leadType: 'internet', stage: 'new', total: 114 },
      { leadType: 'internet', stage: 'lost', total: 0 },
      { leadType: 'internet', stage: 'won', total: 248 },
    ]);
    expect(outcomes.map((entry) => [entry.key, entry.total])).toEqual([
      ['won', 248],
      ['open', 153],
      ['notSold', 183],
    ]);
    expect(outcomes[1]?.stages.map((stage) => stage.stage)).toEqual(['new', 'qualified']);
    expect(outcomes[2]?.stages.map((stage) => stage.stage)).toEqual([
      'old_due',
      'existing_shaw',
      'old_dealer',
    ]);
  });
});

describe('flowLayout', () => {
  it('gives every stage room for its label and fills each bar with its ribbons', () => {
    const layout = flowLayout(
      outcomesOf([
        { leadType: 'internet', stage: 'won', total: 500 },
        { leadType: 'internet', stage: 'new', total: 1 },
        { leadType: 'internet', stage: 'contacted', total: 1 },
        { leadType: 'internet', stage: 'lost', total: 300 },
      ]),
    );
    // Won has one stage of the same name: it ends at the group.
    expect(layout.groups[0]?.leaves).toEqual([]);
    const leaves = layout.groups.flatMap((group) => group.leaves);
    for (let index = 1; index < leaves.length; index++) {
      const before = leaves[index - 1]?.slot;
      expect(leaves[index]?.slot.y).toBeGreaterThanOrEqual(
        (before?.y ?? 0) + (before?.height ?? 0),
      );
    }
    for (const { y, height } of leaves.map((leaf) => leaf.slot)) {
      expect(height).toBeGreaterThanOrEqual(30);
      expect(y + height).toBeLessThanOrEqual(layout.height + 0.001);
    }
    for (const group of layout.groups.filter((entry) => entry.leaves.length > 0)) {
      const sum = group.leaves.reduce((total, leaf) => total + leaf.from.height, 0);
      expect(sum).toBeCloseTo(group.bar.height);
    }
  });
});

describe('treemap', () => {
  it('covers the box exactly, each tile in proportion', () => {
    const tiles = treemap([{ total: 60 }, { total: 30 }, { total: 10 }, { total: 0 }], 2);
    expect(tiles).toHaveLength(3);
    const areas = tiles.map((tile) => (tile.width * tile.height) / 100);
    expect(areas[0]).toBeCloseTo(60);
    expect(areas[1]).toBeCloseTo(30);
    expect(areas[2]).toBeCloseTo(10);
    for (const tile of tiles) {
      expect(tile.x + tile.width).toBeLessThanOrEqual(100.001);
      expect(tile.y + tile.height).toBeLessThanOrEqual(100.001);
    }
    expect(treemap([], 2)).toEqual([]);
  });
});

describe('arrivalsOf', () => {
  it('folds hours into two-hour blocks and names the busiest', () => {
    const arrivals = arrivalsOf([
      { weekday: 7, hour: 22, total: 2 },
      { weekday: 7, hour: 23, total: 2 },
      { weekday: 1, hour: 0, total: 3 },
    ]);
    expect(arrivals.total).toBe(7);
    expect(arrivals.busiest).toEqual({ weekday: 'Sunday', from: '10 pm', to: '12 am', total: 4 });
    expect(arrivalsOf([]).busiest).toBeNull();
  });
});

describe('winRatesOf', () => {
  it('ranks by rate, drops tiny sources, and says nothing without a sale', () => {
    const rates = winRatesOf([
      { key: 'fb', total: 100, won: 20 },
      { key: 'ig', total: 10, won: 5 },
      { key: 'th', total: 1, won: 1 },
    ]);
    expect(rates?.rows.map((row) => row.key)).toEqual(['ig', 'fb']);
    expect(rates?.skipped).toBe(1);
    expect(rates?.average).toBeCloseTo(26 / 111);
    expect(rates?.max).toBe(0.6);
    expect(winRatesOf([{ key: 'fb', total: 100, won: 0 }])).toBeNull();
  });
});

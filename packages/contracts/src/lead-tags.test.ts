import { describe, expect, it } from 'vitest';

import { flowDefinitionSchemaFor } from './automation-flows';
import { editLeadTags, leadTagSchema } from './lead-tags';

describe('lead tags', () => {
  it('trims a tag to single spaces and refuses commas, control characters and long ones', () => {
    expect(leadTagSchema.parse('  Price   too high ')).toBe('Price too high');
    for (const wrong of ['', '   ', 'a,b', 'a\u0000b', 'x'.repeat(41)]) {
      expect(leadTagSchema.safeParse(wrong).success).toBe(false);
    }
  });

  it('keeps the first spelling, and says what really changed', () => {
    expect(editLeadTags(['VIP'], { add: ['vip', 'New'], remove: ['gone'] })).toEqual({
      tags: ['VIP', 'New'],
      added: ['New'],
      removed: [],
    });
    expect(editLeadTags(['VIP', 'Old'], { remove: ['OLD'] })).toEqual({
      tags: ['VIP'],
      added: [],
      removed: ['Old'],
    });
    // Added and removed at once: it stays.
    expect(editLeadTags(['VIP'], { add: ['VIP'], remove: ['VIP'] }).tags).toEqual(['VIP']);
  });

  it('is a start and a step of an automation', () => {
    const flow = (tag: unknown) =>
      flowDefinitionSchemaFor('custom').safeParse({
        schemaVersion: 1,
        trigger: { kind: 'tag_added', leadTypes: ['internet'], tag, when: null },
        steps: [{ id: 's_1', kind: 'update_lead', change: { kind: 'remove_tag', tag: 'VIP' } }],
      }).success;
    expect(flow('VIP')).toBe(true);
    expect(flow(null)).toBe(false);
  });
});

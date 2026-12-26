import { describe, expect, it } from 'vitest';
import type { FlowDraft, FlowDraftStep } from '@gt-sales/contracts';

import { NODE_WIDTH, layoutFlow, linePath, slotAfter } from './flow-layout';

const wait = (id: string): FlowDraftStep => ({ id, kind: 'wait', for: null });
const check = (id: string, yes: FlowDraftStep[], no: FlowDraftStep[]): FlowDraftStep => ({
  id,
  kind: 'if_else',
  condition: null,
  then: yes,
  else: no,
});
const flow = (...steps: FlowDraftStep[]): FlowDraft => ({ schemaVersion: 1, trigger: null, steps });

describe('layoutFlow', () => {
  it('stands the steps under the start, with one free end', () => {
    const layout = layoutFlow(flow(wait('s_a'), wait('s_b')));
    expect(layout.nodes.map((node) => node.id)).toEqual(['trigger', 's_a', 's_b']);
    expect(new Set(layout.nodes.map((node) => node.x)).size).toBe(1);
    expect(layout.ends.map((end) => [end.slot.path, end.slot.index])).toEqual([['steps', 2]]);
  });

  it('never lets two boxes overlap, however the checks nest', () => {
    const layout = layoutFlow(
      flow(
        wait('s_a'),
        check(
          's_c',
          [check('s_d', [wait('s_e')], [wait('s_f')])],
          [wait('s_g'), check('s_h', [], [wait('s_i')])],
        ),
      ),
    );
    for (const one of layout.nodes) {
      expect(one.x).toBeGreaterThanOrEqual(0);
      expect(one.x + NODE_WIDTH).toBeLessThanOrEqual(layout.width);
      for (const other of layout.nodes) {
        if (one === other || one.y !== other.y) continue;
        expect(Math.abs(one.x - other.x)).toBeGreaterThanOrEqual(NODE_WIDTH);
      }
    }
    // A check has no end of its own: its two sides do.
    expect(layout.ends.map((end) => end.slot.path)).toEqual([
      'steps.1.then.0.then',
      'steps.1.then.0.else',
      'steps.1.else.1.then',
      'steps.1.else.1.else',
    ]);
  });

  it('says which side of a check a line is', () => {
    const { lines } = layoutFlow(flow(check('s_c', [wait('s_a')], [])));
    expect(lines.filter((line) => line.answer).map((line) => [line.answer, line.id])).toEqual([
      ['Yes', 'steps.0.then.0'],
      ['No', 'steps.0.else.end'],
    ]);
  });
});

describe('slotAfter', () => {
  const layout = layoutFlow(flow(wait('s_a'), check('s_c', [wait('s_b')], [])));
  const at = (id?: string) => {
    const slot = slotAfter(layout, id);
    return slot && `${slot.path}@${slot.index}`;
  };

  it('puts a step after the chosen box, under Yes after a check', () => {
    expect(at('trigger')).toBe('steps@0');
    expect(at('s_a')).toBe('steps@1');
    expect(at('s_c')).toBe('steps.1.then@0');
    expect(at('s_b')).toBe('steps.1.then@1');
  });

  it('puts it at the end of the first path with nothing chosen', () => {
    expect(at()).toBe('steps.1.then@1');
    expect(slotAfter(layoutFlow(flow()), 'trigger')).toMatchObject({ path: 'steps', index: 0 });
  });
});

it('draws a straight line down, and a curve to the side', () => {
  expect(linePath({ from: { x: 5, y: 0 }, to: { x: 5, y: 40 } })).toBe('M 5 0 V 40');
  expect(linePath({ from: { x: 0, y: 0 }, to: { x: 100, y: 40 } })).toContain('C 0 20, 100 20');
});

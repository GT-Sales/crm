import type { FlowDefinition, FlowDraft, FlowDraftStep, FlowStep } from '@gt-sales/contracts';

/**
 * Where every box of an automation stands on the canvas: the start on top, the
 * steps below it, and the two sides of a check next to each other. Boxes have
 * one size, so the picture follows from the steps alone.
 */

type AnyStep = FlowStep | FlowDraftStep;

export const NODE_WIDTH = 272;
export const NODE_HEIGHT = 128;
const GAP_X = 40;
const GAP_Y = 64;
/** Room under a check for the words on its two lines. */
const SPLIT_GAP_Y = 88;
/** Where a path ends: the space its "+" takes. */
const END_HEIGHT = 32;
const MARGIN = 40;

/** A place a new step can go. */
export interface FlowSlot {
  readonly path: string;
  readonly index: number;
  readonly depth: number;
  readonly sequence: readonly AnyStep[];
}

export interface FlowNode {
  /** The step's id, or `trigger`. */
  readonly id: string;
  /** Null for the start. */
  readonly step: AnyStep | null;
  readonly path: string;
  readonly x: number;
  readonly y: number;
}

export interface FlowLine {
  readonly id: string;
  readonly from: { readonly x: number; readonly y: number };
  readonly to: { readonly x: number; readonly y: number };
  /** Which side of a check it is. */
  readonly answer?: 'Yes' | 'No';
  /** Where a step added on this line goes; the line's own end adds after it instead. */
  readonly slot?: FlowSlot;
}

export interface FlowEnd {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly slot: FlowSlot;
}

export interface FlowLayout {
  readonly width: number;
  readonly height: number;
  readonly nodes: readonly FlowNode[];
  readonly lines: readonly FlowLine[];
  /** The free ends, where the next step goes. */
  readonly ends: readonly FlowEnd[];
}

function widthOf(steps: readonly AnyStep[]): number {
  const last = steps.at(-1);
  if (last?.kind !== 'if_else') return NODE_WIDTH;
  return widthOf(last.then) + GAP_X + widthOf(last.else);
}

export function layoutFlow(flow: FlowDefinition | FlowDraft): FlowLayout {
  const nodes: FlowNode[] = [];
  const lines: FlowLine[] = [];
  const ends: FlowEnd[] = [];
  let bottom = 0;

  /** Lays `steps` under the point `from`, within a column centred on `center`. */
  function place(
    steps: readonly AnyStep[],
    path: string,
    depth: number,
    center: number,
    from: { x: number; y: number },
    answer?: 'Yes' | 'No',
  ) {
    let above = from;
    let gap = answer ? SPLIT_GAP_Y : GAP_Y;
    steps.forEach((step, index) => {
      const y = above.y + gap;
      const slot = { path, index, depth, sequence: steps };
      lines.push({
        id: `${path}.${index}`,
        from: above,
        to: { x: center, y },
        slot,
        ...(answer && index === 0 ? { answer } : {}),
      });
      nodes.push({ id: step.id, step, path: `${path}.${index}`, x: center - NODE_WIDTH / 2, y });
      above = { x: center, y: y + NODE_HEIGHT };
      gap = GAP_Y;
    });
    bottom = Math.max(bottom, above.y);
    const last = steps.at(-1);
    if (last?.kind === 'if_else') {
      const lastPath = `${path}.${steps.length - 1}`;
      const yes = widthOf(last.then);
      const no = widthOf(last.else);
      const left = center - (yes + GAP_X + no) / 2;
      place(last.then, `${lastPath}.then`, depth + 1, left + yes / 2, above, 'Yes');
      place(last.else, `${lastPath}.else`, depth + 1, left + yes + GAP_X + no / 2, above, 'No');
      return;
    }
    const y = above.y + (steps.length === 0 && answer ? SPLIT_GAP_Y : GAP_Y / 2);
    lines.push({
      id: `${path}.end`,
      from: above,
      to: { x: center, y },
      ...(answer && steps.length === 0 ? { answer } : {}),
    });
    ends.push({
      id: `${path}.end`,
      x: center,
      y,
      slot: { path, index: steps.length, depth, sequence: steps },
    });
    bottom = Math.max(bottom, y + END_HEIGHT);
  }

  const width = widthOf(flow.steps) + MARGIN * 2;
  const center = width / 2;
  nodes.push({ id: 'trigger', step: null, path: 'trigger', x: center - NODE_WIDTH / 2, y: MARGIN });
  place(flow.steps, 'steps', 0, center, { x: center, y: MARGIN + NODE_HEIGHT });
  return { width, height: bottom + MARGIN, nodes, lines, ends };
}

/** A line that leaves downwards and arrives from above. */
export function linePath({ from, to }: Pick<FlowLine, 'from' | 'to'>): string {
  if (from.x === to.x) return `M ${from.x} ${from.y} V ${to.y}`;
  const bend = (to.y - from.y) / 2;
  return `M ${from.x} ${from.y} C ${from.x} ${from.y + bend}, ${to.x} ${to.y - bend}, ${to.x} ${to.y}`;
}

/**
 * Where a step picked from the list goes: right after the chosen box, or, with
 * none chosen, at the end of the first path. After a check it goes under "Yes".
 */
export function slotAfter(
  layout: FlowLayout,
  selectedId: string | undefined,
): FlowSlot | undefined {
  if (selectedId === 'trigger') return layout.lines[0]?.slot ?? layout.ends[0]?.slot;
  const node = layout.nodes.find((entry) => entry.id === selectedId);
  if (!node?.step) return layout.ends[0]?.slot;
  if (node.step.kind === 'if_else') {
    const path = `${node.path}.then`;
    return slotsOf(layout).find((slot) => slot.path === path && slot.index === 0);
  }
  const cut = node.path.lastIndexOf('.');
  const path = node.path.slice(0, cut);
  const index = Number(node.path.slice(cut + 1)) + 1;
  return slotsOf(layout).find((slot) => slot.path === path && slot.index === index);
}

function slotsOf(layout: FlowLayout): FlowSlot[] {
  return [
    ...layout.lines.flatMap((line) => (line.slot ? [line.slot] : [])),
    ...layout.ends.map((end) => end.slot),
  ];
}

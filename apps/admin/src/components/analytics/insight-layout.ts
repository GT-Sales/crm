import {
  ANALYTICS_NOT_SOLD_STAGES,
  ANALYTICS_WON_STAGES,
  leadStageLabel,
  leadTypeEntry,
  type AnalyticsResponse,
} from '@gt-sales/contracts';

/**
 * The arithmetic behind the dashboard's lower charts, kept apart from their
 * drawings so it can be tested without a browser.
 */

export type OutcomeKey = 'won' | 'open' | 'notSold';

export interface OutcomeStage {
  key: string;
  leadType: string;
  stage: string;
  label: string;
  total: number;
}

export interface Outcome {
  key: OutcomeKey;
  total: number;
  /** The stages behind it with leads in them: open in the type's order, the rest largest first. */
  stages: OutcomeStage[];
}

/** Where the leads of the period stand now: won, still open, or ended without a sale. */
export function outcomesOf(stages: AnalyticsResponse['stages']): Outcome[] {
  const groups: Record<OutcomeKey, OutcomeStage[]> = { won: [], open: [], notSold: [] };
  for (const entry of stages) {
    if (entry.total === 0) continue;
    const key: OutcomeKey = (ANALYTICS_WON_STAGES[entry.leadType] ?? []).includes(entry.stage)
      ? 'won'
      : (ANALYTICS_NOT_SOLD_STAGES[entry.leadType] ?? []).includes(entry.stage)
        ? 'notSold'
        : 'open';
    groups[key].push({
      key: `${entry.leadType}:${entry.stage}`,
      leadType: entry.leadType,
      stage: entry.stage,
      label: leadStageLabel(entry.leadType, entry.stage),
      total: entry.total,
    });
  }
  const order = (entry: OutcomeStage) =>
    leadTypeEntry(entry.leadType)?.stages.findIndex((stage) => stage.key === entry.stage) ?? 0;
  groups.open.sort((a, b) => a.leadType.localeCompare(b.leadType) || order(a) - order(b));
  groups.won.sort((a, b) => b.total - a.total);
  groups.notSold.sort((a, b) => b.total - a.total);
  return (['won', 'open', 'notSold'] as const)
    .map((key) => ({
      key,
      stages: groups[key],
      total: groups[key].reduce((sum, entry) => sum + entry.total, 0),
    }))
    .filter((group) => group.total > 0);
}

export interface FlowBar {
  y: number;
  height: number;
}

export interface FlowLayout {
  height: number;
  source: FlowBar;
  groups: {
    outcome: Outcome;
    bar: FlowBar;
    /** Where its ribbon leaves the source bar. */
    from: FlowBar;
    /** Empty when the only stage says the same as the group (Won). */
    leaves: { stage: OutcomeStage; bar: FlowBar; slot: FlowBar; from: FlowBar }[];
  }[];
}

/** Height of the bars alone, before the gaps between them. */
const FLOW_BARS = 230;
/** The least room a stage takes, so its label never runs into the next one. */
const FLOW_SLOT = 30;
const FLOW_GAP = 4;
const FLOW_GROUP_GAP = 18;
const FLOW_MIN_BAR = 3;

/** Places the flow chart: all leads, then the outcomes, then the stages behind each. */
export function flowLayout(outcomes: readonly Outcome[]): FlowLayout {
  const all = outcomes.reduce((sum, outcome) => sum + outcome.total, 0);
  const scale = all === 0 ? 0 : FLOW_BARS / all;
  const bar = (total: number) => Math.max(FLOW_MIN_BAR, total * scale);
  let y = 0;
  const placed = outcomes.map((outcome) => {
    const single = outcome.stages.length === 1 && outcome.key === 'won';
    const start = y;
    const leaves = single
      ? []
      : outcome.stages.map((stage) => {
          const height = bar(stage.total);
          const slot = { y, height: Math.max(FLOW_SLOT, height) };
          y += slot.height + FLOW_GAP;
          return { stage, slot, bar: { y: slot.y + (slot.height - height) / 2, height } };
        });
    if (single) y += Math.max(FLOW_SLOT, bar(outcome.total)) + FLOW_GAP;
    const end = y - FLOW_GAP;
    y += FLOW_GROUP_GAP - FLOW_GAP;
    const height = bar(outcome.total);
    return { outcome, leaves, bar: { y: (start + end - height) / 2, height } };
  });
  const height = Math.max(0, y - FLOW_GROUP_GAP);
  const sourceHeight = placed.reduce((sum, group) => sum + group.bar.height, 0);
  const source = { y: (height - sourceHeight) / 2, height: sourceHeight };
  let leaving = source.y;
  return {
    height,
    source,
    groups: placed.map((group) => {
      const from = { y: leaving, height: group.bar.height };
      leaving += group.bar.height;
      // The stages' ribbons share the group's bar in proportion, so they always fill it exactly.
      const whole = group.leaves.reduce((sum, leaf) => sum + leaf.bar.height, 0);
      let at = group.bar.y;
      return {
        ...group,
        from,
        leaves: group.leaves.map((leaf) => {
          const height = (leaf.bar.height / whole) * group.bar.height;
          const leafFrom = { y: at, height };
          at += height;
          return { ...leaf, from: leafFrom };
        }),
      };
    }),
  };
}

export interface Tile<T> {
  item: T;
  /** All in percent of the box. */
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * A squarified treemap: each item's area is its share of the total, in tiles
 * as close to square as the order allows. `ratio` is the box's width over its
 * height. Items come largest first.
 */
export function treemap<T extends { total: number }>(
  items: readonly T[],
  ratio: number,
): Tile<T>[] {
  const rest = items.filter((item) => item.total > 0);
  const total = rest.reduce((sum, item) => sum + item.total, 0);
  if (total === 0) return [];
  const boxWidth = ratio;
  const area = (item: T) => (item.total / total) * boxWidth;
  const tiles: Tile<T>[] = [];
  let x = 0;
  let y = 0;
  let width = boxWidth;
  let height = 1;
  const worst = (row: readonly T[], side: number) => {
    const sum = row.reduce((acc, item) => acc + area(item), 0);
    const thick = sum / side;
    return Math.max(
      ...row.map((item) => {
        const long = area(item) / thick;
        return Math.max(long / thick, thick / long);
      }),
    );
  };
  while (rest.length > 0) {
    const side = Math.min(width, height);
    const row = rest.splice(0, 1);
    let next = rest[0];
    while (next && worst([...row, next], side) <= worst(row, side)) {
      row.push(next);
      rest.shift();
      next = rest[0];
    }
    const sum = row.reduce((acc, item) => acc + area(item), 0);
    const thick = sum / side;
    let along = 0;
    for (const item of row) {
      const long = area(item) / thick;
      const tile =
        width >= height
          ? { x, y: y + along, width: thick, height: long }
          : { x: x + along, y, width: long, height: thick };
      tiles.push({
        item,
        x: (tile.x / boxWidth) * 100,
        y: tile.y * 100,
        width: (tile.width / boxWidth) * 100,
        height: tile.height * 100,
      });
      along += long;
    }
    if (width >= height) {
      x += thick;
      width -= thick;
    } else {
      y += thick;
      height -= thick;
    }
  }
  return tiles;
}

export const WEEKDAYS = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
] as const;

/** Hours one cell of the arrivals chart covers. */
export const ARRIVAL_BLOCK_HOURS = 2;

/** "8 am", "12 pm": the start of an hour, `24` being midnight again. */
export function hourLabel(hour: number): string {
  const h = hour % 24;
  return `${h % 12 === 0 ? 12 : h % 12} ${h < 12 ? 'am' : 'pm'}`;
}

export interface Arrivals {
  /** Seven rows (Monday first) of twelve two-hour blocks. */
  rows: number[][];
  max: number;
  total: number;
  busiest: { weekday: string; from: string; to: string; total: number } | null;
}

export function arrivalsOf(entries: AnalyticsResponse['arrivals']): Arrivals {
  const rows = WEEKDAYS.map(() => Array.from({ length: 24 / ARRIVAL_BLOCK_HOURS }, () => 0));
  let total = 0;
  for (const entry of entries) {
    const row = rows[entry.weekday - 1];
    const block = Math.floor(entry.hour / ARRIVAL_BLOCK_HOURS);
    if (!row || row[block] === undefined) continue;
    row[block] += entry.total;
    total += entry.total;
  }
  const max = Math.max(0, ...rows.flat());
  const day = rows.findIndex((row) => row.includes(max));
  const block = rows[day]?.indexOf(max) ?? 0;
  return {
    rows,
    max,
    total,
    busiest:
      total === 0
        ? null
        : {
            weekday: WEEKDAYS[day] ?? '',
            from: hourLabel(block * ARRIVAL_BLOCK_HOURS),
            to: hourLabel((block + 1) * ARRIVAL_BLOCK_HOURS),
            total: max,
          },
  };
}

/** Short campaign tags the ad networks write, in words; the tag stays beside them. */
const SOURCE_NAMES: Readonly<Record<string, string>> = {
  fb: 'Facebook (fb)',
  facebook: 'Facebook',
  ig: 'Instagram (ig)',
  an: 'Audience Network (an)',
  wa: 'WhatsApp (wa)',
  th: 'Threads (th)',
  google: 'Google',
};

export function sourceLabel(key: string): string {
  return key === '(none)' ? 'No UTM source' : (SOURCE_NAMES[key] ?? key);
}

/** Below this many leads a win rate is luck, not a pattern. */
export const MIN_RATE_LEADS = 5;

export interface WinRates {
  average: number;
  /** The scale's end, a round 10 %. */
  max: number;
  rows: { key: string; label: string; total: number; won: number; rate: number }[];
  /** Sources left out for having fewer than `MIN_RATE_LEADS` leads. */
  skipped: number;
}

/** Each source's win rate, best first; null when there is no sale or no source to compare. */
export function winRatesOf(sources: AnalyticsResponse['sourceSales']): WinRates | null {
  const total = sources.reduce((sum, entry) => sum + entry.total, 0);
  const won = sources.reduce((sum, entry) => sum + entry.won, 0);
  const rows = sources
    .filter((entry) => entry.total >= MIN_RATE_LEADS)
    .map((entry) => ({ ...entry, label: sourceLabel(entry.key), rate: entry.won / entry.total }))
    .sort((a, b) => b.rate - a.rate || b.total - a.total);
  if (won === 0 || rows.length < 2) return null;
  const top = Math.max(won / total, ...rows.map((row) => row.rate));
  return {
    average: won / total,
    max: Math.min(1, (Math.floor(top * 10) + 1) / 10),
    rows,
    skipped: sources.length - rows.length,
  };
}

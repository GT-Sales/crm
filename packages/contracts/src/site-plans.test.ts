import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createSitePlanReader,
  dollars,
  parseSitePlans,
  sellable,
  WEBSITE_PLAN_FIELDS,
} from './site-plans';

const plan = (slug: string, priceMinor: number, properties = {}, leadType = 'internet') => ({
  id: slug,
  leadType,
  priceMinor,
  properties: { custom_website_slug: slug, ...properties },
});

describe('parseSitePlans', () => {
  it('reads price and texts, one list entry per line', () => {
    expect(
      parseSitePlans({
        plans: [
          plan('gold', 4000, {
            custom_website_headline: ' Gold ',
            custom_website_regular_price: 8000,
            custom_website_features: 'One\n\n Two \nOne',
            custom_website_highlighted: true,
          }),
        ],
      }),
    ).toEqual([
      {
        type: 'internet',
        slug: 'gold',
        price: 40,
        texts: {
          headline: 'Gold',
          name: undefined,
          summary: '',
          badge: undefined,
          highlighted: true,
          regularPrice: 80,
          priceNote: undefined,
          features: ['One', 'Two'],
          details: [],
          perks: [],
          smallPrint: undefined,
        },
      },
    ]);
  });

  it('never shows a regular price that is not higher than the price', () => {
    const [equal] = parseSitePlans({
      plans: [
        plan('a', 5000, { custom_website_headline: 'A', custom_website_regular_price: 5000 }),
      ],
    })!;
    expect(equal?.texts?.regularPrice).toBeUndefined();
  });

  it('leaves the price and texts to the website while the CRM has none', () => {
    expect(parseSitePlans({ plans: [plan('a', 0)] })).toEqual([
      { type: 'internet', slug: 'a', price: null, texts: null },
    ]);
  });

  it('keeps the first of two plans with one slug, and one per lead type', () => {
    const plans = parseSitePlans({
      plans: [plan('a', 100), plan('a', 200), plan('a', 300, {}, 'mobility')],
    });
    expect(plans?.map((entry) => entry.price)).toEqual([1, 3]);
  });

  it.each([
    ['not a list', { error: 'x' }],
    ['no plan with a slug', { plans: [{ leadType: 'internet', priceMinor: 1, properties: {} }] }],
    ['no plans from a site that is not set up', { plans: [], configured: false }],
    ['no plans from a CRM that does not say', { plans: [] }],
    ['an error that claims to be set up', { configured: true }],
    ['a broken price', { plans: [{ ...plan('a', 1), priceMinor: '1' }] }],
  ])('answers null for %s', (_name, body) => {
    expect(parseSitePlans(body)).toBeNull();
  });

  it('answers an empty list when staff switched every website plan off', () => {
    expect(parseSitePlans({ plans: [], configured: true })).toEqual([]);
    const other = { leadType: 'internet', priceMinor: 1, properties: {} };
    expect(parseSitePlans({ plans: [other], configured: true })).toEqual([]);
  });
});

it('sells the website plans the CRM has on, in its order', () => {
  const own = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  const live = parseSitePlans({ plans: [plan('c', 1), plan('new', 1), plan('a', 1)] })!;
  expect(sellable(own, live, (entry) => entry)).toEqual([{ id: 'c' }, { id: 'a' }]);
  expect([dollars(60), dollars(59.9)]).toEqual(['60', '59.90']);
});

describe('createSitePlanReader', () => {
  const answer = (status = 200) =>
    vi.fn(async () => new Response(JSON.stringify({ plans: [plan('a', 100)] }), { status }));
  const crm = () => ({ baseUrl: 'https://crm.example.test', siteKey: 'key' });

  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('asks once for a page, and again after a while', async () => {
    const fetchMock = answer();
    vi.stubGlobal('fetch', fetchMock);
    const reader = createSitePlanReader(crm);
    await reader.forPage();
    await reader.forPage();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(16_000);
    await reader.forPage();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenLastCalledWith(
      'https://crm.example.test/api/v1/website/plans',
      expect.objectContaining({ headers: { authorization: 'Bearer key' } }),
    );
  });

  it('fails a page while the CRM is down, but gives a form the last plans', async () => {
    vi.stubGlobal('fetch', answer());
    const reader = createSitePlanReader(crm);
    const plans = await reader.forForm();
    vi.advanceTimersByTime(16_000);
    vi.stubGlobal('fetch', answer(503));
    await expect(reader.forPage()).rejects.toThrow('503');
    await expect(reader.forForm()).resolves.toEqual(plans);
    await expect(createSitePlanReader(crm).forForm()).resolves.toBeNull();
  });

  it('shows no plans once the last one is off, and still none while the CRM is down', async () => {
    vi.stubGlobal('fetch', answer());
    const reader = createSitePlanReader(crm);
    await expect(reader.forPage()).resolves.toHaveLength(1);
    vi.advanceTimersByTime(16_000);
    const allOff = vi.fn(async () => Response.json({ plans: [], configured: true }));
    vi.stubGlobal('fetch', allOff);
    await expect(reader.forPage()).resolves.toEqual([]);
    await expect(reader.forForm()).resolves.toEqual([]);
    expect(allOff).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(16_000);
    vi.stubGlobal('fetch', answer(503));
    await expect(reader.forPage()).rejects.toThrow('503');
    await expect(reader.forForm()).resolves.toEqual([]);
  });

  it('builds without the CRM, and asks nothing without a site key', async () => {
    const fetchMock = answer(503);
    vi.stubGlobal('fetch', fetchMock);
    vi.stubEnv('NEXT_PHASE', 'phase-production-build');
    await expect(createSitePlanReader(crm).forPage()).resolves.toBeNull();
    fetchMock.mockClear();
    await expect(createSitePlanReader(() => null).forPage()).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

it('gives a new site exactly these fields', () => {
  const sql = readFileSync(
    new URL('../../db/sql/website-plan-fields.sql', import.meta.url),
    'utf8',
  );
  const rows = [...sql.matchAll(/\('(custom_\w+)', '([^']+)', '(\w+)', \d+\)/g)];
  expect(rows.map(([, key, label, kind]) => ({ key, label, kind }))).toEqual(
    WEBSITE_PLAN_FIELDS.map((field) => ({ ...field })),
  );
});

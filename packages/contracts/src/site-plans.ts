/**
 * How every GT Sales website reads its plans from the CRM. Version 2.
 *
 * The master copy is `packages/contracts/src/site-plans.ts` in the CRM
 * repository. Each website keeps an exact copy of this file, so it must not
 * import anything. Change the master first, then copy it to the websites. The
 * steps for connecting a website are in the CRM's `docs/RUNBOOKS/website-plans.md`.
 *
 * Staff edit plans in the CRM (Settings → Plans). A CRM plan is matched to a
 * website plan by its "Website slug", which holds the website's own plan id.
 * From the CRM come the price, whether the plan is sold, the order, and the
 * card's texts. The website keeps what the CRM has no field for (the page a plan
 * is on, its picture) and the texts shown until the CRM has a "Website headline".
 */

/** The plan fields every website uses: the CRM's key, the name staff see, its kind. */
export const WEBSITE_PLAN_FIELDS = [
  { key: 'custom_website_slug', label: 'Website slug', kind: 'text' },
  { key: 'custom_website_headline', label: 'Website headline', kind: 'text' },
  { key: 'custom_website_name', label: 'Website name', kind: 'text' },
  { key: 'custom_website_summary', label: 'Website summary', kind: 'text' },
  { key: 'custom_website_badge', label: 'Website badge', kind: 'text' },
  { key: 'custom_website_highlighted', label: 'Website highlighted', kind: 'yesNo' },
  { key: 'custom_website_regular_price', label: 'Website regular price', kind: 'money' },
  { key: 'custom_website_price_note', label: 'Website price note', kind: 'text' },
  { key: 'custom_website_features', label: 'Website features', kind: 'longText' },
  { key: 'custom_website_details', label: 'Website details', kind: 'longText' },
  { key: 'custom_website_perks', label: 'Website perks', kind: 'longText' },
  { key: 'custom_website_small_print', label: 'Website small print', kind: 'longText' },
] as const;

/** The card's texts, once staff manage them in the CRM. An empty one shows nothing. */
export interface SitePlanTexts {
  headline: string;
  name: string | undefined;
  summary: string;
  badge: string | undefined;
  highlighted: boolean;
  /** The struck-out price, in whole units; only when it is higher than the price. */
  regularPrice: number | undefined;
  priceNote: string | undefined;
  features: string[];
  details: string[];
  perks: string[];
  smallPrint: string | undefined;
}

export interface SitePlan {
  /** The CRM's lead type: `internet`, `mobility` or `sim_order`. */
  type: string;
  /** The website's plan id. */
  slug: string;
  /** In dollars; null when the CRM holds no price (0), so the website keeps its own. */
  price: number | null;
  /** Null until the plan has a "Website headline": the website keeps all its own texts. */
  texts: SitePlanTexts | null;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() ? value.trim() : undefined;

/** One entry per line, blank lines and repeats dropped (a line is its own React key). */
const lines = (value: unknown): string[] => [
  ...new Set(
    (text(value) ?? '')
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean),
  ),
];

function readTexts(properties: Record<string, unknown>, priceMinor: number): SitePlanTexts | null {
  const headline = text(properties.custom_website_headline);
  if (!headline) return null;
  const regular = properties.custom_website_regular_price;
  return {
    headline,
    name: text(properties.custom_website_name),
    summary: text(properties.custom_website_summary) ?? '',
    badge: text(properties.custom_website_badge),
    highlighted: properties.custom_website_highlighted === true,
    regularPrice:
      typeof regular === 'number' && priceMinor > 0 && regular > priceMinor
        ? regular / 100
        : undefined,
    priceNote: text(properties.custom_website_price_note),
    features: lines(properties.custom_website_features),
    details: lines(properties.custom_website_details),
    perks: lines(properties.custom_website_perks),
    smallPrint: text(properties.custom_website_small_print),
  };
}

/**
 * The plans in a `GET /api/v1/website/plans` answer, in the CRM's order.
 *
 * No plans can mean two things, and `configured` tells them apart. True: the
 * site's plans are set up and staff switched them all off, so the answer is an
 * empty list and the website sells none. Otherwise the slugs are not reaching
 * us, which must not read as "every plan is off": the answer is null, as it is
 * when this is not a plan list.
 */
export function parseSitePlans(body: unknown): SitePlan[] | null {
  if (!isRecord(body) || !Array.isArray(body.plans)) return null;
  const answered: unknown[] = body.plans;
  const plans: SitePlan[] = [];
  for (const raw of answered) {
    if (!isRecord(raw) || !isRecord(raw.properties)) return null;
    const { leadType, priceMinor, properties } = raw;
    if (typeof leadType !== 'string') return null;
    if (typeof priceMinor !== 'number' || !Number.isInteger(priceMinor) || priceMinor < 0) {
      return null;
    }
    const slug = text(properties.custom_website_slug);
    if (!slug || plans.some((plan) => plan.type === leadType && plan.slug === slug)) continue;
    plans.push({
      type: leadType,
      slug,
      price: priceMinor === 0 ? null : priceMinor / 100,
      texts: readTexts(properties, priceMinor),
    });
  }
  return plans.length > 0 || body.configured === true ? plans : null;
}

/**
 * The website's own plans that the CRM sells, in the CRM's order, each as
 * `apply` makes it. A CRM plan the website does not know is left out: a new
 * plan needs a place on a page first.
 */
export function sellable<P extends { id: string }>(
  own: readonly P[],
  live: readonly SitePlan[],
  apply: (plan: P, crm: SitePlan) => P,
): P[] {
  return live.flatMap((crm) => {
    const plan = own.find((entry) => entry.id === crm.slug);
    return plan ? [apply(plan, crm)] : [];
  });
}

/** An amount as prices are written on the websites: "60", or "59.99" with cents. */
export function dollars(amount: number): string {
  return Number.isInteger(amount) ? String(amount) : amount.toFixed(2);
}

/** How long one read serves this process; a page's metadata and body share it. */
const FRESH_MS = 15_000;
const PAGE_TIMEOUT_MS = 8_000;
/** A customer is waiting on the form: rather the last known plans than a slow answer. */
const FORM_TIMEOUT_MS = 2_500;

export interface SitePlanReader {
  /**
   * For a page. When the CRM cannot be read this throws, on purpose: Next then
   * keeps serving the page it built last, with the last known prices, and tries
   * again. Only a build has no earlier page: it answers null.
   */
  forPage(): Promise<SitePlan[] | null>;
  /** For a form or an order. Never throws: the last known plans, else null. */
  forForm(): Promise<SitePlan[] | null>;
}

/**
 * Reads the site's plans. Use it on the server only: `connection` returns the
 * CRM's address and the site key, or null while the site has none. A null answer
 * means "use the plans in the code". Plan pages refresh every 60 seconds, so a
 * change in the CRM shows within about two minutes.
 */
export function createSitePlanReader(
  connection: () => { baseUrl: string; siteKey: string } | null,
): SitePlanReader {
  let known: SitePlan[] | null = null;
  let readAt = 0;

  async function read(timeoutMs: number): Promise<SitePlan[] | null> {
    const crm = connection();
    if (!crm) return null;
    if (known && Date.now() - readAt < FRESH_MS) return known;
    const init: RequestInit & { next: { revalidate: number } } = {
      headers: { authorization: `Bearer ${crm.siteKey}` },
      signal: AbortSignal.timeout(timeoutMs),
      redirect: 'error',
      next: { revalidate: 60 },
    };
    const response = await fetch(`${crm.baseUrl}/api/v1/website/plans`, init);
    if (!response.ok) throw new Error(`CRM plans answered ${String(response.status)}`);
    const plans = parseSitePlans(await response.json());
    if (!plans) throw new Error('CRM plans answer had no website plans');
    known = plans;
    readAt = Date.now();
    return plans;
  }

  const report = (error: unknown) => {
    const reason = error instanceof Error ? error.message : 'error';
    console.error("[plans] could not read the CRM's plans:", reason);
  };

  return {
    async forPage() {
      try {
        return await read(PAGE_TIMEOUT_MS);
      } catch (error) {
        report(error);
        if (process.env.NEXT_PHASE !== 'phase-production-build') throw error;
        return null;
      }
    },
    async forForm() {
      try {
        return await read(FORM_TIMEOUT_MS);
      } catch (error) {
        report(error);
        return known;
      }
    },
  };
}

import { formatPropertyValue, type PropertyCatalog, type SiteProperty } from '@gt-sales/contracts';

/**
 * The form answers staff read on almost every lead, lifted out of the closed
 * "Request" dropdown: the plan, the date of birth and the address. They stay in Request
 * too, where the whole form reads as it was sent and where edits are made.
 * Only what the site's catalogue shows for the type: a property the site hid
 * is not brought back here, and its own label is used.
 */
export interface LeadEssentials {
  /** The plan as the form names it. */
  plan?: { label: string; value: string };
  dateOfBirth?: { label: string; value: string };
  /** Street on the first line, city and postal code on the second. */
  serviceAddress?: { lines: readonly string[] };
  /** Further single-line places: the landing city, a SIM order's addresses. */
  places: ReadonlyArray<{ key: string; label: string; value: string }>;
}

const PLACE_KEYS = ['landingCity', 'shippingAddress', 'canadaAddress'] as const;

export function leadEssentials(
  leadType: string,
  form: Readonly<Record<string, unknown>>,
  catalog: PropertyCatalog,
): LeadEssentials {
  const visible = new Map<string, SiteProperty>(
    catalog
      .forType(leadType)
      .filter((property) => property.storage === 'form')
      .map((property) => [property.key, property]),
  );
  const read = (key: string): { label: string; value: string } | undefined => {
    const property = visible.get(key);
    const stored = Object.hasOwn(form, key) ? form[key] : undefined;
    if (!property || typeof stored !== 'string') return undefined;
    const value = formatPropertyValue(property, stored).trim();
    return value === '' ? undefined : { label: property.label, value };
  };
  const join = (keys: readonly string[], separator: string) =>
    keys.flatMap((key) => read(key)?.value ?? []).join(separator);

  const lines = [
    join(['streetAddress', 'aptUnit'], ', '),
    [join(['city', 'state'], ', '), join(['postalCode', 'zipCode'], ' ')]
      .filter((part) => part !== '')
      .join(', '),
  ].filter((line) => line !== '');
  const dateOfBirth = read('dateOfBirth');
  const plan = read('planLabel');

  return {
    ...(plan ? { plan } : {}),
    ...(dateOfBirth ? { dateOfBirth } : {}),
    ...(lines.length > 0 ? { serviceAddress: { lines } } : {}),
    places: PLACE_KEYS.flatMap((key) => {
      const place = read(key);
      return place ? [{ key, ...place }] : [];
    }),
  };
}

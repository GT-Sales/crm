import {
  formatPropertyValue,
  leadTypeLabel,
  type PropertyCatalog,
  type SiteProperty,
} from '@gt-sales/contracts';

import { safeColor, textOn } from '../email/layout.js';

/**
 * The "notify staff" mail when its step includes the details: everything the
 * customer submitted, under the site's name and colour, with a button to the
 * lead. A coloured header leads with what staff need to call back (name, plan,
 * city, preferred installation and a Call button), then come Contact, Service
 * address and Plan details. A value the customer left empty has no
 * row. Pure; every value is escaped in the HTML.
 */

export interface LeadAlertLead {
  leadType: string;
  fullName: string | null;
  email: string | null;
  phone: string | null;
  form: Readonly<Record<string, unknown>>;
  customValues: Readonly<Record<string, unknown>>;
}

export interface LeadAlertSection {
  title: string;
  rows: { label: string; value: string }[];
}

const CONTACT_KEYS: ReadonlySet<string> = new Set([
  'firstName',
  'lastName',
  'dateOfBirth',
  'consent',
]);
const ADDRESS_KEYS: ReadonlySet<string> = new Set([
  'streetAddress',
  'aptUnit',
  'city',
  'state',
  'zipCode',
  'postalCode',
  'landingCity',
  'shippingAddress',
  'canadaAddress',
]);
/**
 * `landingCity` is the website page the lead came from. Most pages are a
 * province's; the rest (Saskatoon) are a city's and keep the property's label.
 */
const PROVINCES: ReadonlySet<string> = new Set([
  'alberta',
  'british-columbia',
  'manitoba',
  'new-brunswick',
  'newfoundland-and-labrador',
  'northwest-territories',
  'nova-scotia',
  'nunavut',
  'ontario',
  'prince-edward-island',
  'quebec',
  'saskatchewan',
  'yukon',
]);
/** Stamped by the website, not answered by the customer. */
const NOT_ANSWERS: ReadonlySet<string> = new Set(['consentedAt']);

const clean = (value: string | null | undefined): string =>
  (value ?? '').replace(/\s+/g, ' ').trim();

function shownValue(property: SiteProperty, lead: LeadAlertLead): string {
  const source = property.storage === 'custom' ? lead.customValues : lead.form;
  const key = property.storageKey ?? property.key;
  const raw: unknown = Object.hasOwn(source, key) ? source[key] : undefined;
  return clean(formatPropertyValue(property, raw));
}

/**
 * What the customer submitted, in the order the lead page lists it. The
 * date of birth is included: whoever may switch the step on sees it on the
 * lead page (`lead.manage`). A property the site hides or only staff fill in
 * is left out, and the plan's id where its name is shown.
 */
export function leadAlertSections(
  lead: LeadAlertLead,
  catalog: PropertyCatalog,
): LeadAlertSection[] {
  const contact: LeadAlertSection = {
    title: 'Contact',
    rows: [
      { label: 'Name', value: clean(lead.fullName) },
      { label: 'Email', value: clean(lead.email) },
      { label: 'Phone', value: clean(lead.phone) },
    ],
  };
  const address: LeadAlertSection = { title: 'Service address', rows: [] };
  const plan: LeadAlertSection = { title: 'Plan details', rows: [] };
  const properties = catalog.forType(lead.leadType);
  const planNamed = properties.some(
    (property) => property.key === 'planLabel' && shownValue(property, lead) !== '',
  );
  for (const property of properties) {
    if (property.storage === 'order' || property.hidden || property.staffOnly) continue;
    if (NOT_ANSWERS.has(property.key) || (property.key === 'planId' && planNamed)) continue;
    const section = CONTACT_KEYS.has(property.key)
      ? contact
      : ADDRESS_KEYS.has(property.key)
        ? address
        : plan;
    const value = shownValue(property, lead);
    const isProvince = property.key === 'landingCity' && PROVINCES.has(value.toLowerCase());
    section.rows.push({ label: isProvince ? 'Province' : property.label, value });
  }
  return [contact, address, plan]
    .map((section) => ({ ...section, rows: section.rows.filter((row) => row.value !== '') }))
    .filter((section) => section.rows.length > 0);
}

const escapeHtml = (text: string) =>
  text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

/** A label inside a sentence: `Internet` → `internet`, `SIM order` as it is. */
const inSentence = (label: string) =>
  /^[A-Z][a-z]/.test(label) ? label.charAt(0).toLowerCase() + label.slice(1) : label;

const FONT = 'Arial,sans-serif';

export function renderLeadAlert(input: {
  siteName: string;
  brandColor: string;
  lead: LeadAlertLead;
  catalog: PropertyCatalog;
  link: string;
  note: string;
}): { subject: string; text: string; html: string } {
  const { lead, link, note } = input;
  const siteName = clean(input.siteName);
  const name = clean(lead.fullName);
  const heading = `New ${inSentence(leadTypeLabel(lead.leadType))} lead`;
  const sections = leadAlertSections(lead, input.catalog);
  const brand = safeColor(input.brandColor);
  const onBrand = textOn(brand);

  // The header repeats a few answers, under the same visibility as their rows.
  const answer = (key: string): string => {
    const property = input.catalog.forType(lead.leadType).find((entry) => entry.key === key);
    if (!property || property.hidden || property.staffOnly) return '';
    return shownValue(property, lead);
  };
  const summary = [answer('planLabel'), answer('city')].filter(Boolean).join(' · ');
  const install = answer('preferredInstallationTime');
  const phone = clean(lead.phone);
  const dial = phone.replace(/(?!^\+)\D/g, '');

  const text = [
    `${siteName}: ${heading}`,
    ...(note ? [note] : []),
    ...sections.map((section) =>
      [section.title, ...section.rows.map((row) => `${row.label}: ${row.value}`)].join('\n'),
    ),
    `Open in the CRM: ${link}`,
  ].join('\n\n');

  const details = sections
    .map((section) => {
      const rows = section.rows
        .map(
          (row) =>
            `<tr><th scope="row" align="left" valign="top" style="width:38%;padding:10px 12px 10px 0;border-bottom:1px solid #e8edf3;font:600 13px/1.5 ${FONT};color:#475569">${escapeHtml(row.label)}</th><td valign="top" style="padding:10px 0;border-bottom:1px solid #e8edf3;font:14px/1.5 ${FONT};color:#16233b;overflow-wrap:anywhere;word-break:break-word">${escapeHtml(row.value)}</td></tr>`,
        )
        .join('');
      return `<h2 style="margin:25px 0 6px;color:#16233b;font:700 16px/1.4 ${FONT}">${escapeHtml(section.title)}</h2><table width="100%" cellspacing="0" cellpadding="0" border="0" style="border-collapse:collapse;width:100%;table-layout:fixed">${rows}</table>`;
    })
    .join('');
  const headerLine = (value: string, size: number, top: number) =>
    value
      ? `<p style="margin:${top}px 0 0;font:${size}px/1.5 ${FONT};color:${onBrand};overflow-wrap:anywhere">${escapeHtml(value)}</p>`
      : '';
  const call =
    dial.replace('+', '').length >= 7
      ? `<p style="margin:18px 0 0"><a href="tel:${dial}" style="display:inline-block;padding:12px 20px;background:${onBrand};border-radius:8px;font:700 15px/1.3 ${FONT};color:${brand};text-decoration:none">Call ${escapeHtml(phone)}</a></p>`
      : '';
  const header = `<p style="margin:0 0 10px;font:600 12px/1.4 ${FONT};letter-spacing:1px;text-transform:uppercase;color:${onBrand}">${escapeHtml(siteName)} &middot; ${escapeHtml(heading)}</p><h1 style="margin:0;font:700 26px/1.3 ${FONT};color:${onBrand};overflow-wrap:anywhere">${escapeHtml(name || heading)}</h1>${headerLine(summary, 15, 8)}${headerLine(install ? `Install: ${install}` : '', 14, 4)}${call}`;
  const html = `<div style="margin:0;padding:24px 10px;background:#f3f4f7"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;border-collapse:collapse"><tr><td align="center"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:600px;background:#ffffff;border:1px solid #e1e4ea;border-radius:14px;border-spacing:0"><tr><td align="left" bgcolor="${brand}" style="padding:26px 24px;background:${brand};border-radius:13px 13px 0 0">${header}</td></tr><tr><td align="left" style="padding:2px 24px 28px">${note ? `<p style="margin:22px 0 0;font:14px/1.5 ${FONT};color:#16233b">${escapeHtml(note)}</p>` : ''}${details}<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:26px 0 0"><tr><td bgcolor="${brand}" style="background:${brand};border-radius:8px"><a href="${escapeHtml(link)}" style="display:inline-block;padding:12px 20px;font:700 14px/1.3 ${FONT};color:${onBrand};text-decoration:none">Open in the CRM</a></td></tr></table></td></tr></table></td></tr></table></div>`;

  return {
    subject: [`New ${siteName} lead`, name.slice(0, 120)].filter(Boolean).join(' | '),
    text,
    html,
  };
}

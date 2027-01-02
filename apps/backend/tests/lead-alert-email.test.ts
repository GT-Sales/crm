import { codePropertyCatalog } from '@gt-sales/contracts';
import { describe, expect, it } from 'vitest';

import {
  leadAlertSections,
  renderLeadAlert,
  type LeadAlertLead,
} from '../src/automations/lead-alert-email.js';

/** Every field the USA Wide Internet order form sends (its `submitOrder`). */
const lead: LeadAlertLead = {
  leadType: 'internet',
  fullName: 'Jane Sample',
  email: 'jane@customer.example',
  phone: '+1 512 555 0100',
  form: {
    planId: 'fiber-1-gig',
    planLabel: 'Fiber 1 Gig',
    dateOfBirth: '1990-01-15',
    streetAddress: '123 Example St',
    aptUnit: 'Apt 4',
    city: 'Austin',
    state: 'TX',
    zipCode: '78701',
    currentProvider: 'Spectrum',
    preferredInstallationTime: 'Mon, Jan 4, 2027, 8 AM to 12 PM',
    consent: true,
    consentedAt: '2026-12-23T08:46:00.000Z',
  },
  customValues: {},
};

const render = (over: Partial<LeadAlertLead> = {}, note = '') =>
  renderLeadAlert({
    siteName: 'USA Wide Internet',
    brandColor: '#d8006c',
    lead: { ...lead, ...over },
    catalog: codePropertyCatalog,
    link: 'https://crm.example/w/t-mobile/leads/1',
    note,
  });

describe('the lead alert', () => {
  it('shows everything the customer submitted, in three sections', () => {
    expect(
      leadAlertSections(lead, codePropertyCatalog).map((section) => [
        section.title,
        section.rows.map((row) => [row.label, row.value]),
      ]),
    ).toEqual([
      [
        'Contact',
        [
          ['Name', 'Jane Sample'],
          ['Email', 'jane@customer.example'],
          ['Phone', '+1 512 555 0100'],
          ['Date of birth', 'Jan 15, 1990'],
          ['Contact consent', 'Yes'],
        ],
      ],
      [
        'Service address',
        [
          ['Street address', '123 Example St'],
          ['Apt / unit', 'Apt 4'],
          ['City', 'Austin'],
          ['State', 'TX'],
          ['ZIP code', '78701'],
        ],
      ],
      [
        'Plan details',
        [
          ['Plan', 'Fiber 1 Gig'],
          ['Current provider', 'Spectrum'],
          ['Preferred installation', 'Mon, Jan 4, 2027, 8 AM to 12 PM'],
        ],
      ],
    ]);
  });

  it('calls the landing page a province when it is one, and a city when it is not', () => {
    const address = (landingCity: string) =>
      leadAlertSections(
        { ...lead, form: { city: 'Edmonton', landingCity } },
        codePropertyCatalog,
      ).find((section) => section.title === 'Service address')?.rows;
    expect(address('alberta')).toEqual([
      { label: 'City', value: 'Edmonton' },
      { label: 'Province', value: 'alberta' },
    ]);
    expect(address('saskatoon')).toEqual([
      { label: 'City', value: 'Edmonton' },
      { label: 'City', value: 'saskatoon' },
    ]);
  });

  it('leaves out what the customer left empty, and falls back to the plan id', () => {
    const { text, html } = render({ phone: null, form: { planId: 'fiber-1-gig', aptUnit: ' ' } });
    expect(text).not.toContain('Phone');
    expect(text).not.toContain('Apt / unit');
    expect(text).not.toContain('Service address');
    expect(text).toContain('Plan id: fiber-1-gig');
    expect(html).not.toContain('Service address');
  });

  it('leads with the name, plan, city, installation time and a Call button', () => {
    const { html } = render();
    const header = html.slice(0, html.indexOf('>Contact</h2>'));
    expect(header).toContain('Jane Sample</h1>');
    expect(header).toContain('Fiber 1 Gig · Austin');
    expect(header).toContain('Install: Mon, Jan 4, 2027, 8 AM to 12 PM');
    expect(header).toContain('href="tel:+15125550100"');
    expect(header).toContain('Call +1 512 555 0100');
  });

  it('has no Call button without a number to dial', () => {
    expect(render({ phone: null }).html).not.toContain('href="tel:');
    expect(render({ phone: 'none' }).html).not.toContain('href="tel:');
  });

  it('carries the site, the name and the link, with every value escaped', () => {
    const { subject, text, html } = render(
      { fullName: 'Jane\n<b>Sample</b>', form: { city: '<img src=x>' } },
      'Call & confirm',
    );
    expect(subject).toBe('New USA Wide Internet lead | Jane <b>Sample</b>');
    expect(text).toContain('Open in the CRM: https://crm.example/w/t-mobile/leads/1');
    expect(html).toContain('New internet lead');
    expect(html).toContain('href="https://crm.example/w/t-mobile/leads/1"');
    expect(html).toContain('#d8006c');
    expect(html).toContain('Jane &lt;b&gt;Sample&lt;/b&gt;');
    expect(html).toContain('&lt;img src=x&gt;');
    expect(html).toContain('Call &amp; confirm');
    expect(html).not.toContain('<img');
  });
});

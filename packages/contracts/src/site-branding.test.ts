import { describe, expect, it } from 'vitest';

import { createBackendClient } from './client';
import { domainErrorCodeSchema } from './common';
import { endpoints } from './endpoints';
import {
  DEFAULT_SITE_ACCENT,
  SITE_BRAND_PRESETS,
  SITE_LOGO_MAX_CHARS,
  siteBrandingSchema,
  updateSiteBrandingRequestSchema,
} from './site-branding';
import { staffWorkspaceSchema } from './staff-auth';

const PNG = 'data:image/png;base64,iVBORw0KGgo=';
const SITE = '00000000-0000-4000-8000-000000000002';

describe('site branding', () => {
  it('lower-cases a hex accent and refuses anything else', () => {
    expect(siteBrandingSchema.parse({ accentColor: '#AA11cc', logo: null }).accentColor).toBe(
      '#aa11cc',
    );
    for (const accentColor of ['red', '#abc', '#12345g', 'rgb(0,0,0)'])
      expect(siteBrandingSchema.safeParse({ accentColor, logo: null }).success, accentColor).toBe(
        false,
      );
  });

  it('takes a small png, jpeg or webp data URL as the logo and nothing else', () => {
    for (const type of ['png', 'jpeg', 'webp'])
      expect(
        siteBrandingSchema.safeParse({
          accentColor: null,
          logo: `data:image/${type};base64,iVBORw0KGgo=`,
        }).success,
      ).toBe(true);
    const refused = [
      'data:image/svg+xml;base64,PHN2Zz4=',
      'https://example.com/logo.png',
      'data:image/png;base64,not base64!',
      `data:image/png;base64,${'A'.repeat(SITE_LOGO_MAX_CHARS)}`,
    ];
    for (const logo of refused)
      expect(siteBrandingSchema.safeParse({ accentColor: null, logo }).success, logo).toBe(false);
  });

  it('names the eight presets and the default blue', () => {
    expect(DEFAULT_SITE_ACCENT).toBe('#2563eb');
    expect(SITE_BRAND_PRESETS.map((preset) => preset.color)).toEqual([
      '#2563eb',
      '#4f46e5',
      '#7c3aed',
      '#0f766e',
      '#059669',
      '#d97706',
      '#e11d48',
      '#d72638',
    ]);
  });

  it('reads a workspace listed by an older backend as unbranded', () => {
    const workspace = staffWorkspaceSchema.parse({
      id: SITE,
      slug: 'getcanadasim',
      name: 'Get Canada Sim',
      membershipId: SITE,
      roles: ['owner'],
    });
    expect(workspace.branding ?? null).toBeNull();
  });

  it('is saved with PUT …/branding and can answer branding_not_ready', async () => {
    const endpoint = endpoints.find((entry) => entry.operationId === 'updateSiteBranding');
    expect(endpoint).toMatchObject({
      method: 'PUT',
      path: '/api/v1/staff/workspaces/{workspaceId}/branding',
    });
    expect(domainErrorCodeSchema.safeParse('branding_not_ready').success).toBe(true);
    expect(updateSiteBrandingRequestSchema.parse({ accentColor: null, logo: PNG }).logo).toBe(PNG);

    const calls: { url: string; init: RequestInit | undefined }[] = [];
    const client = createBackendClient({
      baseUrl: 'https://crm.example',
      credential: 'token',
      fetch: async (url, init) => {
        calls.push({ url: String(url), init });
        return new Response(
          JSON.stringify({
            branding: { accentColor: '#0f766e', logo: null },
            requestId: SITE,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      },
    });
    const saved = await client.staff.updateSiteBranding(SITE, {
      accentColor: '#0F766E',
      logo: null,
    });
    expect(saved.branding).toEqual({ accentColor: '#0f766e', logo: null });
    expect(calls[0]?.url).toBe(`https://crm.example/api/v1/staff/workspaces/${SITE}/branding`);
    expect(calls[0]?.init?.method).toBe('PUT');
  });
});

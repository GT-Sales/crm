import { z } from 'zod';

import { requestIdSchema } from './common';
import { brandColorSchema } from './customer-email';

/**
 * A site's look inside the admin (Settings → Branding): its accent colour and
 * its logo, so staff see at a glance which site they are working in. Customer
 * emails keep Settings → Email's own colour and logo.
 */

/** The admin's accent while a site has chosen none. */
export const DEFAULT_SITE_ACCENT = '#2563eb';

/** The colours Settings → Branding offers before a custom one. */
export const SITE_BRAND_PRESETS = [
  { name: 'Blue', color: '#2563eb' },
  { name: 'Indigo', color: '#4f46e5' },
  { name: 'Violet', color: '#7c3aed' },
  { name: 'Teal', color: '#0f766e' },
  { name: 'Emerald', color: '#059669' },
  { name: 'Amber', color: '#d97706' },
  { name: 'Rose', color: '#e11d48' },
  { name: 'Red', color: '#d72638' },
] as const;

/** The longest logo the API keeps: a 128 px square raster is far below it. */
export const SITE_LOGO_MAX_CHARS = 100_000;

/**
 * A logo as the admin makes it: a png, jpeg or webp image the browser drew
 * into a small square, as a base64 data URL. Never a link (the admin shows no
 * image from another host) and never SVG.
 */
export const siteLogoSchema = z
  .string()
  .max(SITE_LOGO_MAX_CHARS)
  .regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/, 'a png, jpeg or webp image');

export const siteBrandingSchema = z.object({
  /** Null is the admin's default blue. */
  accentColor: brandColorSchema.nullable(),
  /** Null shows the site's initials. */
  logo: siteLogoSchema.nullable(),
});
export type SiteBranding = z.infer<typeof siteBrandingSchema>;

/** `PUT …/branding`: both fields; Reset sends nulls. */
export const updateSiteBrandingRequestSchema = siteBrandingSchema;
export type UpdateSiteBrandingRequest = z.infer<typeof updateSiteBrandingRequestSchema>;
export type UpdateSiteBrandingRequestInput = z.input<typeof updateSiteBrandingRequestSchema>;

export const siteBrandingResponseSchema = z.object({
  branding: siteBrandingSchema,
  requestId: requestIdSchema,
});
export type SiteBrandingResponse = z.infer<typeof siteBrandingResponseSchema>;

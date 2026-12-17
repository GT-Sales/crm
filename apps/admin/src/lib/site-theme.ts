'use client';

import { useEffect } from 'react';
import type { SiteBranding } from '@gt-sales/contracts';

/** The text colour on a dark accent and on a light one. */
const LIGHT_TEXT = '#ffffff';
const DARK_TEXT = '#0b1220';

function channel(value: number): number {
  const c = value / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/** WCAG relative luminance of a `#rrggbb` colour. */
function luminance(hex: string): number {
  const n = Number.parseInt(hex.slice(1), 16);
  return (
    0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255)
  );
}

const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

/** White or near-black, whichever reads better on `hex` (a site's accent). */
export function readableOn(hex: string): typeof LIGHT_TEXT | typeof DARK_TEXT {
  const background = luminance(hex);
  return contrast(background, luminance(LIGHT_TEXT)) >= contrast(background, luminance(DARK_TEXT))
    ? LIGHT_TEXT
    : DARK_TEXT;
}

/**
 * Paints the admin in the open site's accent: `--brand` and
 * `--brand-foreground` on `<html>`, from which `crm-theme.css` derives the
 * palette in light and dark. On `<html>`, not a wrapper, because menus and
 * dialogs render outside the page. An unbranded site keeps the default blue.
 */
export function useSiteTheme(branding: SiteBranding | null | undefined): void {
  const accent = branding?.accentColor ?? null;
  useEffect(() => {
    const style = document.documentElement.style;
    if (accent === null) return;
    style.setProperty('--brand', accent);
    style.setProperty('--brand-foreground', readableOn(accent));
    return () => {
      style.removeProperty('--brand');
      style.removeProperty('--brand-foreground');
    };
  }, [accent]);
}

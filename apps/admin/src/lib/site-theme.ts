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

/** The WCAG contrast ratio of two `#rrggbb` colours. */
export function contrastRatio(a: string, b: string): number {
  return contrast(luminance(a), luminance(b));
}

/** `hex` mixed toward `toward` by `amount` (0–1), in sRGB. */
function mix(hex: string, toward: string, amount: number): string {
  const a = Number.parseInt(hex.slice(1), 16);
  const b = Number.parseInt(toward.slice(1), 16);
  const part = (shift: number) => {
    const from = (a >> shift) & 255;
    const to = (b >> shift) & 255;
    return Math.round(from + (to - from) * amount);
  };
  return `#${((part(16) << 16) | (part(8) << 8) | part(0)).toString(16).padStart(6, '0')}`;
}

/** The first shade of `hex` toward `toward` that `passes`; `toward` itself at worst. */
function firstShade(hex: string, toward: string, from: number, passes: (c: string) => boolean) {
  for (let amount = from; amount < 1; amount += 0.02) {
    const shade = mix(hex, toward, amount);
    if (passes(shade)) return shade;
  }
  return toward;
}

/** The dark theme's card, which accent text sits on. */
const DARK_SURFACE = '#181818';
const AA = 4.5;

/**
 * The accent as text, ring and button in the light theme: the colour itself
 * when it reads at 4.5:1 on white, else the first darker shade that does, so
 * a light accent (Amber, a pale yellow, white) never gives unreadable links.
 */
export function inkOnLight(hex: string): string {
  const passes = (c: string) => contrastRatio(c, LIGHT_TEXT) >= AA;
  return passes(hex) ? hex : firstShade(hex, '#000000', 0.02, passes);
}

/**
 * The same in the dark theme: the accent lifted toward white (about a
 * third, so it keeps its colour) until it reads on the dark card and dark text reads on it.
 */
export function inkOnDark(hex: string): string {
  return firstShade(
    hex,
    '#ffffff',
    0.36,
    (c) => contrastRatio(c, DARK_SURFACE) >= AA && contrastRatio(c, DARK_TEXT) >= AA,
  );
}

/** The custom properties `crm-theme.css` derives a site's palette from. */
export function brandVars(accent: string) {
  const ink = inkOnLight(accent);
  return {
    '--brand': accent,
    '--brand-ink': ink,
    '--brand-foreground': readableOn(ink),
    '--brand-ink-dark': inkOnDark(accent),
    '--brand-foreground-dark': DARK_TEXT,
  };
}

/** White or near-black, whichever reads better on `hex` (a site's accent). */
export function readableOn(hex: string): typeof LIGHT_TEXT | typeof DARK_TEXT {
  const background = luminance(hex);
  return contrast(background, luminance(LIGHT_TEXT)) >= contrast(background, luminance(DARK_TEXT))
    ? LIGHT_TEXT
    : DARK_TEXT;
}

/**
 * Paints the admin in the open site's accent: `brandVars` on `<html>`, from which `crm-theme.css` derives the
 * palette in light and dark. On `<html>`, not a wrapper, because menus and
 * dialogs render outside the page. An unbranded site keeps the default blue.
 */
export function useSiteTheme(branding: SiteBranding | null | undefined): void {
  const accent = branding?.accentColor ?? null;
  useEffect(() => {
    const style = document.documentElement.style;
    if (accent === null) return;
    const vars = Object.entries(brandVars(accent));
    for (const [name, value] of vars) style.setProperty(name, value);
    return () => {
      for (const [name] of vars) style.removeProperty(name);
    };
  }, [accent]);
}

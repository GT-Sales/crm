import { render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { SiteBranding } from '@gt-sales/contracts';

import { SITE_BRAND_PRESETS } from '@gt-sales/contracts';

import {
  brandVars,
  contrastRatio,
  inkOnDark,
  inkOnLight,
  readableOn,
  useSiteTheme,
} from './site-theme';

function Themed({ branding }: { branding: SiteBranding | null | undefined }) {
  useSiteTheme(branding);
  return null;
}

const root = () => document.documentElement.style;

afterEach(() => {
  root().removeProperty('--brand');
  root().removeProperty('--brand-foreground');
  root().removeProperty('--brand-ink');
});

/** Hard ones: light, very light, white, black and the darkest blue. */
const AWKWARD = ['#fde047', '#ffffff', '#06b6d4', '#a3e635', '#000000', '#0b1220'];
const EVERY = [...SITE_BRAND_PRESETS.map((preset) => preset.color), ...AWKWARD];
/** The dark theme's card (`--card` in .crm-ui.dark). */
const DARK_CARD = '#181818';

describe('text-safe shades of the accent', () => {
  it('keeps accent text at 4.5:1 on white in the light theme', () => {
    for (const color of EVERY)
      expect(contrastRatio(inkOnLight(color), '#ffffff'), color).toBeGreaterThanOrEqual(4.5);
  });

  it('leaves a colour that already reads well alone', () => {
    expect(inkOnLight('#2563eb')).toBe('#2563eb');
    expect(inkOnLight('#0f766e')).toBe('#0f766e');
  });

  it('keeps accent text, and dark text on the accent, at 4.5:1 in the dark theme', () => {
    for (const color of EVERY) {
      const ink = inkOnDark(color);
      expect(contrastRatio(ink, DARK_CARD), color).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(ink, '#0b1220'), color).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('gives button text readable on the light-theme shade', () => {
    for (const color of EVERY) {
      const vars = brandVars(color);
      expect(
        contrastRatio(vars['--brand-foreground'], vars['--brand-ink']),
        color,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe('readableOn', () => {
  it('puts white on dark and mid colours', () => {
    for (const color of ['#2563eb', '#4f46e5', '#7c3aed', '#0f766e', '#e11d48', '#d72638'])
      expect(readableOn(color), color).toBe('#ffffff');
  });

  it('puts near-black on light colours', () => {
    for (const color of ['#fde047', '#a3e635', '#ffffff', '#f59e0b'])
      expect(readableOn(color), color).toBe('#0b1220');
  });
});

describe('useSiteTheme', () => {
  it("sets the site's accent and readable text on the page root", () => {
    render(<Themed branding={{ accentColor: '#0f766e', logo: null }} />);
    expect(root().getPropertyValue('--brand')).toBe('#0f766e');
    expect(root().getPropertyValue('--brand-foreground')).toBe('#ffffff');
    expect(root().getPropertyValue('--brand-ink')).toBe('#0f766e');
  });

  it('leaves the default palette for an unbranded site and clears on leaving', () => {
    const { rerender, unmount } = render(
      <Themed branding={{ accentColor: '#fde047', logo: null }} />,
    );
    expect(root().getPropertyValue('--brand-ink')).not.toBe('#fde047');
    rerender(<Themed branding={null} />);
    expect(root().getPropertyValue('--brand')).toBe('');
    rerender(<Themed branding={{ accentColor: '#7c3aed', logo: null }} />);
    unmount();
    expect(root().getPropertyValue('--brand')).toBe('');
    expect(root().getPropertyValue('--brand-foreground')).toBe('');
    expect(root().getPropertyValue('--brand-ink')).toBe('');
    expect(root().getPropertyValue('--brand-ink-dark')).toBe('');
  });
});

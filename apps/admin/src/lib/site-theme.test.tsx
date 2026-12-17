import { render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { SiteBranding } from '@gt-sales/contracts';

import { readableOn, useSiteTheme } from './site-theme';

function Themed({ branding }: { branding: SiteBranding | null | undefined }) {
  useSiteTheme(branding);
  return null;
}

const root = () => document.documentElement.style;

afterEach(() => {
  root().removeProperty('--brand');
  root().removeProperty('--brand-foreground');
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
  });

  it('leaves the default palette for an unbranded site and clears on leaving', () => {
    const { rerender, unmount } = render(
      <Themed branding={{ accentColor: '#fde047', logo: null }} />,
    );
    expect(root().getPropertyValue('--brand-foreground')).toBe('#0b1220');
    rerender(<Themed branding={null} />);
    expect(root().getPropertyValue('--brand')).toBe('');
    rerender(<Themed branding={{ accentColor: '#7c3aed', logo: null }} />);
    unmount();
    expect(root().getPropertyValue('--brand')).toBe('');
    expect(root().getPropertyValue('--brand-foreground')).toBe('');
  });
});

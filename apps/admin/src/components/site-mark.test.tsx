import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { SiteMark, siteInitials } from './site-mark';

const PNG = 'data:image/png;base64,iVBORw0KGgo=';

describe('siteInitials', () => {
  it('takes the first letters of the first two words', () => {
    expect(siteInitials('Get Canada Sim')).toBe('GC');
    expect(siteInitials('canadawide')).toBe('C');
    expect(siteInitials('  ')).toBe('?');
  });
});

describe('SiteMark', () => {
  it("shows the site's logo when it has one", () => {
    const { container } = render(
      <SiteMark name="Get Canada Sim" branding={{ accentColor: null, logo: PNG }} />,
    );
    expect(container.querySelector('img')?.getAttribute('src')).toBe(PNG);
    expect(screen.queryByText('GC')).toBeNull();
  });

  it('shows the initials on the site colour, or the default blue, without one', () => {
    const { rerender } = render(
      <SiteMark name="Get Canada Sim" branding={{ accentColor: '#0f766e', logo: null }} />,
    );
    const badge = screen.getByText('GC');
    expect(badge.style.backgroundColor).toBe('rgb(15, 118, 110)');
    expect(badge.style.color).toBe('rgb(255, 255, 255)');
    rerender(<SiteMark name="Get Canada Sim" branding={undefined} />);
    expect(screen.getByText('GC').style.backgroundColor).toBe('rgb(37, 99, 235)');
  });
});

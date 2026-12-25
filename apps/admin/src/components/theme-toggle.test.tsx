import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ThemeToggle } from './theme-toggle';

afterEach(() => {
  document.documentElement.classList.remove('dark');
  document.documentElement.style.removeProperty('color-scheme');
  localStorage.removeItem('gt-sales-theme');
  vi.unstubAllGlobals();
});

function selectTheme(name: string) {
  fireEvent.pointerDown(screen.getByRole('button', { name: 'Appearance' }), {
    button: 0,
    ctrlKey: false,
  });
  fireEvent.click(screen.getByRole('menuitemradio', { name }));
}

it('switches the palette and persists the browser preference', () => {
  render(<ThemeToggle />);
  selectTheme('Dark');
  expect(document.documentElement.classList.contains('dark')).toBe(true);
  expect(localStorage.getItem('gt-sales-theme')).toBe('dark');
  selectTheme('Light');
  expect(document.documentElement.classList.contains('dark')).toBe(false);
  expect(localStorage.getItem('gt-sales-theme')).toBe('light');
});

it('follows the operating system only when System is selected', () => {
  const media = Object.assign(new EventTarget(), { matches: true });
  vi.stubGlobal('matchMedia', () => media);

  render(<ThemeToggle />);
  selectTheme('System');
  expect(localStorage.getItem('gt-sales-theme')).toBe('system');
  expect(document.documentElement.classList.contains('dark')).toBe(true);

  act(() => {
    media.matches = false;
    media.dispatchEvent(new Event('change'));
  });
  expect(document.documentElement.classList.contains('dark')).toBe(false);

  selectTheme('Dark');
  act(() => {
    media.dispatchEvent(new Event('change'));
  });
  expect(document.documentElement.classList.contains('dark')).toBe(true);
});

'use client';

import { useEffect, useState } from 'react';
import { CheckIcon, LaptopIcon, MoonIcon, SunIcon } from 'lucide-react';
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@gt-sales/ui';

const STORAGE_KEY = 'gt-sales-theme';
const SYSTEM_QUERY = '(prefers-color-scheme: dark)';
const THEMES = [
  { value: 'light', label: 'Light', icon: SunIcon },
  { value: 'dark', label: 'Dark', icon: MoonIcon },
  { value: 'system', label: 'System', icon: LaptopIcon },
] as const;
type Theme = (typeof THEMES)[number]['value'];

function storedTheme(): Theme {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    if (value === 'light' || value === 'dark') return value;
  } catch {
    // The browser may disable storage.
  }
  return 'system';
}

function applyTheme(theme: Theme, systemDark: boolean) {
  const dark = theme === 'dark' || (theme === 'system' && systemDark);
  const root = document.documentElement;
  root.classList.toggle('dark', dark);
  root.style.colorScheme = dark ? 'dark' : 'light';
}

/** The preference is local to this browser and contains no staff or site data. */
export function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>('system');

  useEffect(() => {
    const next = storedTheme();
    setTheme(next);
    applyTheme(next, window.matchMedia?.(SYSTEM_QUERY).matches ?? false);
  }, []);

  useEffect(() => {
    const media = window.matchMedia?.(SYSTEM_QUERY);
    function followSystem() {
      applyTheme(theme, media?.matches ?? false);
    }
    function onStorage(event: StorageEvent) {
      if (event.key === STORAGE_KEY || event.key === null) {
        const next = storedTheme();
        setTheme(next);
        applyTheme(next, media?.matches ?? false);
      }
    }
    media?.addEventListener('change', followSystem);
    window.addEventListener('storage', onStorage);
    return () => {
      media?.removeEventListener('change', followSystem);
      window.removeEventListener('storage', onStorage);
    };
  }, [theme]);

  function choose(next: Theme) {
    setTheme(next);
    applyTheme(next, window.matchMedia?.(SYSTEM_QUERY).matches ?? false);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // The selection still applies to the current page.
    }
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="crm-theme-trigger size-8 text-muted-foreground"
          aria-label="Appearance"
          title="Appearance"
        >
          <SunIcon className="size-4 dark:hidden" aria-hidden="true" />
          <MoonIcon className="hidden size-4 dark:block" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-36">
        <DropdownMenuLabel className="text-xs text-muted-foreground">Appearance</DropdownMenuLabel>
        {THEMES.map(({ value, label, icon: Icon }) => (
          <DropdownMenuItem
            key={value}
            role="menuitemradio"
            aria-checked={theme === value}
            onSelect={() => choose(value)}
          >
            <Icon className="size-4" aria-hidden="true" />
            {label}
            {theme === value ? <CheckIcon className="ml-auto size-4" aria-hidden="true" /> : null}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

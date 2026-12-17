import { DEFAULT_SITE_ACCENT, type SiteBranding } from '@gt-sales/contracts';
import { cn } from '@gt-sales/ui';

import { readableOn } from '../lib/site-theme';

/** Up to two letters for a site without a logo: the first letters of its first two words. */
export function siteInitials(name: string): string {
  const letters = name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase() ?? '')
    .join('');
  return letters || '?';
}

const SIZES = {
  sm: 'size-6 text-[0.625rem]',
  md: 'size-8 text-xs',
  lg: 'size-14 text-lg',
} as const;

/**
 * A site's mark (Settings → Branding): its logo on a white tile, or its
 * initials on its accent colour. Decorative: the site's name is always
 * written beside it.
 */
export function SiteMark({
  name,
  branding,
  size = 'md',
  className,
}: {
  name: string;
  branding: SiteBranding | null | undefined;
  size?: keyof typeof SIZES;
  className?: string;
}) {
  const tile = cn(
    'inline-flex shrink-0 items-center justify-center overflow-hidden rounded-md',
    SIZES[size],
    className,
  );
  if (branding?.logo) {
    return (
      <span
        className={cn(tile, 'bg-white ring-1 ring-black/5 dark:ring-white/10')}
        aria-hidden="true"
      >
        <img src={branding.logo} alt="" className="size-full object-contain p-0.5" />
      </span>
    );
  }
  const accent = branding?.accentColor ?? DEFAULT_SITE_ACCENT;
  return (
    <span
      className={cn(tile, 'font-semibold tracking-tight')}
      style={{ backgroundColor: accent, color: readableOn(accent) }}
      aria-hidden="true"
    >
      {siteInitials(name)}
    </span>
  );
}

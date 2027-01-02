import {
  ActivityIcon,
  BotIcon,
  LayersIcon,
  MailIcon,
  PaletteIcon,
  PlugIcon,
  ShapesIcon,
  SlidersHorizontalIcon,
  SparklesIcon,
  TagsIcon,
  UsersIcon,
  type LucideIcon,
} from 'lucide-react';

import type { NavGroup } from './nav-items';

export interface SettingsNavItem {
  /** Appended to /w/<workspace>/settings. */
  readonly path: string;
  readonly label: string;
  readonly icon: LucideIcon;
  /** Only the owner sees the page (AI usage, AI models, email, branding, integrations); the backend refuses anyone else. */
  readonly ownerOnly?: true;
  /** A sales page (plans, fields, background jobs): not shown to a Hiring-only member. */
  readonly salesOnly?: true;
  /** Only the owner and managers see it (tags). */
  readonly managerOnly?: true;
}

const GENERAL: SettingsNavItem = { path: '', label: 'General', icon: SlidersHorizontalIcon };
const TEAM: SettingsNavItem = { path: '/team', label: 'Team', icon: UsersIcon };
/** The site's accent colour and logo in the CRM: `integration.manage`, the owner's. */
const BRANDING: SettingsNavItem = {
  path: '/branding',
  label: 'Branding',
  icon: PaletteIcon,
  ownerOnly: true,
};
const FIELDS: SettingsNavItem = {
  path: '/properties',
  label: 'Fields and layouts',
  icon: ShapesIcon,
  salesOnly: true,
};
const PLANS: SettingsNavItem = {
  path: '/plans',
  label: 'Plans',
  icon: LayersIcon,
  salesOnly: true,
};
/** The site's lead tags: `tag.manage`, the owner's and managers'. */
const TAGS: SettingsNavItem = { path: '/tags', label: 'Tags', icon: TagsIcon, managerOnly: true };
/** Sender, templates and mail settings: `integration.manage`, the owner's. */
const EMAIL: SettingsNavItem = { path: '/email', label: 'Email', icon: MailIcon, ownerOnly: true };
const AI_USAGE: SettingsNavItem = {
  path: '/ai-usage',
  label: 'AI usage',
  icon: SparklesIcon,
  ownerOnly: true,
};
/** The owner's choice of Ask AI's models; the backend refuses anyone else (the AI usage page's action). */
const AI_MODELS: SettingsNavItem = {
  path: '/ai-models',
  label: 'AI models',
  icon: BotIcon,
  ownerOnly: true,
};
const INTEGRATIONS: SettingsNavItem = {
  path: '/integrations',
  label: 'Integrations',
  icon: PlugIcon,
  ownerOnly: true,
};
const JOBS: SettingsNavItem = {
  path: '/jobs',
  label: 'Background jobs',
  icon: ActivityIcon,
  salesOnly: true,
};

const SETTINGS_LAYOUT: readonly NavGroup<SettingsNavItem>[] = [
  { id: 'workspace', label: 'Workspace', items: [GENERAL, TEAM, BRANDING] },
  { id: 'sales', label: 'Sales', items: [PLANS, TAGS, FIELDS] },
  { id: 'communication', label: 'Communication', items: [EMAIL] },
  { id: 'ai', label: 'AI', items: [AI_USAGE, AI_MODELS] },
  { id: 'system', label: 'System', items: [INTEGRATIONS, JOBS] },
];

/** Whether this person may open `item`. */
export function settingsItemAllowed(
  item: SettingsNavItem,
  { isOwner, isManager, sales }: { isOwner: boolean; isManager?: boolean; sales: boolean },
): boolean {
  if (item.ownerOnly && !isOwner) return false;
  if (item.managerOnly && !isOwner && !isManager) return false;
  if (item.salesOnly && !sales) return false;
  return true;
}

/**
 * The Settings sub-navigation for this person: only the pages they can use
 * (owner-only and sales-only items keep their rules). A group whose items are
 * all hidden is dropped, so no heading is left over an empty list.
 */
export function settingsNavGroups(who: {
  isOwner: boolean;
  isManager?: boolean;
  sales: boolean;
}): readonly NavGroup<SettingsNavItem>[] {
  return SETTINGS_LAYOUT.map((group) => ({
    ...group,
    items: group.items.filter((item) => settingsItemAllowed(item, who)),
  })).filter((group) => group.items.length > 0);
}

/** Whether `pathname` is on this item's page (General is only the settings root). */
export function settingsItemActive(base: string, pathname: string, item: SettingsNavItem) {
  return item.path === '' ? pathname === base : pathname.startsWith(`${base}${item.path}`);
}

import {
  BriefcaseBusinessIcon,
  ChartNoAxesColumnIcon,
  ClipboardListIcon,
  LayoutDashboardIcon,
  ListTodoIcon,
  MailIcon,
  SettingsIcon,
  UsersIcon,
  ZapIcon,
  type LucideIcon,
} from 'lucide-react';
import type { StaffRoleName } from '@gt-sales/types';

import { ASK_AI_NAV_ITEM } from './ai/chat-nav';

/** A page entry, as the sidebar, the top bar and Ctrl/Cmd K list them. */
export interface NavEntry {
  readonly section: string;
  readonly label: string;
  readonly icon: LucideIcon;
}

/**
 * Only sections that exist. Orders, partners and finance arrive with
 * the phases that port them (docs/PLAN.md §7); a link to a missing page is a
 * 404, not a placeholder. The sidebar links to these and the top bar names the
 * current one. Ask AI is not here: it appears only when the backend stores
 * conversations (`ASK_AI_NAV_ITEM`, placed by `mainNavGroups`).
 */
export const NAV_ITEMS = [
  { section: 'dashboard', label: 'Dashboard', icon: LayoutDashboardIcon },
  { section: 'leads', label: 'Leads', icon: UsersIcon },
  { section: 'tasks', label: 'My tasks', icon: ListTodoIcon },
  { section: 'mail', label: 'Mail', icon: MailIcon },
  { section: 'hiring', label: 'Hiring', icon: BriefcaseBusinessIcon },
  { section: 'reporting', label: 'Reporting', icon: ClipboardListIcon },
  { section: 'analytics', label: 'Analytics', icon: ChartNoAxesColumnIcon },
  { section: 'automations', label: 'Automations', icon: ZapIcon },
  { section: 'settings', label: 'Settings', icon: SettingsIcon },
] as const satisfies readonly NavEntry[];

export interface NavGroup<Item> {
  readonly id: string;
  /** Absent for the first group, which has no heading. */
  readonly label?: string;
  readonly items: readonly Item[];
}

/** The sections of each main-sidebar group, in order ('chat' is Ask AI). */
const MAIN_LAYOUT: readonly { id: string; label?: string; sections: readonly string[] }[] = [
  { id: 'home', sections: ['dashboard', 'chat'] },
  { id: 'work', label: 'Work', sections: ['leads', 'tasks', 'mail', 'hiring'] },
  { id: 'insights', label: 'Insights', sections: ['analytics', 'reporting'] },
  { id: 'setup', label: 'Setup', sections: ['automations', 'settings'] },
];

/**
 * The sites that hire through the CRM. Hiring lives on the GT Sales site only;
 * the product sites (CanadaWide, Get Canada Sim) do not show it.
 */
export const HIRING_WORKSPACE_SLUGS: readonly string[] = ['gt-sales'];

/** The roles that work Hiring (the backend's `hiring.manage`). */
const HIRING_ROLES: readonly StaffRoleName[] = ['owner', 'manager', 'leads', 'hiring'];

/** Whether a member with `roles` works Hiring: every role in use does. */
export function holdsHiringRole(roles: readonly StaffRoleName[] | undefined): boolean {
  return roles?.some((role) => HIRING_ROLES.includes(role)) ?? false;
}

/** Whether the Hiring page belongs in `slug`'s menu for a member who works Hiring. */
export function showsHiring(slug: string | undefined, canHire: boolean): boolean {
  return canHire && slug !== undefined && HIRING_WORKSPACE_SLUGS.includes(slug);
}

/**
 * Whether a member with `roles` works the CRM's sales side (leads, tasks, mail,
 * analytics, automations, Ask AI): any role but the retired Hiring. A member who
 * holds only that one sees Hiring and their own settings, nothing else.
 */
export function worksSales(roles: readonly StaffRoleName[] | undefined): boolean {
  return roles?.some((role) => role !== 'hiring') ?? false;
}

/** The pages each part of the menu needs, beyond being a member of the site. */
const SALES_SECTIONS: readonly string[] = [
  'dashboard',
  'chat',
  'leads',
  'tasks',
  'mail',
  'analytics',
  'automations',
];

/** What a member may open on a site, worked out once from their roles and the site. */
export interface NavAccess {
  /** Ask AI is switched on (the backend stores conversations). */
  readonly askAi: boolean;
  /** The Hiring page belongs in this site's menu for this member. */
  readonly hiring: boolean;
  /** The sales pages (leads, tasks, mail, analytics, automations, Ask AI). */
  readonly sales: boolean;
  readonly reporting: boolean;
}

/** The menu access of a member with `roles` on the site `slug`. */
export function navAccess(
  slug: string | undefined,
  roles: readonly StaffRoleName[] | undefined,
  askAi: boolean,
): NavAccess {
  return {
    askAi,
    hiring: showsHiring(slug, holdsHiringRole(roles)),
    sales: worksSales(roles),
    reporting:
      roles?.some((role) => role === 'owner' || role === 'manager' || role === 'leads') ?? false,
  };
}

/** Whether `section` is a page this member may open. Unknown sections are left to their page. */
export function sectionAllowed(section: string, access: NavAccess): boolean {
  if (section === 'reporting') return access.reporting;
  if (section === 'hiring') return access.hiring;
  if (section === 'chat') return access.sales && access.askAi;
  if (SALES_SECTIONS.includes(section)) return access.sales;
  return true;
}

/** The first page a member lands on: the dashboard, or Hiring for a Hiring-only member. */
export function homeSection(access: Pick<NavAccess, 'hiring' | 'sales'>): string {
  if (access.sales) return 'dashboard';
  if (access.hiring) return 'hiring';
  return 'settings';
}

/**
 * The main sidebar's groups: only the pages this member may open (Ask AI only
 * when the backend stores conversations). A group with nothing to show is
 * dropped, so no heading is left over an empty list.
 */
export function mainNavGroups(access: NavAccess): readonly NavGroup<NavEntry>[] {
  const entries: readonly NavEntry[] = [...NAV_ITEMS, ASK_AI_NAV_ITEM].filter((entry) =>
    sectionAllowed(entry.section, access),
  );
  return MAIN_LAYOUT.map(({ id, label, sections }) => ({
    id,
    label,
    items: sections.flatMap((section) => entries.filter((entry) => entry.section === section)),
  })).filter((group) => group.items.length > 0);
}

/** The pages in menu order: what Ctrl/Cmd K lists. */
export function mainNavEntries(access: NavAccess): readonly NavEntry[] {
  return mainNavGroups(access).flatMap((group) => group.items);
}

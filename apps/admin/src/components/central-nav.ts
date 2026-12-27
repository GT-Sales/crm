import {
  ActivityIcon,
  BotIcon,
  Building2Icon,
  ChartNoAxesColumnIcon,
  CodeXmlIcon,
  KeyRoundIcon,
  LayersIcon,
  LayoutDashboardIcon,
  MailIcon,
  PaletteIcon,
  PlugIcon,
  ScrollTextIcon,
  SlidersHorizontalIcon,
  SparklesIcon,
  TriangleAlertIcon,
  UsersIcon,
  type LucideIcon,
} from 'lucide-react';

import type { NavGroup } from './nav-items';

export interface CentralNavItem {
  readonly href: string;
  readonly label: string;
  readonly icon: LucideIcon;
}

/** The central admin's sidebar. Only pages that exist, as in the site sidebar. */
export const CENTRAL_NAV: readonly NavGroup<CentralNavItem>[] = [
  { id: 'home', items: [{ href: '/central', label: 'Overview', icon: LayoutDashboardIcon }] },
  {
    id: 'manage',
    label: 'Manage',
    items: [
      { href: '/central/sites', label: 'Sites', icon: Building2Icon },
      { href: '/central/staff', label: 'People', icon: UsersIcon },
    ],
  },
  {
    id: 'reports',
    label: 'Reports',
    items: [{ href: '/central/sales', label: 'Sales', icon: ChartNoAxesColumnIcon }],
  },
  {
    id: 'monitoring',
    label: 'Monitoring',
    items: [
      { href: '/central/activity', label: 'Activity', icon: ActivityIcon },
      { href: '/central/ai-usage', label: 'AI usage', icon: SparklesIcon },
      { href: '/central/jobs', label: 'Background jobs', icon: TriangleAlertIcon },
    ],
  },
  {
    id: 'shared',
    label: 'Shared settings',
    items: [
      { href: '/central/ai-models', label: 'AI models', icon: BotIcon },
      { href: '/central/email', label: 'Email', icon: MailIcon },
      { href: '/central/plans', label: 'Plans', icon: LayersIcon },
      { href: '/central/branding', label: 'Branding', icon: PaletteIcon },
      { href: '/central/settings', label: 'Report defaults', icon: SlidersHorizontalIcon },
    ],
  },
  {
    id: 'developers',
    label: 'Developers',
    items: [
      { href: '/central/developers/apps', label: 'Connected apps', icon: PlugIcon },
      { href: '/central/developers/messages', label: 'Message log', icon: ScrollTextIcon },
      { href: '/central/developers/api', label: 'API guide', icon: CodeXmlIcon },
      { href: '/central/developers/keys', label: 'Website keys', icon: KeyRoundIcon },
    ],
  },
];

/** Whether `pathname` is on this item's page; Overview is only the root. */
export function centralItemActive(pathname: string, { href }: CentralNavItem): boolean {
  return pathname === href || (href !== '/central' && pathname.startsWith(`${href}/`));
}

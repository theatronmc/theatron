import { useTranslations, type Messages } from "next-intl";
import { LayoutDashboard, Users, type LucideIcon } from "lucide-react";
import type { AuthUser } from "@apeyron-engineering/shared-types";

export const SERVER_PATH = /^\/workspace\/servers\/([0-9a-f-]{36})(?:\/|$)/;

/** The tenant rails' entries, named by their key in the `DashboardSidebar.nav` catalog group. */
type NavLabelKey = keyof Messages["DashboardSidebar"]["nav"] & string;

export interface RailItem {
  href: string;
  /** A tenant rail entry: its name in the reader's Interface Language. */
  labelKey?: NavLabelKey;
  /** The platform rail's entry: `/admin` is English by decision, so it carries its own word. */
  label?: string;
  icon: LucideIcon;
  exact?: boolean;
  /** Prefixes under `href` that belong to another entry, so this one is not lit there too. */
  except?: readonly string[];
  /** Drop this entry from the mobile bottom bar — the rail still shows it on desktop. */
  hideOnMobile?: boolean;
  platformPolicy?: (role: AuthUser["role"]) => boolean;
  showBadge?: boolean;
}

export type Navigation = (menuKey: string | null, platformRole?: AuthUser["role"]) => RailItem[];

export const workspaceItems: Navigation = (menuKey) => {
  const items: RailItem[] = [
    { href: "/workspace", labelKey: "home", icon: LayoutDashboard, exact: true },
  ];
  if (menuKey === "TENANT_ADMIN") items.push({ href: "/workspace/users", labelKey: "members", icon: Users });
  return items;
};

/** Lit on its own page and below it, except under a prefix another entry owns (`except`). */
export function isRailItemActive(item: RailItem, pathname: string): boolean {
  if (item.exact) return pathname === item.href;
  return pathname.startsWith(item.href) && !item.except?.some((prefix) => pathname.startsWith(prefix));
}

/** An entry's name: translated for a tenant entry, as written for a platform one. */
export function useRailItemLabel(): (item: RailItem) => string {
  const t = useTranslations("DashboardSidebar");
  return (item) => (item.labelKey ? t(`nav.${item.labelKey}`) : (item.label ?? ""));
}

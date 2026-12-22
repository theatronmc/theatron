import { useTranslations, type Messages } from "next-intl";
import { LayoutDashboard, Users, type LucideIcon } from "lucide-react";
import type { AuthUser } from "@apeyron-engineering/shared-types";

export const SERVER_PATH = /^\/workspace\/servers\/([0-9a-f-]{36})(?:\/|$)/;

type NavLabelKey = keyof Messages["DashboardSidebar"]["nav"] & string;

export interface RailItem {
  href: string;
  labelKey?: NavLabelKey;
  label?: string;
  icon: LucideIcon;
  exact?: boolean;
  except?: readonly string[];
  hideOnMobile?: boolean;
  platformPolicy?: (role: AuthUser["role"]) => boolean;
  showBadge?: boolean;
}

export type Navigation = (menuKey: string | null, platformRole?: AuthUser["role"]) => RailItem[];

export const workspaceItems: Navigation = (menuKey) => {
  const items: RailItem[] = [{ href: "/workspace", labelKey: "home", icon: LayoutDashboard, exact: true }];
  if (menuKey === "TENANT_ADMIN") items.push({ href: "/workspace/users", labelKey: "members", icon: Users });
  return items;
};

export function isRailItemActive(item: RailItem, pathname: string): boolean {
  if (item.exact) return pathname === item.href;
  return pathname.startsWith(item.href) && !item.except?.some((prefix) => pathname.startsWith(prefix));
}

export function useRailItemLabel(): (item: RailItem) => string {
  const t = useTranslations("DashboardSidebar");
  return (item) => (item.labelKey ? t(`nav.${item.labelKey}`) : (item.label ?? ""));
}

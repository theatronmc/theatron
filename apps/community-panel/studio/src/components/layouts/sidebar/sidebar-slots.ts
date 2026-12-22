import type { ComponentProps, ComponentType, ReactNode } from "react";
import type { RailStatus } from "@/lib/server-rail-status";
import type { RailAccount } from "@/components/ui/sidebar-rail";
import type { ServerSection } from "@/lib/server-sections";
import type { Navigation } from "./rail-items";

export interface SidebarSlots {
  navigation?: Navigation;
  operations?: ServerSection[];
  accountHref?: string;
  badgeTitle?: string;
  badge?: NonNullable<ComponentProps<typeof RailAccount>["badge"]>;
  afterAccount?: ReactNode;
  beforeAccount?: ReactNode;
  accountBadge?: ReactNode;
  accountMenuHeader?: ReactNode;
  accountMenuActions?: ReactNode;
  studioTourTarget?: (segment: string) => string | undefined;
  ItemBadge?: ComponentType<{ children: (badge?: RailStatus["badge"]) => ReactNode }>;
}

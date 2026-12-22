"use client";

import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { type LucideIcon } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { useServerPublicationState } from "@/hooks/use-server-publication-state";
import { serverSectionRailStatus, type RailStatus } from "@/lib/server-rail-status";
import { visibleMobileServerSections } from "@/lib/server-sections";
import { isSegmentComingSoon } from "@/lib/features";
import { BottomBarLink, ComingSoonNavEntry } from "@/components/layouts/rail-link";
import type { SidebarSlots } from "./sidebar-slots";
import { useRailItemLabel, SERVER_PATH, workspaceItems, isRailItemActive } from "./rail-items";
import { useRailStatusCopy } from "./use-rail-status-copy";
import { BottomBarAccount } from "./bottom-bar-account";

export function BottomBar({ menuKey, slots = {} }: Readonly<{ menuKey: string | null; slots?: SidebarSlots }>) {
  const pathname = usePathname() ?? "";
  const { user } = useAuth();
  const t = useTranslations("DashboardSidebar");
  const itemLabel = useRailItemLabel();
  const serverId = SERVER_PATH.exec(pathname)?.[1];
  const publication = useServerPublicationState(serverId);
  const statusCopy = useRailStatusCopy();

  const items: {
    href: string;
    label: string;
    icon: LucideIcon;
    active: boolean;
    comingSoon: boolean;
    status: RailStatus;
  }[] = serverId
    ? visibleMobileServerSections()
        .filter((s) => !s.hideOnMobile)
        .map((s) => {
          const href = `/workspace/servers/${serverId}/${s.segment}`;
          return {
            href,
            label: t(`sections.${s.labelKey}`),
            icon: s.icon,
            active: pathname === href || pathname.startsWith(href + "/"),
            comingSoon: isSegmentComingSoon(s.segment),
            status: serverSectionRailStatus(s.segment, publication, statusCopy),
          };
        })
    : (slots.navigation ?? workspaceItems)(menuKey, user?.role)
        .filter((item) => !item.hideOnMobile)
        .map((item) => ({
          href: item.href,
          label: itemLabel(item),
          icon: item.icon,
          active: isRailItemActive(item, pathname),
          comingSoon: false,
          status: {},
        }));

  return (
    <nav
      aria-label={t("navigation")}
      className="glass fixed inset-x-0 bottom-0 z-40 flex items-stretch justify-around px-2 pb-[env(safe-area-inset-bottom)] lg:hidden"
    >
      {items.map((item) =>
        item.comingSoon ? (
          <ComingSoonNavEntry key={item.href} icon={item.icon} label={item.label} variant="bar" />
        ) : (
          <BottomBarLink key={item.href} {...item} />
        ),
      )}

      <BottomBarAccount
        accountHref={slots.accountHref}
        accountBadge={slots.accountBadge}
        accountMenuHeader={slots.accountMenuHeader}
        accountMenuActions={slots.accountMenuActions}
      />
    </nav>
  );
}

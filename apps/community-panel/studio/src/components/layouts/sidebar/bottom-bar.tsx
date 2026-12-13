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

/**
 * THE BOTTOM BAR — the rail's stand-in below `lg`, where a 116px column would eat a third of a
 * phone. Fixed to the bottom, it carries only the fleet's top-level entries, each with a
 * `hideOnMobile` opt-out so the set can be trimmed to the few that matter on a small screen
 * (today there are three, so all show). The rail itself is `hidden lg:flex`, so exactly one of
 * the two navigations is ever mounted.
 *
 * It stays in FLEET mode for now — a server's eleven sections do not belong in a bottom bar, so
 * inside a server this still offers the way back to the fleet. A dedicated mobile treatment for
 * the server workspace is a later piece.
 *
 * ## The avatar cell is ALWAYS the last item
 *
 * The rail's footer (avatar → account, sound, sign-out) lives in the desktop `<aside>`, which is
 * `hidden lg:flex` — so below `lg` there was no way to reach the account page or to LOG OUT at all.
 * The bar now always ends with an avatar cell (`BottomBarAccount`) whose menu carries exactly those
 * actions. It is appended after the nav items regardless of fleet/server mode, so it is present on
 * every mobile screen in both the `/workspace` and `/admin` trees.
 */
export function BottomBar({
  menuKey,
  slots = {},
}: {
  menuKey: string | null;
  slots?: SidebarSlots;
}) {
  const pathname = usePathname() ?? "";
  const { user } = useAuth();
  const t = useTranslations("DashboardSidebar");
  const itemLabel = useRailItemLabel();
  const serverId = pathname.match(SERVER_PATH)?.[1];
  const publication = useServerPublicationState(serverId);
  const statusCopy = useRailStatusCopy();

  // The phone keeps ONE server app bar across every server sub-workspace. Studio still has its
  // dedicated desktop rail, but swapping the bottom bar there produced a second navigation model
  // on Publish. The mobile projection therefore stays server-scoped everywhere.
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
          <ComingSoonNavEntry
            key={item.href}
            icon={item.icon}
            label={item.label}
            variant="bar"
          />
        ) : (
          <BottomBarLink key={item.href} {...item} />
        ),
      )}

      {/* Always last: the account/sign-out menu the hidden desktop footer used to be the only home
          for. Present in fleet AND server mode. */}
      <BottomBarAccount
        accountHref={slots.accountHref}
        accountBadge={slots.accountBadge}
        accountMenuHeader={slots.accountMenuHeader}
        accountMenuActions={slots.accountMenuActions}
      />
    </nav>
  );
}

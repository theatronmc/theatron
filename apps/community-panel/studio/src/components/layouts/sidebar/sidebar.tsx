"use client";

import { SidebarRail } from "@/components/ui/sidebar-rail";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { type AuthUser } from "@apeyron-engineering/shared-types";
import { usePublicationDeliveryWatch } from "@/hooks/use-server-publication-state";
import type { SidebarSlots } from "./sidebar-slots";
import { SERVER_PATH } from "./rail-items";
import { ServerRail } from "./server-rail";
import { FleetRail } from "./fleet-rail";
import { RailFooter } from "./rail-footer";

export function Sidebar({
  user,
  menuKey,
  slots = {},
}: Readonly<{
  user: AuthUser | null;
  menuKey: string | null;
  slots?: SidebarSlots;
}>) {
  const pathname = usePathname() ?? "";
  const serverId = SERVER_PATH.exec(pathname)?.[1];
  const tRail = useTranslations("SharedRail");
  usePublicationDeliveryWatch(serverId);

  return (
    <SidebarRail label={tRail("mainNavigation")}>
      {serverId ? (
        <ServerRail
          serverId={serverId}
          pathname={pathname}
          operations={slots.operations}
          studioTourTarget={slots.studioTourTarget}
        />
      ) : (
        <FleetRail
          menuKey={menuKey}
          pathname={pathname}
          navigation={slots.navigation}
          platformRole={user?.role}
          ItemBadge={slots.ItemBadge}
        />
      )}

      <RailFooter user={user} slots={slots} />
    </SidebarRail>
  );
}

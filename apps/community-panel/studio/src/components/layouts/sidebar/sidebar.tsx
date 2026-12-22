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

/**
 * THE RAIL — a slim, icon-led navigation column that CHANGES WITH CONTEXT.
 *
 * ## Two modes
 *
 * - **Fleet mode** (anywhere but inside a server): the brand mark on top, then the app
 *   sections for the effective role (Home / Members, or Home / Tenants).
 * - **Server mode** (`/workspace/servers/:id/*`): the mark is replaced by a BACK ARROW to the
 *   fleet, and the rail becomes the server's own sections — Overview, Scenarios, NPCs, and the
 *   rest — pulled from `server-sections.ts`. This is the product owner's ask: entering a
 *   server swaps the rail for that server's options, with a way back where the logo was.
 *
 * The section list used to live as a second nav column inside the workspace; moving it into
 * the rail removes that second column and makes "which server section am I in" a first-class
 * part of the chrome, the same place "which app section am I in" lives everywhere else.
 *
 * The account footer is shared by both modes. The
 * account menu carries account settings, the sound toggle and sign out.
 */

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
  // Once per server view: the rail and the bottom bar only read the publication state.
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

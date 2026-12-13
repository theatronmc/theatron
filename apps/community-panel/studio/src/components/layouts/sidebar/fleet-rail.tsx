import { FleetRailBody, RailBrand } from "@/components/ui/sidebar-rail";
import { Fragment } from "react";
import type { RailStatus } from "@/lib/server-rail-status";
import Link from "@/components/navigation/guarded-link";
import { type AuthUser } from "@apeyron-engineering/shared-types";
import { useSound } from "@/components/ui/sound";
import { BrandMark } from "@/components/brand/brand-mark";
import { RailLink } from "@/components/layouts/rail-link";
import type { SidebarSlots } from "./sidebar-slots";
import { useRailItemLabel, workspaceItems, isRailItemActive } from "./rail-items";

export function FleetRail({
  menuKey,
  pathname,
  platformRole,
  navigation = workspaceItems,
  ItemBadge,
}: {
  menuKey: string | null;
  pathname: string;
  navigation?: SidebarSlots["navigation"];
  platformRole?: AuthUser["role"];
  ItemBadge?: SidebarSlots["ItemBadge"];
}) {
  const { play } = useSound();
  const itemLabel = useRailItemLabel();
  const items = navigation(menuKey, platformRole);
  // The brand mark returns to the current role's own home — a tenant team (admin or member)
  // to `/workspace`, a platform operator to `/admin` — never across the wall to the other.
  const home = items[0]?.href ?? "/workspace";

  return (
    <FleetRailBody
      brand={
        <RailBrand asChild>
          <Link
            href={home}
            aria-label="Theatron"
            onPointerEnter={() => play("hover")}
          >
            <BrandMark size={50} />
          </Link>
        </RailBrand>
      }
    >
      {items.map((item) => {
        const link = (badge?: RailStatus["badge"]) => (
          <RailLink
            href={item.href}
            label={itemLabel(item)}
            icon={item.icon}
            active={isRailItemActive(item, pathname)}
            status={badge ? { badge } : undefined}
          />
        );
        return item.showBadge && ItemBadge ? (
          <ItemBadge key={item.href}>{link}</ItemBadge>
        ) : (
          <Fragment key={item.href}>{link()}</Fragment>
        );
      })}
    </FleetRailBody>
  );
}

import { RailFooter as SharedRailFooter } from "@/components/ui/sidebar-rail";
import { type AuthUser } from "@apeyron-engineering/shared-types";
import { useAuthorization } from "@/components/auth/authorization";
import type { SidebarSlots } from "./sidebar-slots";
import { RailAccountMenu } from "./rail-account-menu";

export function RailFooter({ user, slots }: Readonly<{ user: AuthUser | null; slots: SidebarSlots }>) {
  const { isSupportMode } = useAuthorization({ resolveRole: false });
  return (
    <SharedRailFooter>
      {slots.beforeAccount}
      <RailAccountMenu user={user} accountHref={slots.accountHref} badge={slots.badge} badgeTitle={slots.badgeTitle} />
      {!isSupportMode && slots.afterAccount}
    </SharedRailFooter>
  );
}

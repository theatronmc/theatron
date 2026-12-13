import { useTranslations } from "next-intl";
import { LogOut, User, Volume2, VolumeX } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { useSound } from "@/components/ui/sound";
import { cn } from "@/components/ui/utils";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { useProfile } from "@/api/profile";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { NotificationBadge } from "@apeyron-engineering/shared-components/motion";
import { useAuthorization } from "@/components/auth/authorization";
import { useAuthoringNavigation } from "@/hooks/use-authoring-navigation";
import type { SidebarSlots } from "./sidebar-slots";

export function BottomBarAccount({
  accountHref = "/workspace/account",
  accountBadge,
  accountMenuHeader,
  accountMenuActions,
}: {
  accountHref?: string;
} & Pick<SidebarSlots, "accountBadge" | "accountMenuHeader" | "accountMenuActions">) {
  const t = useTranslations("DashboardSidebar");
  const navigation = useAuthoringNavigation();
  const { user, logout } = useAuth();
  const { scope, isSupportMode } = useAuthorization({ resolveRole: false });
  const { data: profile } = useProfile({ enabled: !isSupportMode });
  const { enabled, setEnabled, supported, play } = useSound();

  const initial = (profile?.name ?? user?.email ?? "?").slice(0, 1);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={t("account")}
          onPointerEnter={() => play("hover")}
          className={cn(
            "flex flex-1 flex-col items-center justify-center gap-1 py-3 outline-none",
            "text-muted-foreground hover:text-foreground data-[state=open]:text-foreground",
            "transition-colors duration-[var(--duration-quick)] ease-[var(--ease-smooth-out)]",
          )}
        >
          <span className="relative">
            <Avatar className="bg-surface-raised size-7">
              {profile?.avatarUrl ? (
                <AvatarImage src={profile.avatarUrl} alt="" />
              ) : null}
              <AvatarFallback className="bg-surface-raised text-muted-foreground text-xs font-semibold uppercase">
                {initial}
              </AvatarFallback>
            </Avatar>
            {accountBadge ?? <NotificationBadge show={false} className="-top-0.5 -right-0.5" />}
          </span>
          <span className="text-[10px] font-medium tracking-tight">
            {t("account")}
          </span>
        </button>
      </DropdownMenuTrigger>

      {/* The platform card style, on the menu: frosted glass, no border, a 28px radius, and pill
          items — the same language the mobile table cards and account sections wear. The sign-out
          is a filled destructive pill, the one loud control in the sheet. */}
      <DropdownMenuContent
        side="top"
        align="end"
        sideOffset={10}
        className="glass shadow-float min-w-56 space-y-1 rounded-[28px] border-0 bg-transparent p-2"
      >
        {accountMenuHeader}

        {!isSupportMode ? (
          <DropdownMenuItem
            onSelect={() => navigation.push(accountHref)}
            className="rounded-full px-3 py-2.5"
          >
            <User aria-hidden />
            {t("accountSettings")}
          </DropdownMenuItem>
        ) : null}

        {supported && (
          <DropdownMenuItem
            // Keep the menu open so the toggled state is visible before it closes.
            onSelect={(event) => {
              event.preventDefault();
              setEnabled(!enabled);
            }}
            className="rounded-full px-3 py-2.5"
          >
            {enabled ? <Volume2 aria-hidden /> : <VolumeX aria-hidden />}
            {enabled ? t("soundsOn") : t("soundsOff")}
          </DropdownMenuItem>
        )}

        {accountMenuActions}

        <DropdownMenuItem
          onSelect={() => {
            play("click");
            scope.exitSupportMode();
            void logout().then(() => window.location.assign("/login"));
          }}
          className="bg-destructive hover:bg-destructive/90 focus:bg-destructive/90 mt-1 justify-center rounded-full px-3 py-2.5 font-medium text-white hover:text-white focus:text-white"
        >
          <LogOut aria-hidden className="text-white" />
          {t("signOut")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

import { RailAccount } from "@/components/ui/sidebar-rail";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { LogOut, User, Volume2, VolumeX } from "lucide-react";
import { type AuthUser } from "@apeyron-engineering/shared-types";
import { useAuth } from "@/lib/auth";
import { useSound } from "@/components/ui/sound";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { useProfile } from "@/api/profile";
import type { SidebarSlots } from "./sidebar-slots";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useAuthorization } from "@/components/auth/authorization";
import { useAuthoringNavigation } from "@/hooks/use-authoring-navigation";

/**
 * The avatar is the account menu's trigger: account settings, the sound toggle and sign out live
 * here, so the rail keeps only navigation and the workspace's own controls. Support mode keeps the
 * avatar without the person-bound "Account settings" row, but still offers sound and sign out.
 */
export function RailAccountMenu({
  user,
  accountHref = "/workspace/account",
  badgeTitle,
  badge,
}: Readonly<{
  badge?: NonNullable<SidebarSlots["badge"]>;
  user: AuthUser | null;
  accountHref?: string;
  badgeTitle?: string;
}>) {
  const t = useTranslations("DashboardSidebar");
  const navigation = useAuthoringNavigation();
  const { logout } = useAuth();
  const { enabled, setEnabled, supported, play } = useSound();
  const pathname = usePathname() ?? "";
  const { scope, isSupportMode } = useAuthorization({ resolveRole: false });
  const { data: profile } = useProfile({ enabled: !isSupportMode });

  const initial = (profile?.name ?? user?.email ?? "?").slice(0, 1);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {isSupportMode ? (
          <button
            type="button"
            aria-label={t("supportAccount")}
            title={user?.email}
            onPointerEnter={() => play("hover")}
            className="relative rounded-full outline-none"
          >
            <Avatar className="bg-surface-raised size-13 ring-primary ring-offset-2 ring-offset-surface ring-2">
              <AvatarFallback className="bg-surface-raised text-muted-foreground text-base font-semibold uppercase">
                {initial}
              </AvatarFallback>
            </Avatar>
            <span
              className="absolute -top-1 left-full -ml-7 inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-bold leading-none backdrop-blur-md bg-primary/30 text-primary"
              title={t("supportBadgeTitle")}
            >
              {t("support")}
            </span>
          </button>
        ) : (
          <RailAccount
            avatarUrl={profile?.avatarUrl}
            initial={initial}
            badge={badge}
            badgeTitle={badgeTitle}
            active={pathname.startsWith(accountHref)}
            title={user?.email ?? t("account")}
            aria-label={t("account")}
            onPointerEnter={() => play("hover")}
          />
        )}
      </DropdownMenuTrigger>

      <DropdownMenuContent
        side="right"
        align="end"
        sideOffset={12}
        aria-label={t("account")}
        className="min-w-56 rounded-md"
      >
        {!isSupportMode ? (
          <DropdownMenuItem
            onSelect={() => {
              play("click");
              navigation.push(accountHref);
            }}
            className="h-control-sm py-0 font-medium"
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
            className="h-control-sm py-0 font-medium"
          >
            {enabled ? <Volume2 aria-hidden /> : <VolumeX aria-hidden />}
            {enabled ? t("soundsOn") : t("soundsOff")}
          </DropdownMenuItem>
        )}

        <DropdownMenuSeparator />

        <DropdownMenuItem
          variant="destructive"
          onSelect={() => {
            play("click");
            scope.exitSupportMode();
            void logout().then(() => window.location.assign("/login"));
          }}
          className="h-control-sm py-0 font-medium"
        >
          <LogOut aria-hidden />
          {t("signOut")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

"use client";

import { FleetServerCard } from "@/components/ui/fleet-dashboard";
import { fleetCardBanner as fleetBanner } from "@/components/ui/assets";
import Link from "@/components/navigation/guarded-link";
import { MoreHorizontal, Power, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ServerLinkState, ServerSummary } from "@apeyron-engineering/shared-types";
import { useFleetLabels } from "@/i18n/shared-component-labels";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useAuthorization } from "@/components/auth/authorization";
import { useSound } from "@/components/ui/sound";
import { useServerDialogs } from "@/features/servers/stores/servers-context";

export function FleetCard({
  server,
  link,
  index,
}: Readonly<{
  server: ServerSummary;
  link: ServerLinkState | undefined;
  index: number;
}>) {
  const t = useTranslations("FleetHome");
  const labels = useFleetLabels();
  const { play } = useSound();
  const { statusDialog, removeDialog } = useServerDialogs();
  const isActive = server.active ?? true;
  const { isWorkspaceAdmin: isAdmin } = useAuthorization();

  return (
    <FleetServerCard
      name={server.name}
      active={isActive}
      status={link?.status ?? "never-connected"}
      minecraftVersion={link?.minecraftVersion}
      players={link?.onlinePlayers}
      lastSeenAt={link?.lastSeenAt}
      bannerSrc={fleetBanner.src}
      labels={labels.card}
      index={index}
      actions={
        isAdmin ? (
          <DropdownMenu modal={false}>
            <Tooltip>
              <TooltipTrigger asChild>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="glass"
                    size="icon"
                    aria-label={t("moreAria", { name: server.name })}
                    onPointerEnter={() => play("hover")}
                    data-testid="fleet-card-menu"
                  >
                    <MoreHorizontal />
                  </Button>
                </DropdownMenuTrigger>
              </TooltipTrigger>
              <TooltipContent>{t("moreTitle")}</TooltipContent>
            </Tooltip>
            <DropdownMenuContent align="end" className="min-w-52">
              <DropdownMenuItem
                data-testid="fleet-card-toggle-active"
                onSelect={() => {
                  play("click");
                  statusDialog.setRow(server);
                  statusDialog.setOpen(true);
                }}
              >
                <Power aria-hidden />
                {t(isActive ? "deactivateTitle" : "activateTitle")}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                variant="destructive"
                data-testid="fleet-card-remove"
                onSelect={() => {
                  play("click");
                  removeDialog.setRow(server);
                  removeDialog.setOpen(true);
                }}
              >
                <Trash2 aria-hidden />
                {t("removeAction")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : undefined
      }
      navigation={
        <Link
          href={`/workspace/servers/${server.id}/overview`}
          onPointerEnter={() => play("hover")}
          onClick={() => play("click")}
        />
      }
    />
  );
}

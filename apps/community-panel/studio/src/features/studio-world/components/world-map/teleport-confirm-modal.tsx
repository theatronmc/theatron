"use client";

import { MapPin } from "lucide-react";
import { useTranslations } from "next-intl";
import type { PlayerPosition } from "@apeyron-engineering/shared-types";
import {
  Dialog,
  DialogContent,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useServerPlayerHead } from "@/api/server-runtime";
import { EntityIdentityHeader } from "./entity-stats";

export function TeleportConfirmModal({
  serverId,
  player,
  x,
  z,
  sending,
  onConfirm,
  onCancel,
}: {
  serverId: string;
  player: PlayerPosition;
  x: number;
  z: number;
  sending: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const t = useTranslations("MapTeleport");
  const head = useServerPlayerHead(serverId, player.uuid ?? player.name, player.name);
  const headUrl = head.data ? `data:${head.data.contentType};base64,${head.data.bytes}` : null;

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onCancel(); }}>
      <DialogContent
        data-testid="teleport-confirm-modal"
        className="outline-none focus:outline-none focus-visible:outline-none md:glass-strong md:flex md:w-full md:flex-col md:gap-0 md:overflow-hidden md:border-0 md:p-0 md:shadow-2xl md:max-w-md"
      >
        <EntityIdentityHeader
          headUrl={headUrl}
          name={player.name}
          fallbackColor="var(--status-online)"
          subtitle={<span className="text-muted-foreground text-xs">{t("confirmTitle")}</span>}
        />

        <div className="flex flex-col gap-3 px-6 py-2">
          <p className="text-sm">
            {t.rich("confirmQuestion", {
              name: player.name,
              strong: (chunks) => <span className="font-medium">{chunks}</span>,
            })}
          </p>
          <div className="flex items-center gap-2 rounded-xs bg-surface-raised/60 px-3 py-2.5 text-sm">
            <MapPin className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            <span className="tabular-nums">
              X {Math.round(x)} · Z {Math.round(z)}
            </span>
            <span className="text-muted-foreground">{t("inWorld", { world: player.world })}</span>
          </div>
        </div>

        <DialogFooter className="shrink-0 flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end md:px-6 md:py-4">
          <Button type="button" variant="secondary" onClick={onCancel} data-testid="teleport-cancel">
            {t("cancel")}
          </Button>
          <Button
            type="button"
            onClick={onConfirm}
            disabled={sending}
            data-testid="teleport-confirm"
          >
            <MapPin className="size-4" aria-hidden />
            {t("confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

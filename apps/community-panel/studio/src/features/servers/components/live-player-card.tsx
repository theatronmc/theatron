"use client";

import { RawImage } from "@/components/ui/raw-image";
import { useState, type CSSProperties, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Gamepad2, Globe2, Heart, Shield, Wifi } from "lucide-react";
import type { LivePlayerSummary } from "@apeyron-engineering/shared-types";
import { NumberSubtle } from "@apeyron-engineering/shared-components/motion";
import { useServerPlayerHead } from "@/api/server-runtime";
import { cn } from "@/components/ui/utils";

function Fact({ icon: Icon, label, value }: Readonly<{ icon: typeof Heart; label: string; value: ReactNode }>) {
  return (
    <div className="bg-surface-raised/60 flex min-w-0 items-center gap-2 rounded-2xl px-3 py-2.5">
      <Icon className="text-muted-foreground size-4 shrink-0" aria-hidden />
      <div className="min-w-0">
        <div className="text-muted-foreground text-[10px] font-medium tracking-wide uppercase">{label}</div>
        <div className="truncate text-sm font-medium">{value}</div>
      </div>
    </div>
  );
}

function EntranceSlot({ index, children }: Readonly<{ index?: number; children: ReactNode }>) {
  return (
    <div style={{ "--stagger-index": index } as CSSProperties} className="h-full">
      {children}
    </div>
  );
}

function HoverLiftButton({
  onClick,
  label,
  children,
}: Readonly<{ onClick: () => void; label: string; children: ReactNode }>) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="glass group flex h-full min-h-[240px] w-full flex-col gap-5 rounded-[28px] border-0 p-5 text-left transition-transform hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
      aria-label={label}
    >
      {children}
    </button>
  );
}

export function LivePlayerCard({
  serverId,
  player,
  index,
  onOpen,
}: Readonly<{
  serverId: string;
  player: LivePlayerSummary;
  index?: number;
  onOpen: () => void;
}>) {
  const t = useTranslations("LivePlayerCard");
  const head = useServerPlayerHead(serverId, player.uuid ?? player.name, player.name);
  const src = head.data ? `data:${head.data.contentType};base64,${head.data.bytes}` : null;
  const [headLoaded, setHeadLoaded] = useState(false);
  const fade = "transition-opacity duration-[var(--duration-fast)] ease-[var(--ease-smooth-out)]";

  return (
    <EntranceSlot index={index}>
      <HoverLiftButton onClick={onOpen} label={t("open", { name: player.name })}>
        <div className="flex items-center gap-4">
          <div className="bg-surface-raised relative flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-2xl">
            <span className={cn("text-primary text-xl font-semibold", fade, src && headLoaded && "opacity-0")}>
              {player.name.slice(0, 1).toUpperCase()}
            </span>
            {src ? (
              <RawImage
                src={src}
                alt=""
                // A cached image can finish before React attaches `onLoad`.
                ref={(img) => {
                  if (img?.complete) setHeadLoaded(true);
                }}
                onLoad={() => setHeadLoaded(true)}
                className={cn(
                  "image-rendering-pixelated absolute inset-0 size-full",
                  fade,
                  headLoaded ? "opacity-100" : "opacity-0",
                )}
              />
            ) : null}
          </div>
          <div className="min-w-0 flex-1">
            <div className="truncate text-lg font-semibold">{player.name}</div>
            <div className="text-status-online mt-1 flex items-center gap-2 text-xs font-medium">
              <span className="bg-status-online size-2 rounded-full" aria-hidden /> {t("online")}
            </div>
          </div>
        </div>

        <div className="grid w-full grid-cols-2 gap-2">
          <Fact
            icon={Heart}
            label={t("health")}
            value={<NumberSubtle value={player.health} format={(n) => `${n}/${player.maxHealth ?? 20}`} />}
          />
          <Fact
            icon={Shield}
            label={t("armor")}
            value={<NumberSubtle value={player.armor} format={(n) => `${n}/20`} />}
          />
          <Fact icon={Gamepad2} label={t("mode")} value={player.gamemode ? t(`modes.${player.gamemode}`) : "—"} />
          <Fact
            icon={Wifi}
            label={t("ping")}
            value={<NumberSubtle value={player.ping} format={(ms) => t("pingValue", { ms })} />}
          />
        </div>
        <div className="text-muted-foreground mt-auto flex min-w-0 items-center gap-2 text-sm">
          <Globe2 className="size-4 shrink-0" aria-hidden />
          <span className="truncate">{player.world}</span>
        </div>
      </HoverLiftButton>
    </EntranceSlot>
  );
}

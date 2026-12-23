"use client";

import { RawImage } from "@/components/ui/raw-image";
import { useTranslations } from "next-intl";
import {
  ChevronLeft,
  ChevronRight,
  Crosshair,
  MapPin,
  Shield,
  Sparkles,
  Square,
  Users,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/components/ui/utils";
import { useSound } from "@/components/ui/sound";
import { useServerPlayerHead } from "@/api/server-runtime";
import { NpcHeadAvatar, useResolvedNpcHead } from "@/features/authoring-kernel/public";
import type { LegendCategoryId, LegendItem } from "./legend-model";
import type { LegendNav, LegendPill } from "./use-legend-nav";

const CATEGORY_META: Record<LegendCategoryId, { icon: LucideIcon; color: string }> = {
  players: { icon: Users, color: "var(--status-online)" },
  liveNpcs: { icon: Sparkles, color: "var(--primary)" },
  spawn: { icon: Crosshair, color: "var(--status-online)" },
  poi: { icon: MapPin, color: "var(--status-pending)" },
  regions: { icon: Square, color: "var(--muted-foreground)" },
  ruleZones: { icon: Shield, color: "var(--destructive)" },
};

export function MapLegendOverlay({
  serverId,
  nav,
  inspectorOpen = false,
}: Readonly<{ serverId: string; nav: LegendNav; inspectorOpen?: boolean }>) {
  const t = useTranslations("MapLegend");
  return (
    <div
      className={cn(
        "pointer-events-none absolute top-[calc(var(--workspace-header-height,0px)+0.5rem)] right-2 flex flex-col items-end gap-1.5",
        inspectorOpen && "md:right-[calc(var(--map-inspector-width)+1.5rem)]",
      )}
      aria-label={t("title")}
    >
      {nav.pills.map((pill) => (
        <Pill
          key={pill.id}
          serverId={serverId}
          pill={pill}
          onSelect={() => nav.selectCategory(pill.id)}
          onStep={nav.stepItem}
        />
      ))}
    </div>
  );
}

function Pill({
  serverId,
  pill,
  onSelect,
  onStep,
}: Readonly<{
  serverId: string;
  pill: LegendPill;
  onSelect: () => void;
  onStep: (dir: 1 | -1) => void;
}>) {
  const t = useTranslations("MapLegend");
  const { play } = useSound();
  const meta = CATEGORY_META[pill.id as LegendCategoryId];

  if (pill.empty || !pill.item) {
    return (
      <div className="glass pointer-events-auto flex w-52 items-center gap-2 rounded-full py-1 pr-3 pl-1.5 opacity-75 lg:w-60 lg:gap-2.5 lg:py-1.5 lg:pr-4 lg:pl-2">
        <span className="flex size-6 shrink-0 items-center justify-center lg:size-7">
          <meta.icon className="size-3.5 lg:size-4" style={{ color: meta.color }} aria-hidden />
        </span>
        <span className="text-muted-foreground min-w-0 flex-1 truncate text-[13px] font-medium lg:text-sm">
          {t(`category.${pill.id as LegendCategoryId}`)}
        </span>
      </div>
    );
  }

  const iconColor = pill.active ? "var(--background)" : meta.color;

  return (
    <div
      role="button"
      tabIndex={-1}
      onPointerEnter={() => play("hover")}
      onClick={onSelect}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget || (event.key !== "Enter" && event.key !== " ")) return;
        event.preventDefault();
        event.stopPropagation();
        onSelect();
      }}
      aria-current={pill.active}
      className={cn(
        "pointer-events-auto flex w-52 cursor-pointer items-center gap-2 rounded-full py-1 pr-3 pl-1.5 lg:w-60 lg:gap-2.5 lg:py-1.5 lg:pr-4 lg:pl-2",
        "transition-colors duration-[var(--duration-quick)] ease-[var(--ease-smooth-out)]",
        pill.active ? "bg-foreground text-background" : "glass text-muted-foreground hover:text-foreground",
      )}
    >
      <PillAvatar serverId={serverId} item={pill.item} icon={meta.icon} color={iconColor} />

      <span className="min-w-0 flex-1 truncate text-[13px] font-medium lg:text-sm">{pill.item.label}</span>
      {pill.item.population ? (
        <span className="shrink-0 text-[11px] opacity-70">{t("population", { count: pill.item.population })}</span>
      ) : null}

      <span className="flex shrink-0 items-center gap-1">
        {pill.active && pill.hasPrev ? <Chevron dir={-1} onStep={onStep} play={() => play("hover")} /> : null}
        <span className="font-mono text-[11px] tabular-nums">
          {pill.index + 1}/{pill.count}
        </span>
        {pill.active && pill.hasNext ? <Chevron dir={1} onStep={onStep} play={() => play("hover")} /> : null}
      </span>
    </div>
  );
}

function Chevron({ dir, onStep, play }: Readonly<{ dir: 1 | -1; onStep: (dir: 1 | -1) => void; play: () => void }>) {
  const t = useTranslations("MapLegend");
  const Icon = dir === -1 ? ChevronLeft : ChevronRight;
  return (
    <button
      type="button"
      tabIndex={-1}
      aria-label={dir === -1 ? t("previous") : t("next")}
      onPointerEnter={play}
      onClick={(e) => {
        e.stopPropagation();
        onStep(dir);
      }}
      className={cn(
        "flex shrink-0 items-center justify-center rounded-full transition-colors duration-[var(--duration-quick)] ease-[var(--ease-smooth-out)]",
        "size-7 bg-background/15 active:bg-background/30",
        "lg:size-4 lg:rounded-none lg:bg-transparent lg:hover:text-foreground lg:active:bg-transparent",
      )}
    >
      <Icon className="size-4 lg:size-3.5" aria-hidden />
    </button>
  );
}

function PillAvatar({
  serverId,
  item,
  icon: Icon,
  color,
}: Readonly<{
  serverId: string;
  item: LegendItem;
  icon: LucideIcon;
  color: string;
}>) {
  const playerAvatar = item.avatar?.type === "player" ? item.avatar : undefined;
  const npcSource = item.avatar && item.avatar.type !== "player" ? item.avatar : null;
  const head = useServerPlayerHead(serverId, playerAvatar?.key, playerAvatar?.name);
  const npcHead = useResolvedNpcHead(serverId, npcSource);
  const dataUrl = playerAvatar && head.data ? `data:${head.data.contentType};base64,${head.data.bytes}` : null;

  if (npcHead) {
    return (
      <NpcHeadAvatar
        image={npcHead}
        alt=""
        size={28}
        className="size-6 shrink-0 overflow-hidden rounded-[4px] lg:size-7"
      />
    );
  }

  if (dataUrl) {
    return (
      <RawImage
        src={dataUrl}
        alt=""
        aria-hidden
        className="size-6 shrink-0 rounded-[4px] lg:size-7"
        style={{ imageRendering: "pixelated" }}
      />
    );
  }
  return (
    <span className="flex size-6 shrink-0 items-center justify-center lg:size-7">
      <Icon className="size-3.5 lg:size-4" style={{ color }} aria-hidden />
    </span>
  );
}

"use client";

import { RawImage } from "@/components/ui/raw-image";
import { Drumstick, Heart, Shield, type LucideIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { NpcHeadAvatar, type NpcHeadImageValue } from "@/features/authoring-kernel/public";

export function EntityIdentityHeader({
  headUrl,
  headImage,
  name,
  fallbackColor,
  subtitle,
}: Readonly<{
  headUrl: string | null;
  headImage?: NpcHeadImageValue | null;
  name: string;
  fallbackColor: string;
  subtitle: React.ReactNode;
}>) {
  return (
    <DialogHeader className="shrink-0 gap-0 md:px-6 md:py-4">
      <div className="flex items-center gap-3 text-left">
        {headImage ? (
          <NpcHeadAvatar
            image={headImage}
            alt={name}
            size={44}
            className="size-11 shrink-0 overflow-hidden rounded-xs"
          />
        ) : null}
        {!headImage && headUrl ? (
          <RawImage
            src={headUrl}
            alt={name}
            width={44}
            height={44}
            className="size-11 shrink-0 rounded-xs"
            style={{ imageRendering: "pixelated" }}
          />
        ) : null}
        {!headImage && !headUrl ? (
          <div className="size-11 shrink-0 rounded-xs" style={{ backgroundColor: fallbackColor }} aria-hidden />
        ) : null}
        <div className="min-w-0 flex-1">
          <DialogTitle className="truncate text-base">{name}</DialogTitle>
          <DialogDescription asChild>
            <span className="mt-0.5 flex items-center gap-2">{subtitle}</span>
          </DialogDescription>
        </div>
      </div>
    </DialogHeader>
  );
}

export function SectionTitle({ children }: Readonly<{ children: React.ReactNode }>) {
  return <h3 className="text-muted-foreground mb-4 text-xs font-medium tracking-wide uppercase">{children}</h3>;
}

export function StatusPill({ tone, children }: Readonly<{ tone: "destructive" | "muted"; children: React.ReactNode }>) {
  return (
    <span
      className="rounded-full px-2 py-0.5 text-[10px] font-medium"
      style={{
        backgroundColor: tone === "destructive" ? "var(--destructive)" : "var(--surface-raised)",
        color: tone === "destructive" ? "var(--destructive-foreground)" : "var(--muted-foreground)",
      }}
    >
      {children}
    </span>
  );
}

function meterColor(tone: string | undefined, ratio: number): string {
  if (tone === "armor") return "var(--muted-foreground)";
  if (tone === "food") return "var(--status-warning)";
  if (ratio > 0.6) return "var(--primary)";
  return ratio > 0.3 ? "var(--status-warning)" : "var(--destructive)";
}

export function Meter({
  ratio,
  text,
  tone,
  label,
  icon: Icon,
}: Readonly<{
  ratio: number;
  text: string;
  tone: "health" | "armor" | "food";
  label: string;
  icon: LucideIcon;
}>) {
  const r = Math.max(0, Math.min(1, ratio));
  const color = meterColor(tone, r);
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-xs">
        <span className="text-muted-foreground flex items-center gap-2">
          <Icon className="size-4 shrink-0" aria-hidden />
          {label}
        </span>
        <span className="text-muted-foreground tabular-nums">{text}</span>
      </div>
      <div className="h-2.5 w-full overflow-hidden rounded-full" style={{ backgroundColor: "var(--surface-raised)" }}>
        <div className="h-full rounded-full" style={{ width: `${r * 100}%`, backgroundColor: color }} />
      </div>
    </div>
  );
}

export function VitalsMeters({
  health,
  maxHealth,
  armor,
  foodLevel,
}: Readonly<{
  health?: number;
  maxHealth?: number;
  armor?: number;
  foodLevel?: number;
}>) {
  const t = useTranslations("MapEntityStats");
  const hasHealth = typeof health === "number" && typeof maxHealth === "number" && maxHealth > 0;
  const hasArmor = typeof armor === "number";
  const hasFood = typeof foodLevel === "number";
  if (!hasHealth && !hasArmor && !hasFood) return null;

  return (
    <div className="space-y-3.5">
      {hasHealth ? (
        <Meter
          icon={Heart}
          ratio={health / maxHealth}
          text={`${Math.round(health)} / ${Math.round(maxHealth)}`}
          tone="health"
          label={t("health")}
        />
      ) : null}
      {hasArmor ? (
        <Meter icon={Shield} ratio={armor / 20} text={`${Math.round(armor)} / 20`} tone="armor" label={t("armor")} />
      ) : null}
      {hasFood ? (
        <Meter icon={Drumstick} ratio={foodLevel / 20} text={`${foodLevel} / 20`} tone="food" label={t("hunger")} />
      ) : null}
    </div>
  );
}

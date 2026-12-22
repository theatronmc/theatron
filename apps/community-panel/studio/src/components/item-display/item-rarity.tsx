"use client";

import type { CSSProperties } from "react";
import { Gem } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ItemRarity } from "@apeyron-engineering/shared-types";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { MINECRAFT_COLOR_HEX } from "@/lib/minecraft-colors";

export const RARITY_TIERS: ReadonlyArray<{ value: ItemRarity | ""; label: string; hint: string; color: string }> = [
  { value: "", label: "None", hint: "No tier", color: MINECRAFT_COLOR_HEX.gray },
  { value: "common", label: "Common", hint: "Tier 1", color: MINECRAFT_COLOR_HEX.aqua },
  { value: "uncommon", label: "Uncommon", hint: "Tier 2", color: MINECRAFT_COLOR_HEX.green },
  { value: "rare", label: "Rare", hint: "Tier 3", color: MINECRAFT_COLOR_HEX.gold },
  { value: "epic", label: "Epic", hint: "Tier 4", color: MINECRAFT_COLOR_HEX.light_purple },
];

export function useRarityTierText(): (value: ItemRarity | "") => { label: string; hint: string } {
  const t = useTranslations("ItemRarity");
  return (value) => {
    const key = value === "" ? "none" : value;
    return { label: t(`tiers.${key}.label`), hint: t(`tiers.${key}.hint`) };
  };
}

function rarityTier(value: string | null | undefined) {
  return value ? RARITY_TIERS.find((tier) => tier.value === value) : undefined;
}

export function rarityCardStyle(value: string | null | undefined): CSSProperties | undefined {
  const tier = rarityTier(value);
  if (!tier) return undefined;
  return {
    backgroundImage: `radial-gradient(120% 90% at 0% 0%, color-mix(in oklab, ${tier.color} 26%, transparent), transparent 65%)`,
    boxShadow: `inset 0 0 0 2px color-mix(in oklab, ${tier.color} 55%, transparent)`,
  };
}

export function rarityStageLight(value: string | null | undefined): CSSProperties {
  return {
    backgroundImage: `radial-gradient(ellipse at 50% 90%, color-mix(in oklch, ${rarityTintColor(value)} 28%, transparent), transparent 70%)`,
  };
}

export function rarityTintColor(value: string | null | undefined): string {
  return rarityTier(value)?.color ?? "var(--primary)";
}

export function RarityBadge({
  rarity,
  className,
}: Readonly<{ rarity: string | null | undefined; className?: string }>) {
  const tierText = useRarityTierText();
  const tier = rarityTier(rarity);
  if (!tier) return null;
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold backdrop-blur-md ${className ?? ""}`}
      style={{
        color: tier.color,
        backgroundColor: `color-mix(in oklab, ${tier.color} 16%, transparent)`,
        boxShadow: `inset 0 0 0 1px color-mix(in oklab, ${tier.color} 45%, transparent)`,
      }}
    >
      <Gem className="size-3.5" aria-hidden />
      {tierText(tier.value).label}
    </span>
  );
}

const ANY_RARITY = "all";

export function RaritySelect({
  value,
  onChange,
  className,
}: Readonly<{
  value: ItemRarity | undefined;
  onChange: (rarity: ItemRarity | undefined) => void;
  className?: string;
}>) {
  const t = useTranslations("ItemRarity");
  const tierText = useRarityTierText();
  return (
    <Select
      value={value ?? ANY_RARITY}
      onValueChange={(next) => onChange(next === ANY_RARITY ? undefined : (next as ItemRarity))}
    >
      <SelectTrigger aria-label={t("filterAria")} className={className}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ANY_RARITY}>
          <Gem aria-hidden />
          {t("all")}
        </SelectItem>
        {RARITY_TIERS.filter((tier) => tier.value).map((tier) => (
          <SelectItem key={tier.value} value={tier.value}>
            <Gem style={{ color: tier.color }} aria-hidden />
            <span style={{ color: tier.color }} className="font-semibold">
              {tierText(tier.value).label}
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

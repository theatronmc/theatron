"use client";

import type { ComponentType } from "react";
import { useTranslations } from "next-intl";
import { Footprints, HardHat, Shield, Shirt, Sword } from "lucide-react";
import { MinecraftItemIcon } from "@/components/minecraft/minecraft-item-icon";
import { ItemPicker, useItemCatalogue } from "@/components/minecraft/item-picker";
import { cn } from "@/components/ui/utils";
import type { Equipment, EquipSlot } from "@/features/authoring-kernel/public";

function LegsIcon({ className }: Readonly<{ className?: string }>) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden
    >
      <path d="M6 3h12v5l-1.5 13h-3L12 11l-1.5 10h-3L6 8z" />
    </svg>
  );
}

const SLOT_ICON: Record<EquipSlot, ComponentType<{ className?: string }>> = {
  hand: Sword,
  offhand: Shield,
  head: HardHat,
  chest: Shirt,
  legs: LegsIcon,
  feet: Footprints,
};

const SLOT_FITS: Partial<Record<EquipSlot, (key: string) => boolean>> = {
  head: (k) => k.endsWith("_helmet") || k === "turtle_helmet" || k === "carved_pumpkin",
  chest: (k) => k.endsWith("_chestplate") || k === "elytra",
  legs: (k) => k.endsWith("_leggings"),
  feet: (k) => k.endsWith("_boots"),
};

export function EquipmentHud({
  serverId,
  equipment,
  onChange,
}: Readonly<{
  serverId: string;
  equipment: Equipment;
  onChange: (next: Equipment) => void;
}>) {
  const t = useTranslations("NpcEquipment");
  const { catalogue, byKey } = useItemCatalogue(serverId);

  function Cell({ slot, big, label }: Readonly<{ slot: EquipSlot; big?: boolean; label?: string }>) {
    const rawKey = equipment[slot];
    const selected = rawKey ? (byKey.get(rawKey) ?? null) : null;
    const Icon = SLOT_ICON[slot];
    return (
      <div className="flex flex-col items-center gap-1.5">
        <ItemPicker
          title={t(`slots.${slot}`)}
          catalogue={catalogue}
          value={rawKey}
          fits={SLOT_FITS[slot]}
          onPick={(key) => onChange({ ...equipment, [slot]: key })}
        >
          <button
            type="button"
            title={selected?.label ?? t(`slots.${slot}`)}
            className={cn(
              "glass flex items-center justify-center rounded-full shadow-lg",
              "transition-transform duration-[var(--duration-quick)] ease-[var(--ease-smooth-out)] hover:scale-105",
              big ? "size-[5.5rem]" : "size-14",
              rawKey ? "ring-primary ring-2" : "text-muted-foreground/60",
            )}
          >
            {rawKey ? (
              <MinecraftItemIcon
                itemKey={rawKey}
                textureHash={selected?.textureHash}
                modelHash={selected?.modelHash}
                fallbackItemKey={selected?.material}
                className={big ? "size-11" : "size-7"}
              />
            ) : (
              <Icon className={big ? "size-8" : "size-5"} aria-hidden />
            )}
          </button>
        </ItemPicker>
        <span className="text-muted-foreground text-[10px] font-medium tracking-[0.12em] uppercase">
          {label ?? t(`slots.${slot}`)}
        </span>
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center gap-3">
      <div className="flex items-end gap-10">
        <Cell slot="hand" big label={t("mainHand")} />
        <Cell slot="offhand" big label={t("slots.offhand")} />
      </div>
      <div className="flex items-start gap-3">
        <Cell slot="head" />
        <Cell slot="chest" />
        <Cell slot="legs" />
        <Cell slot="feet" />
      </div>
    </div>
  );
}

"use client";

import { useTranslations } from "next-intl";
import { MinecraftItemIcon } from "@/components/minecraft/minecraft-item-icon";
import { ItemPicker, useItemCatalogue } from "@/components/minecraft/item-picker";
import {
  HOTBAR_SIZE,
  INVENTORY_SIZE,
  inventoryAt,
  setInventorySlot,
  type Inventory,
} from "@/features/authoring-kernel/public";

export function NpcInventoryGrid({
  serverId,
  inventory,
  onChange,
}: Readonly<{
  serverId: string;
  inventory: Inventory;
  onChange: (next: Inventory) => void;
}>) {
  const t = useTranslations("NpcInventory");
  const { catalogue, byKey } = useItemCatalogue(serverId);

  const backpack = Array.from({ length: INVENTORY_SIZE - HOTBAR_SIZE }, (_, i) => i + HOTBAR_SIZE);
  const hotbar = Array.from({ length: HOTBAR_SIZE }, (_, i) => i);

  function Slot({ slot }: Readonly<{ slot: number }>) {
    const entry = inventoryAt(inventory, slot);
    const selected = entry ? (byKey.get(entry.key) ?? null) : null;
    return (
      <ItemPicker
        title={t(slot < HOTBAR_SIZE ? "hotbarSlot" : "backpackSlot", { number: slot + 1 })}
        catalogue={catalogue}
        value={entry?.key ?? null}
        amount={entry?.amount ?? 1}
        onAmount={(n) =>
          entry ? onChange(setInventorySlot(inventory, slot, { key: entry.key, amount: n })) : undefined
        }
        onPick={(key) => onChange(setInventorySlot(inventory, slot, key ? { key, amount: entry?.amount ?? 1 } : null))}
      >
        <button
          type="button"
          title={selected?.label ?? entry?.key ?? t("slot", { number: slot + 1 })}
          className="relative flex size-9 items-center justify-center border-2 border-black/40 bg-(--minecraft-ui-slot) transition-[filter] duration-[var(--duration-quick)] hover:brightness-110"
        >
          {entry ? (
            <>
              <MinecraftItemIcon
                itemKey={entry.key}
                textureHash={selected?.textureHash}
                modelHash={selected?.modelHash}
                fallbackItemKey={selected?.material}
                className="size-6"
              />
              {entry.amount > 1 ? (
                <span className="absolute right-0.5 bottom-0 font-mono text-[9px] leading-none font-semibold text-white [text-shadow:0_1px_0_rgba(0,0,0,0.7)]">
                  {entry.amount}
                </span>
              ) : null}
            </>
          ) : null}
        </button>
      </ItemPicker>
    );
  }

  return (
    <div className="space-y-2">
      <div className="grid w-fit grid-cols-9 gap-1.5 rounded-xs bg-(--minecraft-ui-panel) p-2">
        {backpack.map((slot) => (
          <Slot key={slot} slot={slot} />
        ))}
      </div>
      <div className="grid w-fit grid-cols-9 gap-1.5 rounded-xs bg-(--minecraft-ui-panel) p-2">
        {hotbar.map((slot) => (
          <Slot key={slot} slot={slot} />
        ))}
      </div>
    </div>
  );
}

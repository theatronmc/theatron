import type { CompositionItemRefSummary } from "@apeyron-engineering/shared-types";
import { MINECRAFT_ITEM_KEYS, minecraftItemName } from "@/config/minecraft/minecraft-items";

export interface Pickable {
  key: string;
  label: string;
  textureHash?: string | null;
  textureHashes?: string[];
  modelHash?: string | null;
  material?: string;
  custom: boolean;
}

export function buildItemCatalogue(refs: CompositionItemRefSummary[] | undefined): Pickable[] {
  const byKey = new Map<string, Pickable>();
  for (const key of MINECRAFT_ITEM_KEYS) {
    byKey.set(`minecraft:${key}`, {
      key: `minecraft:${key}`,
      label: minecraftItemName(key),
      custom: false,
    });
  }
  for (const item of refs ?? []) {
    if (item.archived) continue;
    byKey.set(item.key, {
      key: item.key,
      label: item.label,
      textureHash: item.textureHash || null,
      textureHashes: item.textureHashes,
      modelHash: item.modelHash,
      material: item.material,
      custom: true,
    });
  }
  return [...byKey.values()].sort(
    (left, right) => Number(right.custom) - Number(left.custom) || left.label.localeCompare(right.label, "en"),
  );
}

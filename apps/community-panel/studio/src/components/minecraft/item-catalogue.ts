import type { CompositionItemRefSummary } from "@apeyron-engineering/shared-types";
import { MINECRAFT_ITEM_KEYS, minecraftItemName } from "@/config/minecraft/minecraft-items";

export interface Pickable {
  /** Portable item identity written into authoring data. */
  key: string;
  label: string;
  /** Tenant-owned texture asset used for authenticated previews. */
  textureHash?: string | null;
  textureHashes?: string[];
  /** Optional model asset rendered through the shared compact-thumbnail queue. */
  modelHash?: string | null;
  /** Vanilla carrier for fallback rendering and diagnostics. */
  material?: string;
  custom: boolean;
}

export function buildItemCatalogue(
  refs: CompositionItemRefSummary[] | undefined,
): Pickable[] {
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
  // Pickers cap or virtualize the 1,500+ vanilla registry. Custom rows must lead the catalogue,
  // otherwise they sit beyond the initial window and look absent until an exact search is typed.
  return [...byKey.values()].sort(
    (left, right) =>
      Number(right.custom) - Number(left.custom) ||
      left.label.localeCompare(right.label, "en"),
  );
}

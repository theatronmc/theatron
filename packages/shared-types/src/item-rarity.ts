/** An item's `minecraft:rarity`, which both catalogues show as a tier. */
export type ItemRarity = "common" | "uncommon" | "rare" | "epic";

export const ITEM_RARITIES: readonly ItemRarity[] = ["common", "uncommon", "rare", "epic"];

/** The rarity a document's `minecraft:rarity` component names, or `null`. */
export function itemRarityOf(components: Record<string, unknown> | undefined): ItemRarity | null {
  const value = components?.["minecraft:rarity"] as { type?: string; value?: unknown } | undefined;
  const rarity =
    value?.type === "namespaced-key" && typeof value.value === "string" ? value.value.replace(/^minecraft:/, "") : null;
  return rarity && (ITEM_RARITIES as readonly string[]).includes(rarity) ? (rarity as ItemRarity) : null;
}

/**
 * The showcase order of items: the rarer first — a tier above an item without one — then by title, as the store reads them. A
 * bundle of items previews its first; its contents list the same way.
 */
export function rarestFirst(
  a: { rarity: ItemRarity | null; title: string },
  b: { rarity: ItemRarity | null; title: string },
): number {
  const rank = (rarity: ItemRarity | null) => (rarity ? ITEM_RARITIES.indexOf(rarity) : -1);
  return rank(b.rarity) - rank(a.rarity) || a.title.localeCompare(b.title, "en");
}

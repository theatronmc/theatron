import {
  BEDROCK_COVERAGE_LEVELS,
  mergeBedrockCoverage,
  type BedrockCoverage,
} from "@apeyron-engineering/shared-types";
import {
  ITEM_RARITIES,
  type ItemRarity,
  type ProductKind,
  type StoreBundleComponent,
  type StoreItemPreview,
  type StoreProduct,
} from "@apeyron-engineering/store-contract";

/** What a product's artwork is drawn from: a shelf product, or one inside a bundle. */
export type ArtworkSource = Pick<StoreProduct, "kind" | "payload" | "coverUrl" | "skins" | "item" | "items">;

/** What a product looks like on its card, in its details and in a bundle's contents. */
export type ProductArtwork =
  | { kind: "skin"; skinKey: string; count?: number }
  | { kind: "item"; preview: StoreItemPreview; count?: number }
  | { kind: "cover"; url: string }
  | { kind: "icon"; productKind: ProductKind };

function payloadField(product: Pick<StoreProduct, "payload">, field: string): unknown {
  return typeof product.payload === "object" && product.payload !== null
    ? (product.payload as Record<string, unknown>)[field]
    : undefined;
}

/**
 * The one artwork rule, in order: a skin (sold alone, or a skin bundle's cover), an official item's
 * flat render, the product's Cover, an item bundle's rarest item (a bundle's Cover speaks for all it
 * holds, so only without one), and the kind's icon.
 */
export function productArtwork(product: ArtworkSource): ProductArtwork {
  const skinKey = product.skins?.coverKey ?? (product.kind === "skin" ? payloadField(product, "skinKey") : undefined);
  if (typeof skinKey === "string") {
    return { kind: "skin", skinKey, ...(product.skins ? { count: product.skins.count } : {}) };
  }
  if (product.item?.imageUrl) return { kind: "item", preview: product.item };
  if (product.coverUrl) return { kind: "cover", url: product.coverUrl };
  const rarest = product.items?.cover;
  if (rarest?.imageUrl) return { kind: "item", preview: rarest, count: product.items!.count };
  return { kind: "icon", productKind: product.kind };
}

function isCoverage(value: unknown): value is BedrockCoverage {
  if (typeof value !== "object" || value === null) return false;
  const { level, reasons } = value as Partial<BedrockCoverage>;
  return BEDROCK_COVERAGE_LEVELS.includes(level!) && Array.isArray(reasons);
}

/** An item's Bedrock Coverage, or a bundle's once every item in it was measured. */
export function productBedrockCoverage(product: Pick<StoreProduct, "item" | "components">): BedrockCoverage | null {
  if (product.item) return isCoverage(product.item.bedrockCoverage) ? product.item.bedrockCoverage : null;
  const items = product.components.filter((component) => component.kind === "item");
  const coverages = items.map((component) => component.item?.bedrockCoverage).filter(isCoverage);
  return items.length && coverages.length === items.length ? mergeBedrockCoverage(coverages) : null;
}

const rarityRank = (rarity: ItemRarity | null | undefined) => (rarity ? ITEM_RARITIES.indexOf(rarity) : -1);

/** Skins first (a skin, then a skin bundle), then items, then everything else. */
function slideRank(component: StoreBundleComponent): number {
  if (component.kind === "skin") return 0;
  if (component.skins) return 1;
  if (component.kind === "item") return 2;
  if (component.items) return 3;
  return 4;
}

/** A bundle's contents in the order its details show them: by group, rarer items first, then by title. */
export function bundleSlides(components: readonly StoreBundleComponent[]): StoreBundleComponent[] {
  return [...components].sort(
    (a, b) =>
      slideRank(a) - slideRank(b) ||
      rarityRank(b.item?.rarity) - rarityRank(a.item?.rarity) ||
      a.title.localeCompare(b.title, "en"),
  );
}

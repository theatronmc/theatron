import {
  BEDROCK_COVERAGE_LEVELS,
  mergeBedrockCoverage,
  rarestFirst,
  type BedrockCoverage,
} from "@apeyron-engineering/shared-types";
import type {
  ProductKind,
  StoreBundleComponent,
  StoreItemPreview,
  StoreProduct,
  StoreSkinPreview,
} from "@apeyron-engineering/store-contract";

/** What a product's artwork is drawn from: a shelf product, or one inside a bundle. */
export type ArtworkSource = Pick<StoreProduct, "kind" | "coverUrl" | "skin" | "skins" | "item" | "items">;

/** What a product looks like on its card, in its details and in a bundle's contents. */
export type ProductArtwork =
  | { kind: "skin"; skin: StoreSkinPreview; count?: number }
  | { kind: "item"; preview: StoreItemPreview; count?: number }
  | { kind: "cover"; url: string }
  | { kind: "icon"; productKind: ProductKind };

/**
 * The one artwork rule, in order: a skin (sold alone, or a skin bundle's cover), an official item's
 * flat render, the product's Cover, an item bundle's rarest item (a bundle's Cover speaks for all it
 * holds, so only without one), and the kind's icon.
 */
export function productArtwork(product: ArtworkSource): ProductArtwork {
  if (product.skins) return { kind: "skin", skin: product.skins.cover, count: product.skins.count };
  if (product.skin) return { kind: "skin", skin: product.skin };
  if (product.item?.imageUrl) return { kind: "item", preview: product.item };
  if (product.coverUrl) return { kind: "cover", url: product.coverUrl };
  const bundle = product.items;
  if (bundle?.cover?.imageUrl) return { kind: "item", preview: bundle.cover, count: bundle.count };
  return { kind: "icon", productKind: product.kind };
}

function isCoverage(value: unknown): value is BedrockCoverage {
  if (typeof value !== "object" || value === null) return false;
  const { level, reasons } = value as Partial<BedrockCoverage>;
  return level !== undefined && BEDROCK_COVERAGE_LEVELS.includes(level) && Array.isArray(reasons);
}

/** An item's Bedrock Coverage, or a bundle's once every item in it was measured. */
export function productBedrockCoverage(product: Pick<StoreProduct, "item" | "components">): BedrockCoverage | null {
  if (product.item) return isCoverage(product.item.bedrockCoverage) ? product.item.bedrockCoverage : null;
  const items = product.components.filter((component) => component.kind === "item");
  const coverages = items.map((component) => component.item?.bedrockCoverage).filter(isCoverage);
  return items.length && coverages.length === items.length ? mergeBedrockCoverage(coverages) : null;
}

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
  const shown = (component: StoreBundleComponent) => ({
    rarity: component.item?.rarity ?? null,
    title: component.title,
  });
  return [...components].sort((a, b) => slideRank(a) - slideRank(b) || rarestFirst(shown(a), shown(b)));
}

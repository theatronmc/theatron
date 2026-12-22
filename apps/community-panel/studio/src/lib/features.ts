import { productFeatureStage, type ProductFeature } from "@apeyron-engineering/product-features";
import { env } from "@/config/env";

export type FeatureKey = Extract<ProductFeature, "items" | "economy" | "flow" | "scenarios">;

/** True when a feature is not yet available and must be presented as "coming soon". */
export function isComingSoon(key: FeatureKey): boolean {
  return productFeatureStage(key) === "coming-soon";
}

/**
 * Maps a server-workspace section `segment` to its feature key, for the sections that are
 * gated. A segment absent here is not a gated feature.
 */
const SEGMENT_TO_FEATURE: Record<string, FeatureKey> = {
  "studio/items": "items",
  "studio/economy": "economy",
  "studio/flow": "flow",
};

/** The feature a server section gates, or `undefined` when the section is not gated. */
export function featureForSegment(segment: string): FeatureKey | undefined {
  return SEGMENT_TO_FEATURE[segment];
}

/** True when a server section's segment names a coming-soon feature. */
export function isSegmentComingSoon(segment: string): boolean {
  const key = featureForSegment(segment);
  return key !== undefined && isComingSoon(key);
}

/**
 * Browser verification only; production keeps the unreleased catalog gated.
 *
 * @public
 */
export const ITEM_CATALOG_PREVIEW = env.NODE_ENV === "development" && env.E2E_ITEM_CATALOG;

/**
 * Resolves only legacy server-workspace routes that are still explicitly gated.
 *
 * @public
 */
export function comingSoonFeatureForServerPath(pathname: string): FeatureKey | null {
  const rest = pathname.match(/^\/workspace\/servers\/[^/]+\/(.+)$/)?.[1];
  if (!rest) return null;
  let key: FeatureKey | undefined;
  if (rest === "economy") key = "economy";
  else if (rest === "items" && !ITEM_CATALOG_PREVIEW) key = "items";
  else if (rest === "flow") key = "flow";
  return key && isComingSoon(key) ? key : null;
}

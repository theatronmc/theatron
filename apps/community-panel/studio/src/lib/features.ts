import { productFeatureStage, type ProductFeature } from "@apeyron-engineering/product-features";
import { env } from "@/config/env";

export type FeatureKey = Extract<ProductFeature, "items" | "economy" | "flow" | "scenarios">;

export function isComingSoon(key: FeatureKey): boolean {
  return productFeatureStage(key) === "coming-soon";
}

const SEGMENT_TO_FEATURE: Record<string, FeatureKey> = {
  "studio/items": "items",
  "studio/economy": "economy",
  "studio/flow": "flow",
};

export function featureForSegment(segment: string): FeatureKey | undefined {
  return SEGMENT_TO_FEATURE[segment];
}

export function isSegmentComingSoon(segment: string): boolean {
  const key = featureForSegment(segment);
  return key !== undefined && isComingSoon(key);
}

/** @public */
export const ITEM_CATALOG_PREVIEW = env.NODE_ENV === "development" && env.E2E_ITEM_CATALOG;

/** @public */
export function comingSoonFeatureForServerPath(pathname: string): FeatureKey | null {
  const rest = /^\/workspace\/servers\/[^/]+\/(.+)$/.exec(pathname)?.[1];
  if (!rest) return null;
  let key: FeatureKey | undefined;
  if (rest === "economy") key = "economy";
  else if (rest === "items" && !ITEM_CATALOG_PREVIEW) key = "items";
  else if (rest === "flow") key = "flow";
  return key && isComingSoon(key) ? key : null;
}

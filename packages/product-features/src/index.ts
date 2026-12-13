import { createRegistry, type ProductFeatureStage } from "./registry";

export type { ProductFeatureStage } from "./registry";

export const PRODUCT_FEATURES = {
  chapterLibrary: { stage: "hidden" },
  items: { stage: "released" },
  economy: { stage: "coming-soon" },
  flow: { stage: "released" },
  scenarios: { stage: "coming-soon" },
  intentConsole: { stage: "preview" },
  pluginManager: { stage: "preview" },
  worldMap: { stage: "preview" },
  quests: { stage: "preview" },
} as const satisfies Record<string, { stage: ProductFeatureStage }>;

export type ProductFeature = keyof typeof PRODUCT_FEATURES;

export const {
  stage: productFeatureStage,
  available: isProductFeatureAvailable,
  visible: isProductFeatureVisible,
  overrideForTests: overrideProductFeaturesForTests,
} = createRegistry(PRODUCT_FEATURES);

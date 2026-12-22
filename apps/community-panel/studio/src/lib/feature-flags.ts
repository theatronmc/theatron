import { isProductFeatureAvailable } from "@apeyron-engineering/product-features";
import { env } from "@/config/env";

export const featureFlags = {
  intentConsole: isProductFeatureAvailable("intentConsole", { preview: env.FEATURE_INTENT_CONSOLE }),

  pluginManager: isProductFeatureAvailable("pluginManager", { preview: env.FEATURE_PLUGIN_MANAGER }),

  worldMap: isProductFeatureAvailable("worldMap", { preview: env.FEATURE_WORLD_MAP }),

  quests: isProductFeatureAvailable("quests", { preview: env.FEATURE_QUESTS }),
} as const;

export type FeatureFlag = keyof typeof featureFlags;

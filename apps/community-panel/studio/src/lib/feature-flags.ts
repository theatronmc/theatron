/**
 * FEATURE FLAGS — the seam that lets a screen exist before its engine does.
 *
 * The UI rebuild builds three surfaces against contracts that have no transport yet: the
 * Intent console (`modules/intent` is Track B1 and there is no engine→plugin channel at all),
 * the plugin manager, and the quest editor. The prompt's §2.1 is explicit about the shape
 * this has to take — a screen built against a documented contract, **behind a flag**, with an
 * empty state that says the capability is not connected. Never a fake terminal that pretends.
 *
 * A flag here is therefore not a rollout tool. It is the difference between "we are building
 * towards this and you can see the shape" and "this works", and it defaults to OFF so that
 * distinction cannot be lost by accident.
 *
 * The values come from `@/config/env`, which explains why each one is read by name.
 */

import { isProductFeatureAvailable } from "@apeyron-engineering/product-features";
import { env } from "@/config/env";

export const featureFlags = {
  /**
   * §9.2 — the Intent console. Gated because there is no dispatch channel: with the flag on,
   * the screen renders its palette from the local catalog and disables dispatch behind an
   * honest banner. It never invents a response.
   */
  intentConsole: isProductFeatureAvailable("intentConsole", { preview: env.FEATURE_INTENT_CONSOLE }),

  /** §9.3 — the plugin manager. Needs the same missing channel to report real state. */
  pluginManager: isProductFeatureAvailable("pluginManager", { preview: env.FEATURE_PLUGIN_MANAGER }),

  /**
   * §11 — the world map. Stage 1 (authored regions over typed coordinates) needs no engine
   * work at all, so this flag exists to stage the ROLLOUT rather than to hide a lie, and it
   * is expected to be retired once the editor lands.
   */
  worldMap: isProductFeatureAvailable("worldMap", { preview: env.FEATURE_WORLD_MAP }),

  quests: isProductFeatureAvailable("quests", { preview: env.FEATURE_QUESTS }),
} as const;

export type FeatureFlag = keyof typeof featureFlags;

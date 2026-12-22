import { z } from "zod";
import type { ModuleSpec } from "engine/modules/authoring/modules/module.ts";

/**
 * PLAYER — modules that change what happens TO a player while they are in the region: effects,
 * flight, game mode, healing, hazards. Intent only (ADR-0017); a `player`/`effects` capability
 * applies it.
 */
export const playerModules: ModuleSpec[] = [
  {
    type: "potion-effects",
    label: "Potion effect",
    hint: "Applies an effect while the player is in the area",
    category: "player",
    schemaVersion: 1,
    requiredCapabilities: ["effects"],
    targets: ["region"],
    schema: z.object({
      effect: z
        .enum([
          "speed",
          "jump_boost",
          "night_vision",
          "water_breathing",
          "fire_resistance",
          "regeneration",
          "strength",
          "resistance",
          "haste",
          "invisibility",
        ])
        .default("night_vision"),
      amplifier: z.number().int().min(0).max(4).default(0),
    }),
  },
  {
    type: "allow-flight",
    label: "Flight",
    hint: "Allows flying inside the area",
    category: "player",
    schemaVersion: 1,
    requiredCapabilities: ["player"],
    targets: ["region"],
    // Presence is the setting: removing the module disables flight.
    schema: z.object({}),
  },
];

import { z } from "zod";
import type { ModuleSpec } from "engine/modules/authoring/modules/module.ts";

/**
 * AMBIENCE — modules that set the mood without changing the rules: particles and ambient sound.
 * Cosmetic, but they are what makes a place feel authored. Intent only (ADR-0017).
 */
export const ambienceModules: ModuleSpec[] = [
  {
    type: "ambient-particles",
    label: "Particles",
    hint: "Particle effects around players in the Region",
    category: "ambience",
    schemaVersion: 1,
    requiredCapabilities: ["particles"],
    targets: ["region"],
    schema: z.object({
      particle: z.enum(["flame", "smoke", "heart", "portal", "crit", "note", "spell", "cloud"]).default("cloud"),
      density: z.number().int().min(1).max(100).default(20),
    }),
  },
  {
    type: "ambient-sound",
    label: "Ambient sound",
    hint: "An atmospheric sound that repeats in the area",
    category: "ambience",
    schemaVersion: 1,
    requiredCapabilities: ["sound"],
    targets: ["region"],
    schema: z.object({
      sound: z.enum(["cave", "water", "fire", "birds", "wind", "music_box"]).default("wind"),
      volume: z.number().int().min(0).max(100).default(50),
      intervalSeconds: z.number().int().min(1).max(600).default(30),
    }),
  },
];

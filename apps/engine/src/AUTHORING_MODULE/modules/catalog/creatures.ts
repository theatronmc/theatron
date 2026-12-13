import { z } from "zod";
import type { ModuleSpec } from "../module.ts";

/**
 * CREATURES — modules that put living things in a region.
 *
 * `population` (NPCs) lives in its own file as the first, documented module; the rest of the
 * living world is here. Every config names INTENT — a mob type, a count, a cadence — never how
 * a server spawns or paths it (ADR-0017), so a region stays portable to any target whose `mob`
 * capability can run it.
 */
export const creatureModules: ModuleSpec[] = [
  {
    type: "mob-spawner",
    label: "Mob spawner",
    hint: "Spawns monsters in the area at intervals, up to a cap",
    category: "creatures",
    schemaVersion: 1,
    requiredCapabilities: ["mob"],
    targets: ["region"],
    schema: z.object({
      mob: z
        .enum([
          "zombie",
          "skeleton",
          "spider",
          "creeper",
          "enderman",
          "witch",
          "slime",
          "blaze",
          "piglin",
        ])
        .default("zombie"),
      maxAlive: z.number().int().min(1).max(200).default(10),
      spawnIntervalSeconds: z.number().int().min(1).max(600).default(30),
      onlyAtNight: z.boolean().default(false),
      despawnOnExit: z.boolean().default(true),
    }),
  },
  {
    type: "animal-population",
    label: "Animals",
    hint: "Fills the area with peaceful grazing animals",
    category: "creatures",
    schemaVersion: 1,
    requiredCapabilities: ["mob"],
    targets: ["region"],
    schema: z.object({
      animal: z
        .enum(["cow", "sheep", "pig", "chicken", "horse", "wolf", "cat", "rabbit", "fox", "bee"])
        .default("cow"),
      count: z.number().int().min(1).max(100).default(8),
      canBreed: z.boolean().default(false),
      roams: z.boolean().default(true),
      despawnOnExit: z.boolean().default(true),
    }),
  },
  {
    type: "boss-encounter",
    label: "Boss",
    hint: "A boss with a health bar and a reward when defeated",
    category: "creatures",
    schemaVersion: 1,
    requiredCapabilities: ["mob", "boss"],
    targets: ["region"],
    schema: z.object({
      boss: z
        .enum(["custom", "ender_dragon", "wither", "elder_guardian", "warden"])
        .default("custom"),
      healthMultiplier: z.number().min(0.1).max(100).default(1),
      showBossBar: z.boolean().default(true),
      /** The `key` of the reward given on defeat, or null. */
      rewardKey: z.string().max(120).nullable().default(null),
    }),
  },
];

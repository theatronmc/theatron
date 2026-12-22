import { z } from "zod";
import type { ModuleSpec } from "engine/modules/authoring/modules/module.ts";

/**
 * GAMEPLAY — modules that make a region part of a game: checkpoints, rewards, mob waves,
 * capture points. Rewards and objectives reference other content by `key` (ADR-0014).
 */
export const gameplayModules: ModuleSpec[] = [
  {
    type: "checkpoint",
    label: "Checkpoint",
    hint: "Sets the respawn point for anyone who enters",
    category: "gameplay",
    schemaVersion: 2,
    requiredCapabilities: ["player"],
    targets: ["region"],
    schema: z.object({
      message: z.string().max(240).nullable().default(null),
    }),
  },
  {
    type: "wave-spawner",
    label: "Mob waves",
    hint: "Successive waves of monsters, like a wave arena",
    category: "gameplay",
    schemaVersion: 1,
    requiredCapabilities: ["mob"],
    targets: ["region"],
    schema: z.object({
      mob: z.enum(["zombie", "skeleton", "spider", "mixed"]).default("mixed"),
      waves: z.number().int().min(1).max(50).default(5),
      perWave: z.number().int().min(1).max(50).default(5),
      delaySeconds: z.number().int().min(1).max(300).default(20),
    }),
  },
  {
    type: "capture-point",
    label: "Capture point",
    hint: "An area you capture by staying inside it",
    category: "gameplay",
    schemaVersion: 1,
    requiredCapabilities: ["gameplay"],
    targets: ["region"],
    schema: z.object({
      captureSeconds: z.number().int().min(1).max(600).default(30),
      teams: z.number().int().min(1).max(8).default(2),
    }),
  },
];

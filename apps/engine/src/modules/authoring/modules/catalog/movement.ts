import { z } from "zod";
import type { ModuleSpec } from "engine/modules/authoring/modules/module.ts";

/**
 * MOVEMENT — modules that move players as a persistent Region capability.
 */
export const movementModules: ModuleSpec[] = [
  {
    type: "launch-pad",
    label: "Launch on entry",
    hint: "Launches the player when they enter the Region",
    category: "movement",
    schemaVersion: 2,
    requiredCapabilities: ["player"],
    targets: ["region"],
    schema: z.object({
      strength: z.number().int().min(1).max(10).default(2),
      direction: z.enum(["up", "forward", "backward"]).default("up"),
    }),
  },
];

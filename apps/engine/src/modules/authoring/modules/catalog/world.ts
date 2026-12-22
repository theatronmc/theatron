import { z } from "zod";
import type { ModuleSpec } from "engine/modules/authoring/modules/module.ts";

export const worldModules: ModuleSpec[] = [
  {
    type: "paste-structure",
    label: "Paste structure",
    hint: "Pastes a saved structure at a point in the area",
    category: "world",
    schemaVersion: 1,
    requiredCapabilities: ["world", "paste"],
    targets: ["region"],
    schema: z.object({
      structureKey: z.string().max(120).nullable().default(null),
      anchorX: z.number().int().default(0),
      anchorY: z.number().int().default(0),
      anchorZ: z.number().int().default(0),
      replaceExisting: z.boolean().default(false),
    }),
  },
  {
    type: "block-regeneration",
    label: "Block regeneration",
    hint: "Restores broken blocks after a while",
    category: "world",
    schemaVersion: 1,
    requiredCapabilities: ["world"],
    targets: ["region"],
    schema: z.object({
      enabled: z.boolean().default(true),
      delaySeconds: z.number().int().min(1).max(3600).default(30),
    }),
  },
];

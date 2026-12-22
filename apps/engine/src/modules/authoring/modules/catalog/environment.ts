import { z } from "zod";
import type { ModuleSpec } from "engine/modules/authoring/modules/module.ts";

/**
 * ENVIRONMENT — modules that bend the world itself inside a region: weather, time, spawning
 * rules, chunk loading. Intent only (ADR-0017); a `world` capability on the target applies it.
 */
export const environmentModules: ModuleSpec[] = [
  {
    type: "keep-chunks-loaded",
    label: "Keep chunks loaded",
    hint: "Keeps the area active even with no players around",
    category: "environment",
    schemaVersion: 1,
    requiredCapabilities: ["world"],
    targets: ["region"],
    // Presence is the setting: removing the module releases the region's chunks.
    schema: z.object({}),
  },
];

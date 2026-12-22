import { z } from "zod";
import type { ModuleSpec } from "engine/modules/authoring/modules/module.ts";

export const environmentModules: ModuleSpec[] = [
  {
    type: "keep-chunks-loaded",
    label: "Keep chunks loaded",
    hint: "Keeps the area active even with no players around",
    category: "environment",
    schemaVersion: 1,
    requiredCapabilities: ["world"],
    targets: ["region"],
    schema: z.object({}),
  },
];

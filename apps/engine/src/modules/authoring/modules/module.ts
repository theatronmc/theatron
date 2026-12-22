import type { z } from "zod";
import type { ModuleTarget, ModuleCategory } from "@apeyron-engineering/shared-types";

export interface ModuleSpec {
  type: string;
  label: string;
  hint: string;
  category: ModuleCategory;
  schemaVersion: number;
  schema: z.ZodType;
  authoredSchema?: z.ZodObject;
  requiredCapabilities: string[];
  targets: ModuleTarget[];
}

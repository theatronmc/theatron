import { z } from "zod";
import type { ContentKindSpec } from "engine/modules/authoring/schemas/content-kind.ts";

export const itemDefinitionKind: ContentKindSpec = {
  kind: "item",
  label: "Item",
  hint: "Current definition of a Custom Item in the tenant library",
  schemaVersion: 1,
  allowedOwners: ["definition"],
  requiredCapabilities: [],
  schema: z.record(z.string(), z.unknown()).default({}),
};

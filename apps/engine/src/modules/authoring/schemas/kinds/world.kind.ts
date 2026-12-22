import { z } from "zod";
import { CONTENT_KIND } from "@apeyron-engineering/shared-types";
import type { ContentKindSpec } from "engine/modules/authoring/schemas/content-kind.ts";

export const worldKind: ContentKindSpec = {
  kind: CONTENT_KIND.WORLD,
  label: "World",
  hint: "A structure to paste into the world: the schematic and where to anchor it",
  schemaVersion: 1,
  requiredCapabilities: ["world"],
  usesAsset: true,
  schema: z.object({
    assetHash: z.string().regex(/^[0-9a-f]{64}$/, "a lowercase hexadecimal SHA-256 hash"),
    anchor: z
      .object({
        x: z.number().int(),
        y: z.number().int(),
        z: z.number().int(),
      })
      .default({ x: 0, y: 0, z: 0 }),
    replaceExisting: z.boolean().default(false),
  }),
};

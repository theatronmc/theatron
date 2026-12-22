import { z } from "zod";
import { WORLD_POINT_CAPABILITIES } from "@apeyron-engineering/shared-types";
import type { ContentKindSpec } from "engine/modules/authoring/schemas/content-kind.ts";
import { scopedFlowSchema } from "engine/modules/authoring/schemas/scoped-flow.schema.ts";

export const worldPointKind: ContentKindSpec = {
  kind: "world-point",
  label: "Map point",
  hint: "Spawn, point of interest or marker linked to the server map",
  schemaVersion: 1,
  requiredCapabilities: [...WORLD_POINT_CAPABILITIES],
  schema: z
    .object({
      key: z.string().min(1).max(129),
      kind: z.enum(["spawn", "poi"]),
      label: z.string().min(1).max(160),
      world: z.string().min(1).max(120).default("world"),
      x: z.number().int(),
      z: z.number().int(),
      y: z.number().int().nullable().default(null),
      config: z.record(z.string(), z.unknown()).default({}),
      flow: scopedFlowSchema.optional(),
    })
    .strict(),
};

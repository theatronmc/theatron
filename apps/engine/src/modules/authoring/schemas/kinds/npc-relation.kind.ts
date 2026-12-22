import { z } from "zod";
import { CONTENT_KIND } from "@apeyron-engineering/shared-types";
import type { ContentKindSpec } from "engine/modules/authoring/schemas/content-kind.ts";

export const npcRelationKind: ContentKindSpec = {
  kind: CONTENT_KIND.NPC_RELATION,
  label: "NPC relation",
  hint: "A portable link between two NPCs in the scenario",
  schemaVersion: 1,
  requiredCapabilities: [],
  schema: z
    .object({
      sourceKey: z.string().regex(/^[a-z0-9][a-z0-9_.-]{0,31}:[a-z0-9][a-z0-9_./-]{0,95}$/),
      targetKey: z.string().regex(/^[a-z0-9][a-z0-9_.-]{0,31}:[a-z0-9][a-z0-9_./-]{0,95}$/),
      type: z.string().min(1).max(60),
      description: z.string().max(2000),
      isBidirectional: z.boolean().default(false),
    })
    .strict(),
};

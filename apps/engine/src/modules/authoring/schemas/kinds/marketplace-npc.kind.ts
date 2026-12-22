import { z } from "zod";
import { CONTENT_KIND } from "@apeyron-engineering/shared-types";
import type { ContentKindSpec } from "engine/modules/authoring/schemas/content-kind.ts";

export const marketplaceNpcKind: ContentKindSpec = {
  kind: CONTENT_KIND.MARKETPLACE_NPC,
  label: "Market stall",
  hint: "A portable vendor NPC with a category and a price list expressed without server ids",
  schemaVersion: 1,
  requiredCapabilities: ["npc", "marketplace"],
  schema: z
    .object({
      name: z.string().min(1).max(120),
      skinUrl: z.string().max(512),
      category: z.string().min(1).max(32),
      items: z
        .array(
          z
            .object({
              itemKey: z.string().min(1).max(160),
              itemName: z.string().min(1).max(160),
              coinName: z.string().min(1).max(120),
              price: z.number().min(0),
            })
            .strict(),
        )
        .default([]),
    })
    .strict(),
};

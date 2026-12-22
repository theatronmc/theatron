import { z } from "zod";
import { CONTENT_KIND } from "@apeyron-engineering/shared-types";
import { validateExtensionGrammar } from "@apeyron-engineering/shared-types/extensions";
import type { ContentKindSpec } from "engine/modules/authoring/schemas/content-kind.ts";

export const flowGraphKind: ContentKindSpec = {
  kind: CONTENT_KIND.FLOW_GRAPH,
  label: "Flow Graph",
  hint: "Game rules built on the server's extension contracts",
  schemaVersion: 1,
  allowedOwners: ["component"],
  requiredCapabilities: [],
  schema: z
    .object({
      schemaVersion: z.literal(1),
      graph: z.record(z.string(), z.unknown()),
    })
    .strict()
    .superRefine((body, context) => {
      // Generated standard is authoritative. Saving a draft does not claim it can execute.
      for (const issue of validateExtensionGrammar(body.graph, "graph"))
        context.addIssue({ code: "custom", path: ["graph", issue.path], message: issue.message });
    }),
};

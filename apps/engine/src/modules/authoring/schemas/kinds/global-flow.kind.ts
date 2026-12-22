import { z } from "zod";
import { CONTENT_KIND } from "@apeyron-engineering/shared-types";
import type { ContentKindSpec } from "engine/modules/authoring/schemas/content-kind.ts";

export const globalFlowKind: ContentKindSpec = {
  kind: CONTENT_KIND.GLOBAL_FLOW,
  label: "Global flow",
  hint: "The server's global flow, saved as a Composition component",
  schemaVersion: 1,
  requiredCapabilities: [],
  schema: z.record(z.string(), z.unknown()).default({}),
};

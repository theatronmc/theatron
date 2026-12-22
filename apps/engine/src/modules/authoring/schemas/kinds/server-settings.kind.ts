import { z } from "zod";
import { CONTENT_KIND } from "@apeyron-engineering/shared-types";
import type { ContentKindSpec } from "engine/modules/authoring/schemas/content-kind.ts";

export const serverSettingsKind: ContentKindSpec = {
  kind: CONTENT_KIND.SERVER_SETTINGS,
  label: "Server settings",
  hint: "Server-owned settings saved outside the large world JSON",
  schemaVersion: 1,
  requiredCapabilities: [],
  schema: z.record(z.string(), z.unknown()).default({}),
};

import { z } from "zod";
import { CONTENT_KIND } from "@apeyron-engineering/shared-types";
import type { ContentKindSpec } from "engine/modules/authoring/schemas/content-kind.ts";

const schema = z
  .object({
    type: z.enum(["boolean", "integer", "decimal"]),
    scope: z.enum(["player", "server"]),
    publicAlias: z.string().regex(/^[a-z][a-z0-9_]{0,63}$/),
    papiToken: z.string().regex(/^%[^%\r\n]{1,126}%$/),
  })
  .strict();

export const externalValueKind: ContentKindSpec = {
  kind: CONTENT_KIND.EXTERNAL_VALUE,
  label: "External value",
  hint: "Read-only semantic value resolved by a local binding",
  schemaVersion: 1,
  requiredCapabilities: ["story-state"],
  allowedOwners: ["component"],
  schema,
};

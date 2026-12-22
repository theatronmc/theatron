import { z } from "zod";
import { isServerResourcePackArchive, PUBLICATION_SCOPE } from "@apeyron-engineering/shared-types";
import type { ContentKindSpec } from "engine/modules/authoring/schemas/content-kind.ts";

export const resourcePackKind: ContentKindSpec = {
  kind: "resource-pack",
  label: "Resource pack",
  hint: "The server's base ZIP pack, publishable separately",
  schemaVersion: 1,
  allowedOwners: ["component"],
  publicationScope: PUBLICATION_SCOPE.RESOURCE_PACK,
  requiredCapabilities: [],
  schema: z
    .object({
      archive: z.unknown().refine((value) => value === null || isServerResourcePackArchive(value), {
        message: "The resource pack must identify a valid ZIP archive.",
      }),
    })
    .strict(),
};

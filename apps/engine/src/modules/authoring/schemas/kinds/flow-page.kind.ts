import { z } from "zod";
import {
  CONTENT_KIND,
  FLOW_BOOK_CANVAS_LIMITS,
  validateCompositionPage,
  type BookPageBody,
} from "@apeyron-engineering/shared-types";
import type { ContentKindSpec } from "engine/modules/authoring/schemas/content-kind.ts";

const coordinate = z.number().finite().min(-FLOW_BOOK_CANVAS_LIMITS.coordinate).max(FLOW_BOOK_CANVAS_LIMITS.coordinate);
const identity = z.string().trim().min(1).max(128);
const schema = z
  .object({
    schemaVersion: z.literal(1),
    pageId: z.string().uuid(),
    nodes: z
      .array(
        z
          .object({
            id: identity,
            nodeType: identity,
            config: z.record(z.string(), z.unknown()),
            authoringMetadata: z
              .object({ expandedObjective: z.object({ questNodeId: identity, objectiveNodeId: identity }).strict() })
              .strict()
              .optional(),
            x: coordinate,
            y: coordinate,
          })
          .strict(),
      )
      .max(FLOW_BOOK_CANVAS_LIMITS.nodes),
    edges: z
      .array(
        z
          .object({
            id: identity,
            source: identity,
            // Implicit ports remain only until the explicit stored-page conversion.
            sourcePort: identity.optional(),
            target: identity,
            targetPort: identity.optional(),
            waitSeconds: z.number().finite().optional(),
          })
          .strict(),
      )
      .max(FLOW_BOOK_CANVAS_LIMITS.edges),
    viewport: z
      .object({
        x: coordinate,
        y: coordinate,
        zoom: z.number().finite().min(FLOW_BOOK_CANVAS_LIMITS.minZoom).max(FLOW_BOOK_CANVAS_LIMITS.maxZoom),
      })
      .strict(),
  })
  .strict()
  .superRefine((page, context) => {
    for (const issue of pageIssues(page)) {
      context.addIssue({
        code: "custom",
        path: issue.path.split("."),
        message: issue.message,
        // The graph's own code survives zod, so a refusal can say which rule it broke.
        params: { code: issue.code },
      });
    }
  });

function pageIssues(page: BookPageBody): Array<{ path: string; message: string; code: string }> {
  return validateCompositionPage(page);
}

export const flowPageKind: ContentKindSpec = {
  kind: CONTENT_KIND.FLOW_PAGE,
  label: "Flow Page",
  hint: "Free-form, independent Flow Book canvas",
  schemaVersion: 1,
  requiredCapabilities: [],
  allowedOwners: ["component"],
  schema,
};

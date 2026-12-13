import { z } from "zod";
import { canonicalPolygon, polygonIssue } from "./region-geometry.ts";

/** The one authored Region geometry schema, also used before extension freezing. */
export const regionSpatialSchema = z.object({
  world: z.string().min(1).max(120).default("world"),
  shape: z
    .object({
      vertices: z
        .array(
          z
            .object({
              x: z.number().int().min(-2147483648).max(2147483647),
              z: z.number().int().min(-2147483648).max(2147483647),
            })
            .passthrough(),
        )
        .min(3)
        .max(64)
        .overwrite(canonicalPolygon),
      yMin: z.null().default(null),
      yMax: z.null().default(null),
    })
    .passthrough()
    .superRefine((shape, context) => {
      const issue = polygonIssue(shape.vertices);
      if (issue)
        context.addIssue({
          code: "custom",
          path: ["vertices"],
          message: issue,
        });
    })
    .default({
      vertices: [
        { x: 0, z: 0 },
        { x: 16, z: 0 },
        { x: 16, z: 16 },
        { x: 0, z: 16 },
      ],
      yMin: null,
      yMax: null,
    }),
});

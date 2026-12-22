import { z } from "zod";

export const scopedFlowSchema = z
  .object({
    schemaVersion: z.literal(1),
    nodes: z.array(
      z
        .object({
          id: z.string().min(1),
          nodeType: z.string().min(1),
          config: z.record(z.string(), z.unknown()).default({}),
          x: z.number(),
          y: z.number(),
          start: z.boolean().optional(),
          deletable: z.boolean().optional(),
        })
        .loose(),
    ),
    edges: z.array(
      z
        .object({
          id: z.string().min(1),
          source: z.string().min(1),
          target: z.string().min(1),
          sourcePort: z.string().min(1).optional(),
          targetPort: z.string().min(1).optional(),
        })
        .loose(),
    ),
  })
  .strict();

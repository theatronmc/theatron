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
          x: z.number().finite(),
          y: z.number().finite(),
          start: z.boolean().optional(),
          deletable: z.boolean().optional(),
        })
        .passthrough(),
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
        .passthrough(),
    ),
  })
  .strict();

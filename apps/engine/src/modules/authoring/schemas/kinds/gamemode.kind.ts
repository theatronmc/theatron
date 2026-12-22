import { z } from "zod";
import { AUTHORED_RESOURCE, CONTENT_KIND } from "@apeyron-engineering/shared-types";
import type { ContentKindSpec } from "engine/modules/authoring/schemas/content-kind.ts";

const STARTING_WORLD_DEPENDENCY = {
  path: "startingWorld",
  target: { resource: AUTHORED_RESOURCE.DEFINITION, kind: CONTENT_KIND.WORLD },
  scope: "same-scenario",
  cycles: "acyclic",
  executionUnit: "definition",
} as const;

export const gamemodeKind: ContentKindSpec = {
  kind: CONTENT_KIND.GAMEMODE,
  label: "Game mode",
  hint: "Game rules: lives, time, what happens on death",
  schemaVersion: 1,
  requiredCapabilities: [],
  dependencies: [STARTING_WORLD_DEPENDENCY],
  extractDependencies: (body) => {
    const reference = body.startingWorld;
    if (!reference || typeof reference !== "object") return [];
    return [
      {
        ...STARTING_WORLD_DEPENDENCY,
        reference: reference as never,
      },
    ];
  },
  schema: z.object({
    ruleset: z.enum(["survival", "adventure", "creative", "custom"]).default("survival"),
    lives: z.number().int().min(0).max(99).default(3),
    timeLimitSeconds: z.number().int().min(0).nullable().default(null),
    onDeath: z.enum(["respawn", "spectate", "eliminate"]).default("respawn"),
    startingWorldKey: z.string().min(1).nullable().default(null),
    startingWorld: z
      .object({
        resource: z.literal(AUTHORED_RESOURCE.DEFINITION),
        kind: z.literal(CONTENT_KIND.WORLD),
        key: z.string().min(1),
      })
      .strict()
      .nullable()
      .default(null),
  }),
};

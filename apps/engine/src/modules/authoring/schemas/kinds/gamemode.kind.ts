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

/**
 * `gamemode` — a set of game rules. The "game mode" the product owner asked for.
 *
 * It is registered from day one for a reason that has nothing to do with anyone needing game
 * modes yet: it is the SECOND kind, and the second kind is the real test of the registry. If
 * adding it had required a change to the packager, the version validator or the web editor,
 * the seam would already have failed — and we want that failure now, on a kind we invented,
 * not in sprint 04 on a kind a customer is waiting for. This file plus one line in the
 * registry is the entire cost; if it is ever more, stop and fix the seam.
 *
 * The body references other definitions BY KEY (`startingWorldKey`), never by id — the rule
 * that keeps a package portable. A validation that the key actually resolves is an authoring
 * concern the editor surfaces; the schema only guarantees the shape.
 */
export const gamemodeKind: ContentKindSpec = {
  kind: CONTENT_KIND.GAMEMODE,
  label: "Game mode",
  hint: "Game rules: lives, time, what happens on death",
  schemaVersion: 1,
  // A game mode is pure rules — nothing to render, so no capability required. A future
  // action that spawns something would add its own; capabilities are computed, never typed.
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
    /** Seconds, or null for no limit. */
    timeLimitSeconds: z.number().int().min(0).nullable().default(null),
    onDeath: z.enum(["respawn", "spectate", "eliminate"]).default("respawn"),
    /** Legacy field kept while old stored bodies are migrated to `startingWorld`. */
    startingWorldKey: z.string().min(1).nullable().default(null),
    /** Structured reference to the `world` definition players start in. */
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

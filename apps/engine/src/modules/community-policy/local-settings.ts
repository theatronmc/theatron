import { RESOURCE_PACK_LIMITS, type WorkspaceValues } from "@apeyron-engineering/shared-types";
import { z } from "zod";

const integer = z
  .string()
  .regex(/^(0|[1-9][0-9]*)$/)
  .transform(Number)
  .pipe(z.number().int().safe());
const count = z.union([integer, z.literal("unlimited").transform(() => null)]).optional();
const flag = z
  .enum(["true", "false"])
  .optional()
  .transform((value) => value !== "false");

const settings = z.object({
  COMMUNITY_MAX_SERVERS: count,
  COMMUNITY_MAX_COLLABORATORS: count,
  COMMUNITY_MAX_PACK_BYTES: integer
    .pipe(
      z
        .number()
        .min(8 * 1024 * 1024)
        .max(RESOURCE_PACK_LIMITS.zipOutputBytes),
    )
    .optional(),
  COMMUNITY_FLOW_TIER: z.enum(["core", "advanced"]).optional(),
  COMMUNITY_NPC_GESTURES: flag,
  COMMUNITY_ADVANCED_TRIGGERS: flag,
  COMMUNITY_PLAYER_EMOTES: flag,
});

export function localValues(env: Record<string, string | undefined>): WorkspaceValues {
  const config = settings.parse(env);
  return Object.freeze({
    "servers.max": config.COMMUNITY_MAX_SERVERS ?? null,
    "collaborators.max": config.COMMUNITY_MAX_COLLABORATORS ?? null,
    "resource-pack.max-bytes": config.COMMUNITY_MAX_PACK_BYTES ?? RESOURCE_PACK_LIMITS.zipOutputBytes,
    "flow.node-tier": config.COMMUNITY_FLOW_TIER ?? "advanced",
    "gesture.npc": config.COMMUNITY_NPC_GESTURES,
    "npc.advanced-triggers": config.COMMUNITY_ADVANCED_TRIGGERS,
    "gesture.player-emotes": config.COMMUNITY_PLAYER_EMOTES,
  });
}

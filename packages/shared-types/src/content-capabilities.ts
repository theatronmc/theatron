/**
 * The runtime capabilities a server needs for each kind of placed content: the engine's content
 * kinds declare them, and the Composition graph's placement-class families derive from the same
 * lists (Sprint 153), so the two cannot drift.
 */
export const NPC_CAPABILITIES = ["npc"] as const;
export const REGION_CAPABILITIES = ["region:polygon", "region:policy"] as const;
export const WORLD_POINT_CAPABILITIES = ["world"] as const;

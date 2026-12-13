const BASE_WORLD_KEYS = {
  world: "main",
  world_nether: "nether",
  world_the_end: "end",
} as const;

/** The `MapWorldNames` catalog key of a base world, or null for any other world (it keeps its own display name). */
export function baseWorldNameKey(worldKey: string): (typeof BASE_WORLD_KEYS)[keyof typeof BASE_WORLD_KEYS] | null {
  return BASE_WORLD_KEYS[worldKey as keyof typeof BASE_WORLD_KEYS] ?? null;
}

export function worldSpawn(
  world: { spawnX?: number | null; spawnZ?: number | null } | null | undefined,
): { x: number; z: number } | null {
  const x = world?.spawnX;
  const z = world?.spawnZ;
  if (typeof x !== "number" || !Number.isFinite(x)) return null;
  if (typeof z !== "number" || !Number.isFinite(z)) return null;
  return { x, z };
}

import type { PlacementDetail } from "@apeyron-engineering/shared-types";

function stringField(
  body: Record<string, unknown>,
  key: string,
): string | null {
  return typeof body[key] === "string" && body[key].length > 0
    ? body[key]
    : null;
}

/** Exact explicit binding; missing legacy values bind only against one discoverable world. */
export function resolvePlacementWorldKey(
  placement: PlacementDetail,
  discoveredWorldCount: number,
  selectedWorldKey: string,
): string | null {
  const explicit =
    stringField(placement.body, "worldKey") ??
    stringField(placement.body, "world");
  if (explicit) return explicit;
  return discoveredWorldCount === 1 ? selectedWorldKey : null;
}

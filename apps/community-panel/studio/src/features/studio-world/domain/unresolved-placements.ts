import { CONTENT_KIND } from "@apeyron-engineering/shared-types";
import { resolvePlacementWorldKey } from "@/features/authoring-kernel/public";
import type { CompositionRows } from "@/features/studio-world/codec/composition-codec";

const AUTHORING_WORLD_POINT_KIND = "world-point";

export function findUnresolvedPlacements(
  placements: CompositionRows["placements"],
  discoveredWorldKeys: string[],
  discoveredWorldCount: number,
  worldKey: string,
) {
  const known = new Set(discoveredWorldKeys);
  return placements
    .filter((placement) => [CONTENT_KIND.REGION, AUTHORING_WORLD_POINT_KIND].includes(placement.kind))
    .filter((placement) => {
      const resolved = resolvePlacementWorldKey(placement, discoveredWorldCount, worldKey);
      return resolved === null || !known.has(resolved);
    })
    .map((placement) => ({
      id: placement.id,
      key: placement.key,
      label: placement.label,
      worldKey:
        typeof placement.body.worldKey === "string"
          ? placement.body.worldKey
          : typeof placement.body.world === "string"
            ? placement.body.world
            : null,
    }));
}

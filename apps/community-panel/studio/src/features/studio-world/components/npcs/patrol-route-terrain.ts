import type { MapTile } from "@apeyron-engineering/shared-types";
import type { PatrolPoint } from "@/features/authoring-kernel/public";

export function visiblePatrolTiles(
  tiles: MapTile[],
  viewport: { x: number; z: number; w: number; h: number },
) {
  const x1 = viewport.x + viewport.w;
  const z1 = viewport.z + viewport.h;
  return tiles.filter(
    (tile) =>
      tile.worldMinX <= x1 &&
      tile.worldMaxX >= viewport.x &&
      tile.worldMinZ <= z1 &&
      tile.worldMaxZ >= viewport.z,
  );
}

export function acceptsPatrolPoint(tiles: MapTile[], point: PatrolPoint) {
  return tiles.some(
    (tile) =>
      point.x >= tile.worldMinX &&
      point.x <= tile.worldMaxX &&
      point.z >= tile.worldMinZ &&
      point.z <= tile.worldMaxZ,
  );
}

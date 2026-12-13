import { extensionDigest } from "./extensions/canonical";
import type { RegionPolygonVertex } from "./region-polygon";

/** Input must have passed the current Region authoring schema before freezing. */
export interface RegionSpatialSource {
  key: string;
  schemaVersion: 2;
  body: {
    world: string;
    shape: { vertices: RegionPolygonVertex[]; yMin?: null; yMax?: null };
  };
}

/** Region-owned spatial identity; unrelated presentation/policy fields are not projected. */
export function regionSpatialProjection(source: RegionSpatialSource) {
  return {
    key: source.key,
    schemaVersion: source.schemaVersion,
    world: source.body.world,
    shape: {
      vertices: source.body.shape.vertices.map(({ x, z }) => ({ x, z })),
      yMin: null,
      yMax: null,
    },
  };
}

export function regionSpatialDigest(source: RegionSpatialSource): string {
  return extensionDigest(regionSpatialProjection(source));
}

import {
  boundaryParameters,
  containsExactPoint,
  exactPoint,
  integerPolygon,
  pointAlong,
} from "./region-polygon-exact";

export interface RegionPolygonVertex {
  x: number;
  z: number;
}

/** Every child edge interval must remain inside the boundary-inclusive parent. */
export function isRegionPolygonContained(
  parent: RegionPolygonVertex[],
  child: RegionPolygonVertex[],
): boolean {
  const outer = integerPolygon(parent);
  const inner = integerPolygon(child);
  if (!outer || !inner) return false;
  if (
    !inner.every((point) =>
      containsExactPoint({ ...point, denominator: 1n }, outer),
    )
  )
    return false;
  return inner.every((start, index) => {
    const end = inner[(index + 1) % inner.length]!;
    const cuts = boundaryParameters(start, end, outer);
    // Containment cannot change between consecutive boundary intersections. Sampling
    // each exact interval also handles tangencies, shared edges and concave notches.
    return cuts.slice(1).every((right, index) => {
      const left = cuts[index]!;
      const middle = {
        numerator:
          left.numerator * right.denominator +
          right.numerator * left.denominator,
        denominator: 2n * left.denominator * right.denominator,
      };
      return containsExactPoint(pointAlong(start, end, middle), outer);
    });
  });
}

/** Finite point coordinates; authored polygon vertices are signed 32-bit integers. */
export function isPointInRegionPolygon(
  point: RegionPolygonVertex,
  polygon: RegionPolygonVertex[],
): boolean {
  const boundary = integerPolygon(polygon);
  const candidate = exactPoint(point);
  return (
    boundary !== null &&
    candidate !== null &&
    containsExactPoint(candidate, boundary)
  );
}

import { isRegionPolygonContained, isPointInRegionPolygon } from "@apeyron-engineering/shared-types";

export interface PolygonVertex {
  x: number;
  z: number;
}

export interface PolygonBounds {
  x1: number;
  z1: number;
  x2: number;
  z2: number;
}

export type PolygonProblem = "tooFew" | "tooMany" | "duplicate" | "noArea" | "crossing";
export type PolygonValidation = { ok: true } | { ok: false; reason: PolygonProblem };

export function canonicalPolygon(vertices: PolygonVertex[]): PolygonVertex[] {
  const rounded = vertices.map((vertex) => ({
    x: Math.round(vertex.x),
    z: Math.round(vertex.z),
  }));
  if (rounded.length > 1 && sameVertex(rounded[0]!, rounded.at(-1)!))
    rounded.pop();
  if (rounded.length < 2) return rounded;
  const winding = doubledArea(rounded) < 0 ? [...rounded].reverse() : rounded;
  let start = 0;
  for (let index = 1; index < winding.length; index += 1) {
    const candidate = winding[index]!;
    const current = winding[start]!;
    if (
      candidate.x < current.x ||
      (candidate.x === current.x && candidate.z < current.z)
    )
      start = index;
  }
  return [...winding.slice(start), ...winding.slice(0, start)];
}

function doubledArea(vertices: PolygonVertex[]): number {
  return vertices.reduce((area, current, index) => {
    const next = vertices[(index + 1) % vertices.length]!;
    return area + current.x * next.z - next.x * current.z;
  }, 0);
}

export function polygonBounds(vertices: PolygonVertex[]): PolygonBounds {
  if (vertices.length === 0) return { x1: 0, z1: 0, x2: 0, z2: 0 };
  return {
    x1: Math.min(...vertices.map((vertex) => vertex.x)),
    z1: Math.min(...vertices.map((vertex) => vertex.z)),
    x2: Math.max(...vertices.map((vertex) => vertex.x)),
    z2: Math.max(...vertices.map((vertex) => vertex.z)),
  };
}

/** SVG paints later polygons on top, so larger containers come first for nested hit targets. */
export function polygonsInHitOrder<T extends { vertices: PolygonVertex[] }>(
  polygons: T[],
): T[] {
  return [...polygons].sort(
    (left, right) => polygonArea(right.vertices) - polygonArea(left.vertices),
  );
}

export function parentRegionOptions<
  T extends {
    id: string;
    key: string;
    parentKey?: string | null;
    vertices: PolygonVertex[];
  },
>(zone: T, zones: T[]): T[] {
  const byKey = new Map(zones.map((candidate) => [candidate.key, candidate]));
  const createsCycle = (candidate: T) => {
    let current: T | undefined = candidate;
    const seen = new Set<string>();
    while (current?.parentKey && !seen.has(current.key)) {
      if (current.parentKey === zone.key) return true;
      seen.add(current.key);
      current = byKey.get(current.parentKey);
    }
    return false;
  };
  return zones.filter(
    (candidate) =>
      candidate.id !== zone.id &&
      !createsCycle(candidate) &&
      isPolygonContained(candidate.vertices, zone.vertices),
  );
}

function polygonArea(vertices: PolygonVertex[]): number {
  return Math.abs(
    vertices.reduce((area, current, index) => {
      const next = vertices[(index + 1) % vertices.length]!;
      return area + current.x * next.z - next.x * current.z;
    }, 0) / 2,
  );
}

export function validatePolygon(input: PolygonVertex[]): PolygonValidation {
  const vertices = canonicalPolygon(input);
  if (vertices.length < 3)
    return { ok: false, reason: "tooFew" };
  if (vertices.length > 64)
    return { ok: false, reason: "tooMany" };
  if (
    new Set(vertices.map((vertex) => `${vertex.x}:${vertex.z}`)).size !==
    vertices.length
  ) {
    return { ok: false, reason: "duplicate" };
  }
  if (doubledArea(vertices) === 0)
    return { ok: false, reason: "noArea" };
  for (let first = 0; first < vertices.length; first += 1) {
    const firstNext = (first + 1) % vertices.length;
    for (let second = first + 1; second < vertices.length; second += 1) {
      const secondNext = (second + 1) % vertices.length;
      if (firstNext === second || secondNext === first) continue;
      if (
        segmentsIntersect(
          vertices[first]!,
          vertices[firstNext]!,
          vertices[second]!,
          vertices[secondNext]!,
        )
      ) {
        return { ok: false, reason: "crossing" };
      }
    }
  }
  return { ok: true };
}

export function isPointInPolygon(point: PolygonVertex, vertices: PolygonVertex[]): boolean {
  return isPointInRegionPolygon(point, vertices);
}

export function isPolygonContained(
  parent: PolygonVertex[],
  child: PolygonVertex[],
): boolean {
  return isRegionPolygonContained(parent, child);
}

export function insertPolygonMidpoint(
  vertices: PolygonVertex[],
  edgeIndex: number,
): PolygonVertex[] {
  if (vertices.length === 0 || edgeIndex < 0 || edgeIndex >= vertices.length)
    return vertices;
  const nextIndex = (edgeIndex + 1) % vertices.length;
  const start = vertices[edgeIndex]!;
  const end = vertices[nextIndex]!;
  const midpoint = {
    x: Math.round((start.x + end.x) / 2),
    z: Math.round((start.z + end.z) / 2),
  };
  const result = [...vertices];
  result.splice(nextIndex, 0, midpoint);
  return result;
}

export function movePolygonVertex(
  vertices: PolygonVertex[],
  index: number,
  vertex: PolygonVertex,
): PolygonVertex[] {
  if (index < 0 || index >= vertices.length) return vertices;
  return vertices.map((current, currentIndex) =>
    currentIndex === index
      ? { x: Math.round(vertex.x), z: Math.round(vertex.z) }
      : current,
  );
}

export function deletePolygonVertex(
  vertices: PolygonVertex[],
  index: number,
): PolygonVertex[] | null {
  if (vertices.length <= 3 || index < 0 || index >= vertices.length)
    return null;
  return vertices.filter((_vertex, currentIndex) => currentIndex !== index);
}

function segmentsIntersect(
  a: PolygonVertex,
  b: PolygonVertex,
  c: PolygonVertex,
  d: PolygonVertex,
): boolean {
  const abC = orientation(a, b, c);
  const abD = orientation(a, b, d);
  const cdA = orientation(c, d, a);
  const cdB = orientation(c, d, b);
  if (abC === 0 && onSegment(a, b, c)) return true;
  if (abD === 0 && onSegment(a, b, d)) return true;
  if (cdA === 0 && onSegment(c, d, a)) return true;
  if (cdB === 0 && onSegment(c, d, b)) return true;
  return Math.sign(abC) !== Math.sign(abD) && Math.sign(cdA) !== Math.sign(cdB);
}

function orientation(
  a: PolygonVertex,
  b: PolygonVertex,
  c: PolygonVertex,
): number {
  return (b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x);
}

function onSegment(
  a: PolygonVertex,
  b: PolygonVertex,
  point: PolygonVertex,
): boolean {
  return (
    point.x >= Math.min(a.x, b.x) &&
    point.x <= Math.max(a.x, b.x) &&
    point.z >= Math.min(a.z, b.z) &&
    point.z <= Math.max(a.z, b.z)
  );
}

function sameVertex(a: PolygonVertex, b: PolygonVertex): boolean {
  return a.x === b.x && a.z === b.z;
}

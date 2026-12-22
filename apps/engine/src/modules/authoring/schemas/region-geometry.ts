// Exact polygon validation; coordinates are bounded before BigInt arithmetic.
type Vertex = { x: number; z: number };

export function canonicalPolygon(vertices: Vertex[]): Vertex[] {
  if (!vertices.every(validVertex)) return vertices;
  const winding = polygonArea(vertices) < 0n ? [...vertices].reverse() : [...vertices];
  let start = 0;
  for (let index = 1; index < winding.length; index += 1) {
    const candidate = vertexAt(winding, index);
    const current = vertexAt(winding, start);
    if (candidate.x < current.x || (candidate.x === current.x && candidate.z < current.z)) start = index;
  }
  return [...winding.slice(start), ...winding.slice(0, start)];
}

function vertexAt(vertices: Vertex[], index: number): Vertex {
  const vertex = vertices[index % vertices.length];
  if (!vertex) throw new RangeError("Polygon vertex index out of range");
  return vertex;
}

function validVertex(vertex: Vertex): boolean {
  return [vertex.x, vertex.z].every((value) => Number.isInteger(value) && value >= -2147483648 && value <= 2147483647);
}

function polygonArea(vertices: Vertex[]): bigint {
  return vertices.reduce((area, current, index) => {
    const next = vertexAt(vertices, index + 1);
    return area + BigInt(current.x) * BigInt(next.z) - BigInt(next.x) * BigInt(current.z);
  }, 0n);
}

export function polygonIssue(vertices: Vertex[]): string | null {
  if (!vertices.every(validVertex)) return "Coordinates must be 32-bit integers.";
  const identities = new Set(vertices.map((vertex) => `${vertex.x}:${vertex.z}`));
  if (identities.size !== vertices.length) return "Polygon vertices must be distinct.";
  if (polygonArea(vertices) === 0n) return "The polygon must enclose an area.";
  for (let index = 0; index < vertices.length; index += 1) {
    const a = vertexAt(vertices, index);
    const b = vertexAt(vertices, index + 1);
    const c = vertexAt(vertices, index + 2);
    if (orientation(a, b, c) === 0n && (onSegment(a, b, c) || onSegment(b, c, a)))
      return "Consecutive polygon edges cannot overlap.";
  }
  for (let first = 0; first < vertices.length; first += 1) {
    const firstNext = (first + 1) % vertices.length;
    for (let second = first + 1; second < vertices.length; second += 1) {
      const secondNext = (second + 1) % vertices.length;
      if (first === second || firstNext === second || secondNext === first) continue;
      if (
        segmentsIntersect(
          vertexAt(vertices, first),
          vertexAt(vertices, firstNext),
          vertexAt(vertices, second),
          vertexAt(vertices, secondNext),
        )
      ) {
        return "Polygon edges cannot intersect.";
      }
    }
  }
  return null;
}

function segmentsIntersect(a: Vertex, b: Vertex, c: Vertex, d: Vertex): boolean {
  const abC = orientation(a, b, c);
  const abD = orientation(a, b, d);
  const cdA = orientation(c, d, a);
  const cdB = orientation(c, d, b);
  if (abC === 0n && onSegment(a, b, c)) return true;
  if (abD === 0n && onSegment(a, b, d)) return true;
  if (cdA === 0n && onSegment(c, d, a)) return true;
  if (cdB === 0n && onSegment(c, d, b)) return true;
  return oppositeSigns(abC, abD) && oppositeSigns(cdA, cdB);
}

function oppositeSigns(a: bigint, b: bigint): boolean {
  return (a < 0n && b > 0n) || (a > 0n && b < 0n);
}

function orientation(start: Vertex, end: Vertex, point: Vertex): bigint {
  return (
    (BigInt(end.x) - BigInt(start.x)) * (BigInt(point.z) - BigInt(start.z)) -
    (BigInt(end.z) - BigInt(start.z)) * (BigInt(point.x) - BigInt(start.x))
  );
}

function onSegment(a: Vertex, b: Vertex, point: Vertex): boolean {
  return (
    point.x >= Math.min(a.x, b.x) &&
    point.x <= Math.max(a.x, b.x) &&
    point.z >= Math.min(a.z, b.z) &&
    point.z <= Math.max(a.z, b.z)
  );
}

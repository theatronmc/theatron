import type { RegionPolygonVertex } from "./region-polygon";

type Point = { x: bigint; z: bigint };
type ExactPoint = Point & { denominator: bigint };
type Fraction = { numerator: bigint; denominator: bigint };
const ZERO: Fraction = { numerator: 0n, denominator: 1n };
const ONE: Fraction = { numerator: 1n, denominator: 1n };

export function integerPolygon(
  vertices: RegionPolygonVertex[],
): Point[] | null {
  if (
    vertices.length < 3 ||
    vertices.length > 64 ||
    !vertices.every((vertex) =>
      [vertex.x, vertex.z].every(
        (value) =>
          Number.isInteger(value) &&
          value >= -2147483648 &&
          value <= 2147483647,
      ),
    )
  )
    return null;
  return vertices.map((vertex) => ({
    x: BigInt(vertex.x),
    z: BigInt(vertex.z),
  }));
}

// Use the number's canonical decimal representation, including exponent notation.
// No epsilon or rounded division determines a boundary result.
function decimal(value: number): Fraction {
  const [mantissa, exponent = "0"] = value.toString().split("e");
  const [whole, part = ""] = mantissa!.split(".");
  const scale = part.length - Number(exponent);
  const digits = BigInt(whole! + part);
  return scale >= 0
    ? { numerator: digits, denominator: 10n ** BigInt(scale) }
    : { numerator: digits * 10n ** BigInt(-scale), denominator: 1n };
}

export function exactPoint(point: RegionPolygonVertex): ExactPoint | null {
  if (![point.x, point.z].every(Number.isFinite)) return null;
  const x = decimal(point.x),
    z = decimal(point.z);
  return {
    x: x.numerator * z.denominator,
    z: z.numerator * x.denominator,
    denominator: x.denominator * z.denominator,
  };
}

const subtract = (a: Point, b: Point): Point => ({
  x: a.x - b.x,
  z: a.z - b.z,
});
const cross = (a: Point, b: Point): bigint => a.x * b.z - a.z * b.x;
const between = (value: bigint, a: bigint, b: bigint): boolean =>
  value >= (a < b ? a : b) && value <= (a > b ? a : b);

export function containsExactPoint(
  point: ExactPoint,
  polygon: Point[],
): boolean {
  let inside = false;
  const scale = point.denominator;
  for (let index = 0; index < polygon.length; index++) {
    const a = polygon[index]!,
      b = polygon[(index + 1) % polygon.length]!;
    const offset = { x: point.x - a.x * scale, z: point.z - a.z * scale };
    const side = cross(subtract(b, a), offset);
    if (
      side === 0n &&
      between(point.x, a.x * scale, b.x * scale) &&
      between(point.z, a.z * scale, b.z * scale)
    )
      return true;
    if (
      a.z * scale > point.z !== b.z * scale > point.z &&
      (b.z > a.z ? side > 0n : side < 0n)
    )
      inside = !inside;
  }
  return inside;
}

function fraction(numerator: bigint, denominator: bigint): Fraction {
  return denominator < 0n
    ? { numerator: -numerator, denominator: -denominator }
    : { numerator, denominator };
}
const within = (value: Fraction): boolean =>
  value.numerator >= 0n && value.numerator <= value.denominator;
const compare = (a: Fraction, b: Fraction): number => {
  const delta = a.numerator * b.denominator - b.numerator * a.denominator;
  return delta < 0n ? -1 : delta > 0n ? 1 : 0;
};

export function pointAlong(
  start: Point,
  end: Point,
  amount: Fraction,
): ExactPoint {
  return {
    x: start.x * amount.denominator + (end.x - start.x) * amount.numerator,
    z: start.z * amount.denominator + (end.z - start.z) * amount.numerator,
    denominator: amount.denominator,
  };
}

export function boundaryParameters(
  start: Point,
  end: Point,
  polygon: Point[],
): Fraction[] {
  const cuts = [ZERO, ONE];
  const direction = subtract(end, start);
  if (direction.x === 0n && direction.z === 0n) return cuts;
  for (let index = 0; index < polygon.length; index++) {
    const a = polygon[index]!,
      b = polygon[(index + 1) % polygon.length]!;
    const boundary = subtract(b, a),
      offset = subtract(a, start);
    const determinant = cross(direction, boundary);
    if (determinant !== 0n) {
      const t = fraction(cross(offset, boundary), determinant);
      const u = fraction(cross(offset, direction), determinant);
      if (within(t) && within(u)) cuts.push(t);
    } else if (cross(offset, direction) === 0n) {
      // Collinear shared edges: add both endpoints when they lie on the child edge.
      for (const point of [a, b]) {
        const t =
          direction.x !== 0n
            ? fraction(point.x - start.x, direction.x)
            : fraction(point.z - start.z, direction.z);
        if (within(t)) cuts.push(t);
      }
    }
  }
  cuts.sort(compare);
  return cuts.filter(
    (value, index) => index === 0 || compare(value, cuts[index - 1]!) !== 0,
  );
}

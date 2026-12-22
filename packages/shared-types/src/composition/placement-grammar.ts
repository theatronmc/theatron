import { validPropertyValue } from "../npc-definition-v2";
import { integerPolygon } from "../region-polygon-exact";

/** A config issue at a path — how every node family reports what its grammar refuses. */
export interface FamilyIssue {
  path: string;
  message: string;
}

export type Check = (value: unknown, path: string) => FamilyIssue[];

// The grammars of the nodes that stand somewhere — NPC placements, Region areas, points and spawns —
// follow the shapes the engine stores; what a converter normalizes on the way in is listed in its
// sprint (154: specs/sprints/154-npc-pages.md; 155: specs/sprints/155-region-point-spawn-pages.md).

/** Minecraft's world border, for positions; Region vertices keep the engine's int32 grid. */
const WORLD_BORDER = 30_000_000;
const INT32_MAX = 2_147_483_647;
const MAX_AREA_VERTICES = 64;
const NAMESPACED_KEY = /^[a-z0-9_.-]+:[a-z0-9_./-]+$/;

export const issue = (path: string, message: string): FamilyIssue[] => [{ path, message }];

export const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const onlyFields = (value: Record<string, unknown>, allowed: readonly string[], prefix = ""): FamilyIssue[] =>
  Object.keys(value)
    .filter((key) => !allowed.includes(key))
    .flatMap((key) => issue(`${prefix}${key}`, "Unexpected field"));

/** A node's name on the canvas. */
export const label: Check = (value, path) =>
  typeof value === "string" && value.trim().length > 0 && value.length <= 160
    ? []
    : issue(path, "A name of 1–160 characters");

export const namespacedKey: Check = (value, path) =>
  typeof value === "string" && value.length <= 255 && NAMESPACED_KEY.test(value) ? [] : issue(path, "A namespaced key");

export const world: Check = (value, path) =>
  typeof value === "string" && value.length >= 1 && value.length <= 120
    ? []
    : issue(path, "A world of 1–120 characters");

export const decimalCoordinate: Check = (value, path) =>
  typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= WORLD_BORDER
    ? []
    : issue(path, "A coordinate within the world border");

export const blockCoordinate: Check = (value, path) =>
  Number.isSafeInteger(value) && Math.abs(value as number) <= WORLD_BORDER
    ? []
    : issue(path, "An integer coordinate within the world border");

/** `{ x, y, z }`, y optional (an unset height is the ground at x, z). */
export const position =
  (coordinate: Check): Check =>
  (value, path) =>
    record(value)
      ? [
          ...onlyFields(value, ["x", "y", "z"], `${path}.`),
          ...coordinate(value.x, `${path}.x`),
          ...(value.y === null || value.y === undefined ? [] : coordinate(value.y, `${path}.y`)),
          ...coordinate(value.z, `${path}.z`),
        ]
      : issue(path, "A position { x, y, z }");

const angle =
  (limit: number): Check =>
  (value, path) =>
    typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= limit
      ? []
      : issue(path, `An angle within ±${limit}°`);

/** Canonical ranges, each angle optional as stored today (a yaw may be kept without a pitch); an import normalizes a free yaw into ±180°. */
export const orientation: Check = (value, path) =>
  record(value) && (value.yaw !== undefined || value.pitch !== undefined)
    ? [
        ...onlyFields(value, ["yaw", "pitch"], `${path}.`),
        ...(value.yaw === undefined ? [] : angle(180)(value.yaw, `${path}.yaw`)),
        ...(value.pitch === undefined ? [] : angle(90)(value.pitch, `${path}.pitch`)),
      ]
    : issue(path, "An orientation { yaw, pitch }");

const gridValue = (value: unknown): boolean => Number.isSafeInteger(value) && Math.abs(value as number) <= INT32_MAX;

/** A Region polygon on the engine's integer grid; its self-intersection check stays with the Region kind. */
const vertices: Check = (value, path) => {
  if (!Array.isArray(value) || value.length < 3 || value.length > MAX_AREA_VERTICES)
    return issue(path, `A polygon of 3–${MAX_AREA_VERTICES} vertices`);
  const issues = value.flatMap((vertex, index) =>
    record(vertex)
      ? [
          ...onlyFields(vertex, ["x", "z"], `${path}.${index}.`),
          ...(gridValue(vertex.x) ? [] : issue(`${path}.${index}.x`, "An integer vertex")),
          ...(gridValue(vertex.z) ? [] : issue(`${path}.${index}.z`, "An integer vertex")),
        ]
      : issue(`${path}.${index}`, "A vertex { x, z }"),
  );
  if (issues.length) return issues;
  return integerPolygon(value as { x: number; z: number }[]) ? [] : issue(path, "A polygon with integer vertices");
};

/** Regions reach from bedrock to the sky: a height bound stays unset. */
const unsetHeight: Check = (value, path) =>
  value === null || value === undefined ? [] : issue(path, "Regions have no height limits");

/** A Region's shape as the Region kind stores it: its polygon, its heights unset. */
export const regionShape: Check = (value, path) =>
  record(value)
    ? [
        ...onlyFields(value, ["vertices", "yMin", "yMax"], `${path}.`),
        ...vertices(value.vertices, `${path}.vertices`),
        ...unsetHeight(value.yMin, `${path}.yMin`),
        ...unsetHeight(value.yMax, `${path}.yMax`),
      ]
    : issue(path, "A shape { vertices, yMin, yMax }");

/** Typed property values by namespaced key — an NPC placement's overrides (scale bounds stay with the engine's kind). */
export const properties: Check = (value, path) =>
  record(value)
    ? Object.entries(value).flatMap(([key, property]) =>
        NAMESPACED_KEY.test(key) && validPropertyValue(property)
          ? []
          : issue(`${path}.${key}`, "A namespaced property with a typed value"),
      )
    : issue(path, "A property map");

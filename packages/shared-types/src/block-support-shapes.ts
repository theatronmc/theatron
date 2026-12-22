/**
 * The `theatron:block` shapes that stand on the block below them and depend on it: a string-like block on a tripwire, a
 * chorus-like block on a chorus plant, on the floor face only, declaring at least one `allow` support filter. Only what nothing
 * rewrites may be declared: a tripwire's `disarmed`; connections and `attached` are tolerated. The plugin repeats these
 * (`ContentBlockSupportShapes`).
 */
export const SUPPORT_BLOCK_SHAPES = {
  string: { backing: "minecraft:tripwire", declarableState: { disarmed: ["false", "true"] }, instantBreak: true },
  chorus: { backing: "minecraft:chorus_plant", declarableState: {}, instantBreak: false },
} as const satisfies Record<string, SupportShapeRules>;

export type SupportBlockShape = keyof typeof SUPPORT_BLOCK_SHAPES;

interface SupportShapeRules {
  /** The one native block that backs the shape. */
  backing: string;
  /** Native properties the Creator may set, with the values each accepts. */
  declarableState: Readonly<Record<string, readonly string[]>>;
  /** The backing breaks at once natively, so a break rule cannot time it: hardness must be 0. */
  instantBreak: boolean;
}

/** A shape that depends on its support stands on it: the floor face only. Also the projection default. */
export const SUPPORT_SHAPE_FACES = { floor: true, wall: false, ceiling: false } as const;

type Add = (at: string, code: string, message: string) => void;

export function isSupportBlockShape(shape: unknown): shape is SupportBlockShape {
  return typeof shape === "string" && Object.prototype.hasOwnProperty.call(SUPPORT_BLOCK_SHAPES, shape);
}

/** A well-formed native state (each property already checked by the caller) against what the shape lets a Creator set. */
export function validateSupportShapeState(
  shape: SupportBlockShape,
  state: Record<string, unknown>,
  path: string,
  add: Add,
): void {
  const declarable: Readonly<Record<string, readonly string[]>> = SUPPORT_BLOCK_SHAPES[shape].declarableState;
  for (const [property, value] of Object.entries(state)) {
    const values = Object.prototype.hasOwnProperty.call(declarable, property) ? declarable[property] : undefined;
    if (!values) {
      add(
        `${path}.state.${property}`,
        "shape-state",
        `A ${shape} block cannot declare "${property}": neighbours, hooks or entities set it.`,
      );
    } else if (!values.includes(value as string)) {
      add(
        `${path}.state.${property}`,
        "shape-state",
        `A ${shape} block's "${property}" must be one of ${values.join(", ")}.`,
      );
    }
  }
}

/** Backing, faces, declared support and break hardness of a support-dependent shape; only well-formed values are checked here. */
export function validateSupportShapeConfig(
  shape: SupportBlockShape,
  config: Record<string, unknown>,
  path: string,
  add: Add,
  backingValid: boolean,
): void {
  const rules = SUPPORT_BLOCK_SHAPES[shape];
  if (backingValid && config.backing !== rules.backing) {
    add(`${path}.backing`, "shape-backing", `A ${shape} block is backed by ${rules.backing} only.`);
  }
  const faces = config.faces;
  if (
    isRecord(faces) &&
    [faces.floor, faces.wall, faces.ceiling].every((face) => typeof face === "boolean") &&
    (faces.floor !== true || faces.wall !== false || faces.ceiling !== false)
  ) {
    add(
      `${path}.faces`,
      "shape-faces",
      `A ${shape} block stands on its support: only the floor face may allow placement.`,
    );
  }
  const filters = config.supportFilters;
  if (filters === undefined || Array.isArray(filters)) {
    const declared = (filters ?? []).some((filter) => isRecord(filter) && filter.effect === "allow");
    if (!declared)
      add(
        `${path}.supportFilters`,
        "shape-support",
        `A ${shape} block depends on its support: at least one allow filter must name it.`,
      );
  }
  if (!rules.instantBreak) return;
  const outcomes: Array<[string, unknown]> = [];
  if (Array.isArray(config.breakRules))
    config.breakRules.forEach((rule, index) => outcomes.push([`${path}.breakRules.${index}`, rule]));
  if (config.breakFallback !== undefined) outcomes.push([`${path}.breakFallback`, config.breakFallback]);
  for (const [at, outcome] of outcomes) {
    if (
      isRecord(outcome) &&
      typeof outcome.hardness === "number" &&
      Number.isFinite(outcome.hardness) &&
      outcome.hardness !== 0
    ) {
      add(
        `${at}.hardness`,
        "shape-hardness",
        `A ${shape} block breaks at once, as its backing does: its hardness must be 0.`,
      );
    }
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

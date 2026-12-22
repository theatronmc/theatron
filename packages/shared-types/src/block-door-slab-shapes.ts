/**
 * The `theatron:block` shapes whose instance is more than one native block state: a `door` owns its lower half (the root) and the
 * half above it; a `slab` owns one cell whose `type` is bottom, top or double (two units of its Item). Nothing is declared: the
 * placement sets every property, so `state` is `{}`. A door's hand use is the profile's `nativeUse`; `mergeable` is a slab's
 * only option. The plugin repeats these against the exact target (`ContentBlockDoorSlabShapes`).
 */
export const DOOR_SLAB_SHAPES = ["door", "slab"] as const;

export type DoorSlabShape = (typeof DOOR_SLAB_SHAPES)[number];

/** Each per-shape option and the one shape that may state it. */
export const BLOCK_SHAPE_OPTIONS = { mergeable: "slab" } as const;

/** A door stands on the floor of its support, or is placed against a wall's side; never from a ceiling. Also the projection default. */
export const DOOR_FACES = { floor: true, wall: true, ceiling: false } as const;

/** Cells one instance owns, a column upward: a door's two halves, one cell for every other shape; always in one chunk. */
export const BLOCK_SHAPE_FOOTPRINT: Readonly<Record<string, number>> = { door: 2 };

type Add = (at: string, code: string, message: string) => void;

export function isDoorSlabShape(shape: unknown): shape is DoorSlabShape {
  return typeof shape === "string" && (DOOR_SLAB_SHAPES as readonly string[]).includes(shape);
}

export function blockShapeFootprint(shape: string): number {
  return Object.prototype.hasOwnProperty.call(BLOCK_SHAPE_FOOTPRINT, shape) ? (BLOCK_SHAPE_FOOTPRINT[shape] ?? 1) : 1;
}

/** A well-formed native state (each property already checked by the caller): a door's or a slab's is always `{}`. */
export function validateDoorSlabState(
  shape: DoorSlabShape,
  state: Record<string, unknown>,
  path: string,
  add: Add,
): void {
  for (const property of Object.keys(state)) {
    add(
      `${path}.state.${property}`,
      "shape-state",
      shape === "door"
        ? `A door's "${property}" is not declared: facing and hinge come from the placing player, half from the cell, open and powered from use and redstone.`
        : `A slab's "${property}" is not declared: its type comes from the clicked face and hit height, waterlogged from the cell.`,
    );
  }
}

/** A door's faces: never placed from a ceiling. Only well-formed values are checked; a malformed one has its own issue already. */
export function validateDoorSlabShapeConfig(
  shape: DoorSlabShape,
  config: Record<string, unknown>,
  path: string,
  add: Add,
): void {
  const faces = config.faces;
  if (shape === "door" && isRecord(faces) && faces.ceiling === true) {
    add(
      `${path}.faces`,
      "shape-faces",
      "A door stands on its support: it is placed on a floor or against a wall, never from a ceiling.",
    );
  }
}

/** `mergeable`: stated only on a slab (a boolean, required when published) and refused on any other shape. */
export function validateBlockShapeOptions(
  shape: unknown,
  config: Record<string, unknown>,
  path: string,
  form: "authored" | "published",
  add: Add,
): void {
  for (const [option, owner] of Object.entries(BLOCK_SHAPE_OPTIONS)) {
    const value = config[option];
    if (shape !== owner) {
      if (value !== undefined) add(`${path}.${option}`, "shape-option", `Only a ${owner} block states "${option}".`);
    } else if (value === undefined) {
      if (form === "published") add(`${path}.${option}`, "type", `A ${owner} block must state "${option}".`);
    } else if (typeof value !== "boolean") {
      add(`${path}.${option}`, "type", `"${option}" must be an explicit boolean.`);
    }
  }
}

/** The published per-shape option of a valid authored profile, its default spelled out. */
export function normalizeBlockShapeOptions(config: Record<string, unknown>): Record<string, unknown> {
  const options: Record<string, unknown> = {};
  for (const [option, owner] of Object.entries(BLOCK_SHAPE_OPTIONS)) {
    if (config.shape === owner) options[option] = config[option] ?? false;
  }
  return options;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

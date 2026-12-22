import {
  BLOCK_FACES,
  normalizeSupportFilters,
  validateSupportFilters,
  type BlockProfileIssue,
  type BlockProfileRegistries,
} from "./block-profile";
import { retiredCapabilityVersionIssue } from "./retired-capabilities";

/**
 * The `theatron:furniture` capability. Config version 2 carries the furniture profile below, which the plugin places as
 * server-owned instances; version 1, the empty display furniture, is retired (`retired-capabilities.ts`). One function
 * validates it for every TypeScript layer (authoring, projection, the runtime contract), as `block-profile.ts` does; the
 * plugin checks what only the exact target knows. The Item's own presentation is what the furniture displays: nothing here
 * names or interprets a model.
 */
export const FURNITURE_CAPABILITY = "theatron:furniture";
/** Retired: empty display furniture, refused as `capability-retired` at every layer. */
export const LEGACY_FURNITURE_VERSION = 1;
export const FURNITURE_PROFILE_VERSION = 2;

/** How a placement turns the furniture toward the player: never, in quarter turns, or in eighth turns. */
export const FURNITURE_ROTATIONS = ["fixed", "cardinal", "diagonal"] as const;
export const DEFAULT_FURNITURE_ROTATION = "cardinal";

export const FURNITURE_PROFILE_LIMITS = {
  /** Cells an instance spans along each axis: a footprint fits a 4×4×4 box. */
  footprintExtent: 4,
  /** A cell's offset from the anchor cell, on each axis. */
  cellOffset: 3,
  footprintCells: 64,
  /** Owned entities: the display, every hitbox and every seat. */
  helperEntities: 8,
  hitboxes: 7,
  /** A hitbox's width and height, in blocks. */
  hitboxSize: 4,
  /** A hitbox's offset from the anchor's bottom centre, on each axis. */
  hitboxOffset: 4,
  seats: 8,
  /** A seat's offset from the anchor's bottom centre, on each axis. */
  seatOffset: 4,
  /** A seat faces one of eight directions, in eighths of a turn from the furniture's own facing. */
  seatFacings: 8,
  /** One container per instance, in whole rows of nine slots. */
  storageRows: 6,
  storageSlots: 54,
  states: 16,
  transitions: 32,
  beds: 4,
} as const;

/** A bed's facing is cardinal only, in the same eighths as a seat's: a sleeper cannot lie at 45°. */
export const FURNITURE_BED_FACINGS = [0, 2, 4, 6] as const;

/** A state's key: a bounded namespaced key, stable across profile edits (the plugin's `FurnitureEventsContract.STATE_KEY`). */
export const FURNITURE_STATE_KEY = /^[a-z0-9][a-z0-9_.-]{0,31}:[a-z0-9][a-z0-9_./-]{0,95}$/;
/** What a state switches on or off for the instance while it is in that state. */
export const FURNITURE_STATE_GATES = ["interaction", "seats", "storage"] as const;

/** The anchor alone, and one full-block hitbox standing on it. */
export const DEFAULT_FURNITURE_FOOTPRINT = [{ x: 0, y: 0, z: 0 }] as const;
export const DEFAULT_FURNITURE_HITBOX = { x: 0, y: 0, z: 0, width: 1, height: 1 } as const;

const FIELDS: ReadonlySet<string> = new Set([
  "faces",
  "supportFilters",
  "rotation",
  "footprint",
  "blocking",
  "hitboxes",
  "seats",
  "beds",
  "access",
  "storage",
  "states",
  "initialState",
  "transitions",
]);
const ACCESS_FIELDS: ReadonlySet<string> = new Set(["permission", "region"]);
const STORAGE_FIELDS: ReadonlySet<string> = new Set(["rows"]);
const STATE_FIELDS: ReadonlySet<string> = new Set(["key", ...FURNITURE_STATE_GATES]);
const TRANSITION_FIELDS: ReadonlySet<string> = new Set(["from", "to", "permission"]);
/** A permission the player must hold: exact, no wildcard. */
export const FURNITURE_ACCESS_PERMISSION = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;
/** A Regions key the player must stand in: the same spelling as a bedrock tool's allowed regions. */
export const FURNITURE_ACCESS_REGION = /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,127}$/;
const CELL_FIELDS: ReadonlySet<string> = new Set(["x", "y", "z"]);
const HITBOX_FIELDS: ReadonlySet<string> = new Set(["x", "y", "z", "width", "height"]);
const SEAT_FIELDS: ReadonlySet<string> = new Set(["x", "y", "z", "facing"]);
const BED_FIELDS: ReadonlySet<string> = new Set(["x", "y", "z", "facing", "skipNight", "resetPhantoms"]);

type Add = (at: string, code: string, message: string) => void;
export interface FurnitureCell {
  x: number;
  y: number;
  z: number;
}
export interface FurnitureHitbox extends FurnitureCell {
  width: number;
  height: number;
}
export interface FurnitureSeat extends FurnitureCell {
  facing: number;
}
/** A sleeping spot: an integer footprint cell (the vanilla client snaps to a block, so it is a cell, not a point like a seat),
 * a cardinal head direction, and the two flags that decide what lying there does for the world. */
export interface FurnitureBed extends FurnitureCell {
  facing: number;
  skipNight: boolean;
  resetPhantoms: boolean;
}
type Cell = FurnitureCell;
type Hitbox = FurnitureHitbox;
type Seat = FurnitureSeat;
type Bed = FurnitureBed;

/**
 * Version 2 takes the profile; version 1 is refused as retired and any other as unknown, both at `versionPath`.
 */
export function validateFurnitureCapability(
  version: unknown,
  config: Record<string, unknown>,
  path: string,
  versionPath: string,
  form: "authored" | "published",
  registries?: BlockProfileRegistries,
): BlockProfileIssue[] {
  const retired = retiredCapabilityVersionIssue(FURNITURE_CAPABILITY, version, versionPath);
  if (retired) return [retired];
  if (version === FURNITURE_PROFILE_VERSION) return validateFurnitureProfileConfig(config, path, form, registries);
  return [
    {
      path: versionPath,
      code: "version",
      message: `Furniture is capability version ${FURNITURE_PROFILE_VERSION} (a furniture profile).`,
    },
  ];
}

/** The configuration of the Item's furniture capability, whatever its version; undefined when the Item is not furniture. */
export function furnitureProfileOf(capabilities: readonly unknown[] | undefined): Record<string, unknown> | undefined {
  const furniture = (capabilities ?? []).find(
    (capability) => isRecord(capability) && capability.id === FURNITURE_CAPABILITY,
  );
  return isRecord(furniture) && isRecord(furniture.config) ? furniture.config : undefined;
}

/** Whether the Item's furniture profile declares a container (`storage`). */
export function furnitureHasStorage(capabilities: readonly unknown[] | undefined): boolean {
  return isRecord(furnitureProfileOf(capabilities)?.storage);
}

/**
 * Per-stack state a furniture profile cannot share its Item with. Removing furniture gives back a fresh unit of its Item, so
 * placing and removing it would reset that state: refill charges, repair durability, mint a new instance identity.
 */
export const FURNITURE_STATEFUL_CAPABILITIES = ["theatron:charges", "theatron:repair-action"] as const;
export const FURNITURE_STATEFUL_COMPONENTS = ["minecraft:max_damage", "minecraft:damage"] as const;
export const FURNITURE_STATEFUL_PERSISTENT_KEYS = ["theatron:item_instance"] as const;

/** Refuses a furniture profile (version 2) on an Item carrying per-stack state; a retired version is refused on its own. */
export function validateFurnitureCoexistence(
  capabilities: readonly unknown[],
  dataComponents: unknown,
  persistentData: unknown,
  path: string,
): BlockProfileIssue[] {
  const profile = capabilities.some(
    (entry) => isRecord(entry) && entry.id === FURNITURE_CAPABILITY && entry.version === FURNITURE_PROFILE_VERSION,
  );
  if (!profile) return [];
  const ids = capabilities.map((entry) => (isRecord(entry) ? entry.id : undefined));
  const found: string[] = FURNITURE_STATEFUL_CAPABILITIES.filter((id) => ids.includes(id));
  if (isRecord(dataComponents))
    found.push(...FURNITURE_STATEFUL_COMPONENTS.filter((key) => dataComponents[key] !== undefined));
  if (Array.isArray(persistentData)) {
    found.push(
      ...FURNITURE_STATEFUL_PERSISTENT_KEYS.filter((key) =>
        persistentData.some((entry) => isRecord(entry) && entry.key === key),
      ),
    );
  }
  return found.length === 0
    ? []
    : [
        {
          path,
          code: "combination",
          message:
            `A furniture profile cannot share its Item with ${found.join(", ")}: removing the furniture gives back a fresh unit,` +
            " which would reset that state.",
        },
      ];
}

function validateFurnitureFaces(faces: unknown, form: "authored" | "published", path: string, add: Add): void {
  if (faces === undefined) {
    if (form === "published") add(`${path}.faces`, "type", "Faces must state floor, wall and ceiling.");
  } else if (!isRecord(faces)) {
    add(`${path}.faces`, "type", "Faces must state floor, wall and ceiling.");
  } else {
    for (const field of Object.keys(faces)) {
      if (!(BLOCK_FACES as readonly string[]).includes(field))
        add(`${path}.faces.${field}`, "unsupported", `There is no "${field}" face.`);
    }
    for (const face of BLOCK_FACES) {
      if (typeof faces[face] !== "boolean")
        add(`${path}.faces.${face}`, "type", `Face "${face}" must be an explicit boolean.`);
    }
    if (BLOCK_FACES.every((face) => faces[face] === false))
      add(`${path}.faces`, "range", "At least one face must allow placement.");
  }
}

function validateFootprintCells(footprint: Cell[], path: string, add: Add): void {
  if (footprint.length === 0) add(`${path}.footprint`, "range", "A footprint holds at least its anchor cell.");
  else if (!footprint.some((cell) => cell.x === 0 && cell.y === 0 && cell.z === 0)) {
    add(`${path}.footprint`, "footprint-anchor", "A footprint holds its anchor cell, { x: 0, y: 0, z: 0 }.");
  }
  if (footprint.length > FURNITURE_PROFILE_LIMITS.footprintCells) {
    add(`${path}.footprint`, "limit", `A footprint holds at most ${FURNITURE_PROFILE_LIMITS.footprintCells} cells.`);
  }
  for (const axis of ["x", "y", "z"] as const) {
    const values = footprint.map((cell) => cell[axis]);
    if (values.length > 0 && Math.max(...values) - Math.min(...values) + 1 > FURNITURE_PROFILE_LIMITS.footprintExtent) {
      add(
        `${path}.footprint`,
        "limit",
        `A footprint spans at most ${FURNITURE_PROFILE_LIMITS.footprintExtent} cells along ${axis}.`,
      );
    }
  }
}

/** Seats are owned entities too: the display, the hitboxes and the seats share one budget. Each list's own bound is its own issue. */
function validateHelperEntityBudget(config: Record<string, unknown>, path: string, add: Add): void {
  const hitboxCount = Array.isArray(config.hitboxes) ? config.hitboxes.length : config.hitboxes === undefined ? 1 : 0;
  const seatCount = Array.isArray(config.seats) ? config.seats.length : 0;
  if (
    seatCount > 0 &&
    seatCount <= FURNITURE_PROFILE_LIMITS.seats &&
    hitboxCount <= FURNITURE_PROFILE_LIMITS.hitboxes &&
    1 + hitboxCount + seatCount > FURNITURE_PROFILE_LIMITS.helperEntities
  ) {
    add(
      `${path}.seats`,
      "limit",
      `Furniture owns at most ${FURNITURE_PROFILE_LIMITS.helperEntities} helper entities: its display,` +
        " its hitboxes and its seats.",
    );
  }
}

/** Every cell a footprint-bound list names must be one of the footprint's cells. */
function validateInsideFootprint(
  config: Record<string, unknown>,
  path: string,
  form: "authored" | "published",
  footprint: Cell[] | undefined,
  add: Add,
): {
  blocking: Cell[] | undefined;
  hitboxes: Hitbox[] | undefined;
  seats: Seat[] | undefined;
  beds: Bed[] | undefined;
} {
  const occupied = new Set((footprint ?? []).map(cellKey));

  const blocking = cellList(config.blocking, `${path}.blocking`, form, "blocking", add, []);
  blocking?.forEach((cell, index) => {
    if (footprint && !occupied.has(cellKey(cell))) {
      add(`${path}.blocking.${index}`, "footprint-blocking", "A blocking cell is one of the footprint's cells.");
    }
  });

  const hitboxes = hitboxList(config.hitboxes, `${path}.hitboxes`, form, add);
  hitboxes?.forEach((box, index) => {
    if (footprint && touchedCells(box).some((cell) => !occupied.has(cellKey(cell)))) {
      add(
        `${path}.hitboxes.${index}`,
        "footprint-hitbox",
        "Every cell a hitbox touches is one of the footprint's cells.",
      );
    }
  });

  const seats = seatList(config.seats, `${path}.seats`, add);
  seats?.forEach((seat, index) => {
    if (footprint && !occupied.has(cellKey(seatCell(seat)))) {
      add(`${path}.seats.${index}`, "footprint-seat", "A seat lies inside one of the footprint's cells.");
    }
  });
  validateHelperEntityBudget(config, path, add);

  // Beds are cells, not helper entities (lying is a client presentation, no entity of its own): no helper budget applies.
  const beds = bedList(config.beds, `${path}.beds`, add);
  beds?.forEach((bed, index) => {
    if (footprint && !occupied.has(cellKey(bed))) {
      add(`${path}.beds.${index}`, "footprint-bed", "A bed lies inside one of the footprint's cells.");
    }
  });
  return { blocking, hitboxes, seats, beds };
}

/** A grid cannot turn by an eighth: diagonal furniture keeps its geometry on the anchor's vertical axis. */
function validateDiagonalGeometry(
  path: string,
  footprint: Cell[] | undefined,
  placed: { blocking?: Cell[]; hitboxes?: Hitbox[]; seats?: Seat[]; beds?: Bed[] },
  add: Add,
): void {
  const offAxis = [
    ...(footprint ?? []),
    ...(placed.blocking ?? []),
    ...(placed.hitboxes ?? []),
    ...(placed.seats ?? []),
  ].some((entry) => entry.x !== 0 || entry.z !== 0);
  if (offAxis) {
    add(
      `${path}.rotation`,
      "rotation-geometry",
      "Diagonal furniture keeps its footprint, blocking cells, hitboxes and seats on the anchor's vertical axis (x and z are 0).",
    );
  }
  // A sleeper lies along a cardinal direction: no bed turns by an eighth, even on the anchor's axis.
  if (placed.beds?.length)
    add(
      `${path}.rotation`,
      "rotation-geometry",
      "Diagonal furniture has no beds: a bed lies along a cardinal direction.",
    );
}

/**
 * `authored` may omit every field (all faces, no filters, cardinal rotation, the anchor alone, no blocking cell, one full-block
 * hitbox, no seat, no bed, no storage, no state); `published` states each but `seats`, `beds`, `access`, `storage` and the states
 * (`states`, `initialState`, `transitions`), which stay absent where none was authored. `storage` is the one container an
 * instance owns, in whole rows of nine (at most 54 slots). Both refuse an
 * unknown field. Cells are integer offsets from the anchor, the cell beside the face clicked; a hitbox is an axis-aligned box
 * whose bottom centre is offset from the anchor's bottom centre, and every cell it touches belongs to the footprint; a seat is a
 * point offset the same way, inside a footprint cell, facing in eighths of a turn from the furniture's own facing; a bed is a
 * footprint cell itself, with a cardinal head direction and two flags (skip the night, reset phantoms). The display, the
 * hitboxes and the seats are the instance's helper entities; a bed spawns none. Diagonal rotation turns the display by eighths,
 * never a grid: its footprint, blocking cells, hitboxes, seats and beds lie on the anchor's vertical axis.
 */
export function validateFurnitureProfileConfig(
  config: Record<string, unknown>,
  path: string,
  form: "authored" | "published",
  registries?: BlockProfileRegistries,
): BlockProfileIssue[] {
  const issues: BlockProfileIssue[] = [];
  const add: Add = (at, code, message) => issues.push({ path: at, code, message });
  for (const field of Object.keys(config)) {
    if (!FIELDS.has(field)) add(`${path}.${field}`, "unsupported", `A furniture profile has no "${field}" field.`);
  }

  validateFurnitureFaces(config.faces, form, path, add);
  validateSupportFilters(config.supportFilters, `${path}.supportFilters`, form, registries, add);

  const rotation = config.rotation;
  if (rotation === undefined) {
    if (form === "published") add(`${path}.rotation`, "type", "The rotation must be stated.");
  } else if (!(FURNITURE_ROTATIONS as readonly unknown[]).includes(rotation)) {
    add(`${path}.rotation`, "enum", "The rotation must be fixed, cardinal or diagonal.");
  }

  const footprint = cellList(
    config.footprint,
    `${path}.footprint`,
    form,
    "footprint",
    add,
    DEFAULT_FURNITURE_FOOTPRINT,
  );
  if (footprint) validateFootprintCells(footprint, path, add);
  const placed = validateInsideFootprint(config, path, form, footprint, add);
  if (rotation === "diagonal") validateDiagonalGeometry(path, footprint, placed, add);
  validateAccess(config.access, `${path}.access`, add);
  validateStorage(config.storage, `${path}.storage`, add);
  validateStates(config, path, form, add);
  return issues;
}

/**
 * Optional in both forms: named states a player's admitted click moves the instance through. Each state switches the instance's
 * interaction, seats and storage on or off (published states each; authored defaults to on); exactly one is the initial state;
 * each click transition names its source and destination among them, and at most one leaves a state, so a click never has to
 * choose. A transition may ask for an existing permission. States hold data only: nothing here runs code.
 */
function validateStates(config: Record<string, unknown>, path: string, form: "authored" | "published", add: Add): void {
  const states = config.states;
  const stateful = states !== undefined;
  const listed = Array.isArray(states);
  const keys = new Set<string>();
  if (stateful && !listed) add(`${path}.states`, "type", "States must be a list.");
  if (Array.isArray(states)) {
    if (states.length === 0)
      add(`${path}.states`, "range", "Furniture with states declares at least one (leave states out for none).");
    if (states.length > FURNITURE_PROFILE_LIMITS.states) {
      add(`${path}.states`, "limit", `Furniture has at most ${FURNITURE_PROFILE_LIMITS.states} states.`);
    }
    states.forEach((raw, index) => {
      const at = `${path}.states.${index}`;
      if (!isRecord(raw)) {
        add(at, "type", "A state is an object of its key and what it switches on.");
        return;
      }
      for (const field of Object.keys(raw)) {
        if (!STATE_FIELDS.has(field)) add(`${at}.${field}`, "unsupported", `A state has no "${field}" field.`);
      }
      if (typeof raw.key !== "string" || !FURNITURE_STATE_KEY.test(raw.key)) {
        add(`${at}.key`, "format", "A state key is a namespaced key, such as furniture:open.");
      } else if (keys.has(raw.key)) {
        add(`${at}.key`, "duplicate", `State "${raw.key}" is declared twice.`);
      } else {
        keys.add(raw.key);
      }
      for (const gate of FURNITURE_STATE_GATES) {
        const value = raw[gate];
        if (value === undefined ? form === "published" : typeof value !== "boolean") {
          add(`${at}.${gate}`, "type", `A state's ${gate} is an explicit boolean.`);
        }
      }
    });
  }

  const initial = config.initialState;
  if (!stateful) {
    if (initial !== undefined)
      add(`${path}.initialState`, "state-initial", "Only furniture with states names an initial state.");
  } else if (initial === undefined) {
    add(`${path}.initialState`, "state-initial", "Furniture with states names its initial state.");
  } else if (typeof initial !== "string" || (listed && !keys.has(initial))) {
    add(`${path}.initialState`, "state-reference", "The initial state is one of the furniture's states.");
  }

  const transitions = config.transitions;
  if (transitions === undefined) return;
  if (!stateful) {
    add(`${path}.transitions`, "state-reference", "Only furniture with states has transitions.");
    return;
  }
  if (!Array.isArray(transitions)) {
    add(`${path}.transitions`, "type", "Transitions must be a list.");
    return;
  }
  if (transitions.length > FURNITURE_PROFILE_LIMITS.transitions) {
    add(`${path}.transitions`, "limit", `Furniture has at most ${FURNITURE_PROFILE_LIMITS.transitions} transitions.`);
  }
  const sources = new Set<string>();
  transitions.forEach((raw, index) => {
    const at = `${path}.transitions.${index}`;
    if (!isRecord(raw)) {
      add(at, "type", "A transition is an object of from, to and an optional permission.");
      return;
    }
    for (const field of Object.keys(raw)) {
      if (!TRANSITION_FIELDS.has(field)) add(`${at}.${field}`, "unsupported", `A transition has no "${field}" field.`);
    }
    for (const end of ["from", "to"] as const) {
      const key = raw[end];
      if (typeof key !== "string" || !FURNITURE_STATE_KEY.test(key))
        add(`${at}.${end}`, "format", `A transition's ${end} is a state key.`);
      else if (listed && !keys.has(key))
        add(`${at}.${end}`, "state-reference", `The transition's ${end} is one of the furniture's states.`);
    }
    if (typeof raw.from === "string" && raw.from === raw.to)
      add(at, "range", "A transition changes the state: its from and to differ.");
    if (typeof raw.from === "string") {
      // One click, one transition: two leaving the same state would make the click choose.
      if (sources.has(raw.from)) add(at, "duplicate", `State "${raw.from}" already has a click transition.`);
      sources.add(raw.from);
    }
    if (
      raw.permission !== undefined &&
      (typeof raw.permission !== "string" || !FURNITURE_ACCESS_PERMISSION.test(raw.permission))
    ) {
      add(`${at}.permission`, "format", "A permission is 1-128 letters, digits, dots, underscores or hyphens.");
    }
  });
}

/** Optional in both forms: the one container an instance owns, in whole rows of nine slots. */
function validateStorage(storage: unknown, path: string, add: Add): void {
  if (storage === undefined) return;
  if (!isRecord(storage)) {
    add(path, "type", "Storage must be an object stating its rows.");
    return;
  }
  for (const field of Object.keys(storage)) {
    if (!STORAGE_FIELDS.has(field)) add(`${path}.${field}`, "unsupported", `Storage has no "${field}" field.`);
  }
  const rows = storage.rows;
  if (typeof rows !== "number" || !Number.isInteger(rows) || rows < 1 || rows > FURNITURE_PROFILE_LIMITS.storageRows) {
    add(
      `${path}.rows`,
      "range",
      `Storage is 1 to ${FURNITURE_PROFILE_LIMITS.storageRows} rows of nine slots` +
        ` (at most ${FURNITURE_PROFILE_LIMITS.storageSlots}).`,
    );
  }
}

/**
 * Optional in both forms: who may use an instance, from conditions that already exist (a permission the player holds, a Regions
 * region the player stands in). It names at least one; it never creates an owner or a claim.
 */
function validateAccess(access: unknown, path: string, add: Add): void {
  if (access === undefined) return;
  if (!isRecord(access)) {
    add(path, "type", "Access must be an object naming a permission, a region or both.");
    return;
  }
  for (const field of Object.keys(access)) {
    if (!ACCESS_FIELDS.has(field)) add(`${path}.${field}`, "unsupported", `Access has no "${field}" field.`);
  }
  if (access.permission === undefined && access.region === undefined)
    add(path, "range", "Access names a permission, a region or both.");
  if (
    access.permission !== undefined &&
    (typeof access.permission !== "string" || !FURNITURE_ACCESS_PERMISSION.test(access.permission))
  ) {
    add(`${path}.permission`, "format", "A permission is 1-128 letters, digits, dots, underscores or hyphens.");
  }
  if (
    access.region !== undefined &&
    (typeof access.region !== "string" || !FURNITURE_ACCESS_REGION.test(access.region))
  ) {
    add(
      `${path}.region`,
      "format",
      "A region is a Regions key of 1-128 letters, digits, dots, underscores, colons, slashes or hyphens.",
    );
  }
}

/** The published form of a valid authored profile: every default spelled out, cells in one canonical order. */
export function normalizeFurnitureProfileConfig(config: Record<string, unknown>): Record<string, unknown> {
  const faces = isRecord(config.faces) ? config.faces : {};
  const cells = (value: unknown, fallback: readonly Cell[]) =>
    (Array.isArray(value) ? value.filter(isRecord) : fallback)
      .map((cell) => ({ x: cell.x, y: cell.y, z: cell.z }))
      .sort((left, right) => compareCells(left as Cell, right as Cell));
  return {
    faces: Object.fromEntries(BLOCK_FACES.map((face) => [face, faces[face] ?? true])),
    supportFilters: normalizeSupportFilters(config.supportFilters),
    rotation: config.rotation ?? DEFAULT_FURNITURE_ROTATION,
    footprint: cells(config.footprint, DEFAULT_FURNITURE_FOOTPRINT),
    blocking: cells(config.blocking, []),
    // Hitboxes keep their order: it is the order their entities are spawned in.
    hitboxes: (Array.isArray(config.hitboxes) ? config.hitboxes.filter(isRecord) : [DEFAULT_FURNITURE_HITBOX]).map(
      (box) => ({ x: box.x, y: box.y, z: box.z, width: box.width, height: box.height }),
    ),
    // Seats keep their order too (a seat's index is its entity's), and absent stays absent so earlier profiles keep their revision.
    ...(Array.isArray(config.seats)
      ? {
          seats: config.seats
            .filter(isRecord)
            .map((seat) => ({ x: seat.x, y: seat.y, z: seat.z, facing: seat.facing })),
        }
      : {}),
    // Beds too: absent stays absent so a profile published before beds existed keeps its revision; order kept, as seats.
    ...(Array.isArray(config.beds)
      ? {
          beds: config.beds.filter(isRecord).map((bed) => ({
            x: bed.x,
            y: bed.y,
            z: bed.z,
            facing: bed.facing,
            skipNight: bed.skipNight,
            resetPhantoms: bed.resetPhantoms,
          })),
        }
      : {}),
    // Absent stays absent: a profile published before access existed keeps its revision.
    ...(isRecord(config.access)
      ? {
          access: {
            ...(config.access.permission !== undefined ? { permission: config.access.permission } : {}),
            ...(config.access.region !== undefined ? { region: config.access.region } : {}),
          },
        }
      : {}),
    // Storage too: a profile published before it existed keeps its revision.
    ...(isRecord(config.storage) ? { storage: { rows: config.storage.rows } } : {}),
    // States and transitions likewise; both are keyed, so each is published in key order with every gate spelled out.
    ...(Array.isArray(config.states)
      ? {
          states: config.states
            .filter(isRecord)
            .map((state) => ({
              key: state.key,
              ...Object.fromEntries(FURNITURE_STATE_GATES.map((gate) => [gate, state[gate] ?? true])),
            }))
            .sort((left, right) => compareText(left.key, right.key)),
        }
      : {}),
    ...(config.initialState !== undefined ? { initialState: config.initialState } : {}),
    ...(Array.isArray(config.transitions)
      ? {
          transitions: config.transitions
            .filter(isRecord)
            .map((transition) => ({
              from: transition.from,
              to: transition.to,
              ...(transition.permission !== undefined ? { permission: transition.permission } : {}),
            }))
            .sort((left, right) => compareText(left.from, right.from)),
        }
      : {}),
  };
}

function compareText(left: unknown, right: unknown): number {
  const a = String(left);
  const b = String(right);
  return a < b ? -1 : a > b ? 1 : 0;
}

/** A version 2 configuration in its published form; any other version was refused before this and is left as it is. */
export function normalizeFurnitureCapabilityConfig(
  version: unknown,
  config: Record<string, unknown>,
): Record<string, unknown> {
  return version === FURNITURE_PROFILE_VERSION ? normalizeFurnitureProfileConfig(config) : config;
}

/** The cells, when the list itself is usable (each malformed cell is reported); undefined when it is absent or not a list. */
function cellList(
  value: unknown,
  path: string,
  form: "authored" | "published",
  name: string,
  add: Add,
  fallback: readonly Cell[],
): Cell[] | undefined {
  if (value === undefined) {
    if (form === "published") add(path, "type", `The ${name} must list its cells (an empty list for none).`);
    return form === "authored" ? [...fallback] : undefined;
  }
  if (!Array.isArray(value)) {
    add(path, "type", `The ${name} must be a list of cells.`);
    return undefined;
  }
  const cells: Cell[] = [];
  const seen = new Set<string>();
  value.forEach((raw, index) => {
    const at = `${path}.${index}`;
    if (!isRecord(raw)) {
      add(at, "type", "A cell is an object of x, y and z.");
      return;
    }
    for (const field of Object.keys(raw)) {
      if (!CELL_FIELDS.has(field)) add(`${at}.${field}`, "unsupported", `A cell has no "${field}" field.`);
    }
    let valid = true;
    for (const axis of ["x", "y", "z"] as const) {
      const coordinate = raw[axis];
      if (
        typeof coordinate !== "number" ||
        !Number.isInteger(coordinate) ||
        Math.abs(coordinate) > FURNITURE_PROFILE_LIMITS.cellOffset
      ) {
        add(
          `${at}.${axis}`,
          "range",
          `A cell's ${axis} is an integer between -${FURNITURE_PROFILE_LIMITS.cellOffset} and ${FURNITURE_PROFILE_LIMITS.cellOffset}.`,
        );
        valid = false;
      }
    }
    if (!valid) return;
    const cell = { x: raw.x as number, y: raw.y as number, z: raw.z as number };
    if (seen.has(cellKey(cell))) {
      add(at, "duplicate", "This cell is listed twice.");
      return;
    }
    seen.add(cellKey(cell));
    cells.push(cell);
  });
  return cells;
}

function hitboxList(value: unknown, path: string, form: "authored" | "published", add: Add): Hitbox[] | undefined {
  if (value === undefined) {
    if (form === "published") add(path, "type", "The hitboxes must be listed.");
    return form === "authored" ? [{ ...DEFAULT_FURNITURE_HITBOX }] : undefined;
  }
  if (!Array.isArray(value)) {
    add(path, "type", "The hitboxes must be a list.");
    return undefined;
  }
  if (value.length === 0) add(path, "range", "Furniture has at least one hitbox: it is what a player interacts with.");
  if (value.length > FURNITURE_PROFILE_LIMITS.hitboxes) {
    add(
      path,
      "limit",
      `Furniture owns at most ${FURNITURE_PROFILE_LIMITS.helperEntities} helper entities: its display and` +
        ` ${FURNITURE_PROFILE_LIMITS.hitboxes} hitboxes.`,
    );
  }
  const boxes: Hitbox[] = [];
  value.forEach((raw, index) => {
    const at = `${path}.${index}`;
    if (!isRecord(raw)) {
      add(at, "type", "A hitbox is an object of x, y, z, width and height.");
      return;
    }
    for (const field of Object.keys(raw)) {
      if (!HITBOX_FIELDS.has(field)) add(`${at}.${field}`, "unsupported", `A hitbox has no "${field}" field.`);
    }
    let valid = true;
    for (const axis of ["x", "y", "z"] as const) {
      const offset = raw[axis];
      if (
        typeof offset !== "number" ||
        !Number.isFinite(offset) ||
        Math.abs(offset) > FURNITURE_PROFILE_LIMITS.hitboxOffset
      ) {
        add(
          `${at}.${axis}`,
          "range",
          `A hitbox's ${axis} is a number between -${FURNITURE_PROFILE_LIMITS.hitboxOffset} and ${FURNITURE_PROFILE_LIMITS.hitboxOffset}.`,
        );
        valid = false;
      }
    }
    for (const size of ["width", "height"] as const) {
      const extent = raw[size];
      if (
        typeof extent !== "number" ||
        !Number.isFinite(extent) ||
        extent <= 0 ||
        extent > FURNITURE_PROFILE_LIMITS.hitboxSize
      ) {
        add(
          `${at}.${size}`,
          "range",
          `A hitbox's ${size} is greater than 0 and at most ${FURNITURE_PROFILE_LIMITS.hitboxSize}.`,
        );
        valid = false;
      }
    }
    if (valid)
      boxes.push({
        x: raw.x as number,
        y: raw.y as number,
        z: raw.z as number,
        width: raw.width as number,
        height: raw.height as number,
      });
  });
  return boxes;
}

/** The seats, each malformed one reported; none when absent (optional in both forms); undefined when it is not a list. */
function seatList(value: unknown, path: string, add: Add): Seat[] | undefined {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    add(path, "type", "The seats must be a list.");
    return undefined;
  }
  if (value.length > FURNITURE_PROFILE_LIMITS.seats)
    add(path, "limit", `Furniture has at most ${FURNITURE_PROFILE_LIMITS.seats} seats.`);
  const seats: Seat[] = [];
  const seen = new Set<string>();
  value.forEach((raw, index) => {
    const at = `${path}.${index}`;
    if (!isRecord(raw)) {
      add(at, "type", "A seat is an object of x, y, z and facing.");
      return;
    }
    for (const field of Object.keys(raw)) {
      if (!SEAT_FIELDS.has(field)) add(`${at}.${field}`, "unsupported", `A seat has no "${field}" field.`);
    }
    let valid = true;
    for (const axis of ["x", "y", "z"] as const) {
      const offset = raw[axis];
      if (
        typeof offset !== "number" ||
        !Number.isFinite(offset) ||
        Math.abs(offset) > FURNITURE_PROFILE_LIMITS.seatOffset
      ) {
        add(
          `${at}.${axis}`,
          "range",
          `A seat's ${axis} is a number between -${FURNITURE_PROFILE_LIMITS.seatOffset} and ${FURNITURE_PROFILE_LIMITS.seatOffset}.`,
        );
        valid = false;
      }
    }
    const facing = raw.facing;
    if (
      typeof facing !== "number" ||
      !Number.isInteger(facing) ||
      facing < 0 ||
      facing >= FURNITURE_PROFILE_LIMITS.seatFacings
    ) {
      add(
        `${at}.facing`,
        "range",
        `A seat's facing is a whole number of eighths of a turn, 0 to ${FURNITURE_PROFILE_LIMITS.seatFacings - 1}.`,
      );
      valid = false;
    }
    if (!valid) return;
    const seat = { x: raw.x as number, y: raw.y as number, z: raw.z as number, facing: facing as number };
    if (seen.has(cellKey(seat))) {
      add(at, "duplicate", "Two seats stand at this point.");
      return;
    }
    seen.add(cellKey(seat));
    seats.push(seat);
  });
  return seats;
}

/** The beds, each malformed one reported; none when absent (optional in both forms); undefined when it is not a list. A bed's
 * x/y/z is already an integer footprint cell — the vanilla client snaps to a block, so lying is never at a fractional point;
 * an importer rounds a fractional offset to a cell before it reaches here (`seatCell`). */
function bedList(value: unknown, path: string, add: Add): Bed[] | undefined {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    add(path, "type", "The beds must be a list.");
    return undefined;
  }
  if (value.length > FURNITURE_PROFILE_LIMITS.beds)
    add(path, "limit", `Furniture has at most ${FURNITURE_PROFILE_LIMITS.beds} beds.`);
  const beds: Bed[] = [];
  const seen = new Set<string>();
  value.forEach((raw, index) => {
    const at = `${path}.${index}`;
    if (!isRecord(raw)) {
      add(at, "type", "A bed is an object of x, y, z, facing, skipNight and resetPhantoms.");
      return;
    }
    for (const field of Object.keys(raw)) {
      if (!BED_FIELDS.has(field)) add(`${at}.${field}`, "unsupported", `A bed has no "${field}" field.`);
    }
    let valid = true;
    for (const axis of ["x", "y", "z"] as const) {
      const coordinate = raw[axis];
      if (
        typeof coordinate !== "number" ||
        !Number.isInteger(coordinate) ||
        Math.abs(coordinate) > FURNITURE_PROFILE_LIMITS.cellOffset
      ) {
        add(
          `${at}.${axis}`,
          "range",
          `A bed's ${axis} is an integer between -${FURNITURE_PROFILE_LIMITS.cellOffset} and ${FURNITURE_PROFILE_LIMITS.cellOffset}.`,
        );
        valid = false;
      }
    }
    const facing = raw.facing;
    if (typeof facing !== "number" || !(FURNITURE_BED_FACINGS as readonly unknown[]).includes(facing)) {
      add(`${at}.facing`, "range", "A bed's facing is cardinal: 0, 2, 4 or 6 eighths of a turn.");
      valid = false;
    }
    for (const flag of ["skipNight", "resetPhantoms"] as const) {
      if (typeof raw[flag] !== "boolean") {
        add(`${at}.${flag}`, "type", `A bed's ${flag} is an explicit boolean.`);
        valid = false;
      }
    }
    if (!valid) return;
    const bed = {
      x: raw.x as number,
      y: raw.y as number,
      z: raw.z as number,
      facing: facing as number,
      skipNight: raw.skipNight as boolean,
      resetPhantoms: raw.resetPhantoms as boolean,
    };
    if (seen.has(cellKey(bed))) {
      add(at, "duplicate", "Two beds share this cell.");
      return;
    }
    seen.add(cellKey(bed));
    beds.push(bed);
  });
  return beds;
}

/**
 * The cells whose inside a hitbox overlaps. A cell spans half a block either side of its centre on x and z and one block up
 * from its floor; a box touching a cell's face only does not enter it. The plugin's record computes the same set, and the
 * Nexo/Oraxen importer derives a footprint from it.
 */
export function touchedCells(box: Hitbox): Cell[] {
  const range = (low: number, high: number, below: number, above: number) => {
    const found: number[] = [];
    for (let cell = -8; cell <= 8; cell++) if (low < cell + above && high > cell - below) found.push(cell);
    return found;
  };
  const xs = range(box.x - box.width / 2, box.x + box.width / 2, 0.5, 0.5);
  const ys = range(box.y, box.y + box.height, 0, 1);
  const zs = range(box.z - box.width / 2, box.z + box.width / 2, 0.5, 0.5);
  return xs.flatMap((x) => ys.flatMap((y) => zs.map((z) => ({ x, y, z }))));
}

/** The cell a seat's point lies in; a point on a face between two cells belongs to the one toward +x, +y or +z. The plugin's
 * record computes the same cell. */
export function seatCell(point: Cell): Cell {
  return { x: Math.floor(point.x + 0.5), y: Math.floor(point.y), z: Math.floor(point.z + 0.5) };
}

function compareCells(left: Cell, right: Cell): number {
  return left.y - right.y || left.z - right.z || left.x - right.x;
}

function cellKey(cell: Cell): string {
  return `${cell.x},${cell.y},${cell.z}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

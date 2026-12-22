import type { ContentCapabilityV2, NamespacedKey } from "../content-definition-v2";
import {
  DEFAULT_FURNITURE_HITBOX,
  FURNITURE_CAPABILITY,
  FURNITURE_PROFILE_LIMITS,
  FURNITURE_PROFILE_VERSION,
  seatCell,
  touchedCells,
  validateFurnitureProfileConfig,
  type FurnitureBed as Bed,
  type FurnitureCell as Cell,
  type FurnitureHitbox as Hitbox,
  type FurnitureSeat as Seat,
} from "../furniture-profile";
import type { ItemInteractionBinding } from "../item-interactions";
import { isRecord } from "./external-item-source";
import { ItemGraphBuilder } from "./graph";

/** The report lines the furniture mapping writes; `convert.ts`'s report satisfies it. */
export interface FurnitureReport {
  mapped(key: string, detail: string): void;
  approximated(key: string, code: string, detail: string): void;
  dropped(key: string, code: string, detail: string): void;
  refused(key: string, code: string, detail: string): void;
  retract(prefix: string): void;
}

export interface ConvertedFurniture {
  capability: ContentCapabilityV2;
  /** Bindings rooted on the placed furniture (state sounds); click actions are converted by the caller. */
  bindings: ItemInteractionBinding[];
  /** `clickActions` entries, for the caller's action converter on `theatron:item.furniture-interact`. */
  clickActions: Array<{ key: string; entry: Record<string, unknown> }>;
}

export const DOOR_CLOSED = "door:closed";
export const DOOR_OPEN = "door:open";

/** Keys with no Theatron counterpart, and why: reported, never silently lost. */
const DROPPED: Record<string, string> = {
  type: "Theatron shows furniture with an item display; the entity type is not chosen.",
  properties: "Display transformations: Theatron uses the model's `fixed` pose.",
  display_entity_properties: "Display transformations: Theatron uses the model's `fixed` pose.",
  armor_stand_properties: "Theatron does not use armor stands.",
  small: "Theatron does not use armor stands.",
  drop: "Removing the furniture always returns its item.",
  block_sounds: "Place and break sounds not converted.",
  jukebox: "Furniture jukebox not supported.",
  light: "Furniture lights not supported.",
  lights: "Furniture lights not supported.",
  blocklocker: "BlockLocker integration not supported.",
  evolution: "Evolution over time not supported.",
  stages: "Growth stages not supported.",
  initial_stage: "Growth stages not supported.",
  modelengine_id: "ModelEngine is not a Theatron provider.",
  hardness: "Furniture is removed with a click; no hardness.",
  waterloggable: "Waterlogged furniture not supported.",
  farmland_required: "Support constraint not converted.",
  farmblock_required: "Support constraint not converted.",
  item: "The furniture shows its own item's model.",
  text_entity: "Furniture text not supported.",
  text_entities: "Furniture text not supported.",
  connectable: "Connectable furniture not supported.",
};
const HANDLED = new Set([
  "barrier",
  "barriers",
  "hitbox",
  "hitboxes",
  "seat",
  "seats",
  "bed",
  "beds",
  "rotatable",
  "restricted_rotation",
  "limited_placing",
  "storage",
  "door",
  "clickActions",
  "click_actions",
]);

/**
 * Nexo's and Oraxen's `Mechanics.furniture` → the `theatron:furniture` profile (version 2). Barriers become blocking cells,
 * interaction hitboxes and seats keep their offsets, `bed`/`beds` round to footprint cells the same way, the footprint is every
 * cell any of them occupies, `restricted_rotation` picks the placement rotation, `limited_placing` the faces, `storage` the
 * container and Nexo's `door` two click states. Returns null, with a refused line, when the result is not a valid profile.
 */
export function convertFurniture(
  key: string,
  config: Record<string, unknown>,
  itemKey: string,
  report: FurnitureReport,
): ConvertedFurniture | null {
  const nexoHitbox =
    isRecord(config.hitbox) &&
    ["barriers", "barrier", "interactions", "shulkers", "ghast"].some((k) => k in (config.hitbox as object));
  const hitboxSection = nexoHitbox ? (config.hitbox as Record<string, unknown>) : {};

  // Blocking cells: Oraxen's `barrier`/`barriers`, Nexo's `hitbox.barriers`.
  const blocking: Cell[] = [];
  const addCells = (at: string, raw: unknown) => {
    for (const [index, entry] of (Array.isArray(raw) ? raw : [raw]).entries()) {
      const cells = parseCells(entry);
      if (!cells)
        report.refused(
          `${at}${Array.isArray(raw) ? `.${index}` : ""}`,
          "invalid-value",
          `Unreadable cell: ${JSON.stringify(entry)}.`,
        );
      else for (const cell of cells) if (!blocking.some((c) => sameCell(c, cell))) blocking.push(cell);
    }
  };
  if (config.barrier === true) blocking.push({ x: 0, y: 0, z: 0 });
  if (config.barriers !== undefined) addCells(`${key}.barriers`, config.barriers);
  if (hitboxSection.barrier !== undefined) addCells(`${key}.hitbox.barrier`, hitboxSection.barrier);
  if (hitboxSection.barriers !== undefined) addCells(`${key}.hitbox.barriers`, hitboxSection.barriers);
  if (blocking.length)
    report.mapped(nexoHitbox ? `${key}.hitbox.barriers` : `${key}.barriers`, `${blocking.length} blocking cells.`);
  for (const other of ["shulkers", "ghast"]) {
    if (hitboxSection[other] !== undefined)
      report.refused(
        `${key}.hitbox.${other}`,
        "unsupported-hitbox",
        `Hitbox ${other} not supported: use barriers for collision.`,
      );
  }

  // Interaction hitboxes: Nexo's `hitbox.interactions`, Oraxen's `hitboxes` list or single `hitbox: { width, height }`.
  let hitboxes: Hitbox[] = [];
  const hitboxKey = nexoHitbox
    ? `${key}.hitbox.interactions`
    : Array.isArray(config.hitboxes)
      ? `${key}.hitboxes`
      : `${key}.hitbox`;
  const hitboxList = nexoHitbox ? hitboxSection.interactions : config.hitboxes;
  if (Array.isArray(hitboxList)) {
    hitboxList.forEach((entry, index) => {
      const box = parseHitbox(entry);
      if (box) hitboxes.push(box);
      else report.refused(`${hitboxKey}.${index}`, "invalid-value", `Unreadable hitbox: ${JSON.stringify(entry)}.`);
    });
  } else if (!nexoHitbox && isRecord(config.hitbox)) {
    const width = num(config.hitbox.width, 1),
      height = num(config.hitbox.height, 1);
    if (width > 0 && height > 0) hitboxes.push({ x: 0, y: 0, z: 0, width, height });
  }
  if (hitboxes.length) report.mapped(hitboxKey, `${hitboxes.length} hitbox d'interazione.`);

  // Seats: `seat`/`seats` as "x,y,z [yaw]", or Oraxen's legacy `seat: { height, yaw }`.
  const seats: Seat[] = [];
  const seatKey = config.seats !== undefined ? `${key}.seats` : `${key}.seat`;
  const seatEntries = Array.isArray(config.seats) ? config.seats : config.seat !== undefined ? [config.seat] : [];
  let lifted = false;
  seatEntries.forEach((entry, index) => {
    const seat = parseSeat(entry);
    const at = Array.isArray(config.seats) ? `${seatKey}.${index}` : seatKey;
    if (!seat) {
      report.refused(at, "invalid-value", `Unreadable seat: ${JSON.stringify(entry)}.`);
      return;
    }
    // A seat below the anchor would claim the block the furniture stands on.
    if (seat.y < 0) {
      seat.y = 0;
      lifted = true;
    }
    if (!seats.some((s) => sameCell(s, seat))) seats.push(seat);
  });
  if (seats.length) {
    if (lifted)
      report.approximated(seatKey, "seat-height", `${seats.length} seats; those below the base are raised to y = 0.`);
    else report.mapped(seatKey, `${seats.length} sedute.`);
  }

  // Beds: Nexo's `bed`/`beds` as "x,y,z [skipNight] [resetPhantoms]"; flags default true (a normal bed). Nexo has no bed
  // direction, so facing always defaults to 0 (+z) and the line says so.
  const beds: Bed[] = [];
  const bedKey = config.beds !== undefined ? `${key}.beds` : `${key}.bed`;
  // Every entry is read, whichever key and shape carries it: `bed` and `beds` together, and `beds` as one string.
  const bedEntries: Array<{ entry: unknown; at: string }> = [
    ...(config.bed !== undefined ? [{ entry: config.bed, at: `${key}.bed` }] : []),
    ...(Array.isArray(config.beds)
      ? config.beds.map((entry, index) => ({ entry, at: `${key}.beds.${index}` }))
      : config.beds !== undefined
        ? [{ entry: config.beds, at: `${key}.beds` }]
        : []),
  ];
  let bedRounded = false;
  bedEntries.forEach(({ entry, at }) => {
    const parsed = parseBed(entry);
    if (!parsed) {
      report.refused(at, "invalid-value", `Unreadable bed: ${JSON.stringify(entry)}.`);
      return;
    }
    if (parsed.approximatedCell) bedRounded = true;
    const bed: Bed = { ...parsed.cell, facing: 0, skipNight: parsed.skipNight, resetPhantoms: parsed.resetPhantoms };
    // One sleeper per cell: a second entry rounding to a taken cell is reported, never merged silently.
    if (beds.some((b) => sameCell(b, bed)))
      report.dropped(at, "duplicate", `Bed in the same cell as another (${bed.x},${bed.y},${bed.z}): ignored.`);
    else beds.push(bed);
  });
  if (beds.length) {
    report.mapped(bedKey, `${beds.length} letti.`);
    if (bedRounded) report.approximated(bedKey, "bed-cell", "Fractional offset: rounded to the nearest cell.");
    report.approximated(bedKey, "bed-facing", "Nexo does not specify the bed's direction: head toward +z (facing 0).");
  }

  // Theatron needs one hitbox at least: barriers-only furniture gets one per barrier, as Oraxen lets a barrier be clicked.
  if (!hitboxes.length) {
    const budget = Math.min(
      FURNITURE_PROFILE_LIMITS.hitboxes,
      FURNITURE_PROFILE_LIMITS.helperEntities - 1 - seats.length,
    );
    if (!blocking.length) hitboxes = [{ ...DEFAULT_FURNITURE_HITBOX }];
    else if (blocking.length <= budget) {
      hitboxes = blocking.map((cell) => ({ ...cell, width: 1, height: 1 }));
      report.approximated(
        `${key}.hitbox`,
        "barrier-hitbox",
        "No interaction hitbox: a one-block hitbox on every blocking cell.",
      );
    } else {
      hitboxes = [{ ...DEFAULT_FURNITURE_HITBOX }];
      report.approximated(
        `${key}.hitbox`,
        "barrier-hitbox",
        "No interaction hitbox: a single hitbox on the anchor (too many blocking cells).",
      );
    }
  }

  // Footprint: every cell something of the furniture occupies, the anchor always first.
  const footprint: Cell[] = [{ x: 0, y: 0, z: 0 }];
  const occupy = (cell: Cell) => {
    if (!footprint.some((c) => sameCell(c, cell))) footprint.push(cell);
  };
  blocking.forEach(occupy);
  hitboxes.forEach((box) => touchedCells(box).forEach(occupy));
  seats.forEach((seat) => occupy(seatCell(seat)));
  beds.forEach((bed) => occupy({ x: bed.x, y: bed.y, z: bed.z }));

  // Rotation: Oraxen/Nexo snap placement to eighths (STRICT, the default) or quarters (VERY_STRICT).
  const restricted =
    typeof config.restricted_rotation === "string" ? config.restricted_rotation.toUpperCase() : "STRICT";
  let rotation: "fixed" | "cardinal" | "diagonal" = restricted === "VERY_STRICT" ? "cardinal" : "diagonal";
  if (restricted === "NONE")
    report.approximated(`${key}.restricted_rotation`, "rotation", "Free rotation reduced to eight directions.");
  else if ("restricted_rotation" in config)
    report.mapped(`${key}.restricted_rotation`, `Rotation ${rotation === "cardinal" ? "by 90°" : "by 45°"}.`);
  const offAxis = [...footprint, ...hitboxes, ...seats, ...beds].some((entry) => entry.x !== 0 || entry.z !== 0);
  if (rotation === "diagonal" && (offAxis || beds.length)) {
    rotation = "cardinal";
    report.approximated(
      `${key}.restricted_rotation`,
      "rotation",
      beds.length
        ? "A bed lies along a cardinal direction: it turns by 90°, not by 45°."
        : "Furniture wider than one block: it turns by 90°, not by 45°.",
    );
  }
  if (config.rotatable === true)
    report.dropped(`${key}.rotatable`, "no-runtime-meaning", "Rotating furniture after placement is not supported.");
  else if ("rotatable" in config) report.dropped(`${key}.rotatable`, "no-runtime-meaning", "No meaning in Theatron.");

  // Faces: `limited_placing` floor / wall / roof, each true by default.
  const profile: Record<string, unknown> = { rotation, footprint, blocking, hitboxes };
  if (isRecord(config.limited_placing)) {
    const placing = config.limited_placing;
    const faces = { floor: placing.floor !== false, wall: placing.wall !== false, ceiling: placing.roof !== false };
    profile.faces = faces;
    const allowed = [faces.floor && "floor", faces.wall && "wall", faces.ceiling && "ceiling"].filter(Boolean);
    report.mapped(`${key}.limited_placing`, `Placeable on: ${allowed.join(", ") || "no face"}.`);
    for (const sub of Object.keys(placing)) {
      if (!["floor", "wall", "roof"].includes(sub))
        report.dropped(`${key}.limited_placing.${sub}`, "support-filter", "Support block filters not converted.");
    }
  }
  if (seats.length) profile.seats = seats;
  if (beds.length) profile.beds = beds;

  // Storage: the one container an instance owns.
  if (isRecord(config.storage)) {
    const type = typeof config.storage.type === "string" ? config.storage.type.toUpperCase() : "STORAGE";
    if (type === "STORAGE") {
      const rows = Math.min(FURNITURE_PROFILE_LIMITS.storageRows, Math.max(1, Math.round(num(config.storage.rows, 6))));
      profile.storage = { rows };
      if (rows !== config.storage.rows && config.storage.rows !== undefined)
        report.approximated(`${key}.storage`, "clamped", `Container with ${rows} rows (1–6).`);
      else report.mapped(`${key}.storage`, `Container with ${rows} rows.`);
      for (const sub of Object.keys(config.storage)) {
        if (!["type", "rows"].includes(sub))
          report.dropped(
            `${key}.storage.${sub}`,
            "no-runtime-meaning",
            "Container title, sounds and animations not converted.",
          );
      }
    } else
      report.refused(
        `${key}.storage`,
        "unsupported-storage",
        `Container ${type} not supported: only STORAGE, shared by everyone.`,
      );
  }

  // Nexo's door: two states a click toggles, with its sounds on the state change.
  const bindings: ItemInteractionBinding[] = [];
  if (isRecord(config.door)) {
    const door = config.door;
    profile.states = [{ key: DOOR_CLOSED }, { key: DOOR_OPEN }];
    profile.initialState = DOOR_CLOSED;
    profile.transitions = [
      { from: DOOR_CLOSED, to: DOOR_OPEN },
      { from: DOOR_OPEN, to: DOOR_CLOSED },
    ];
    for (const [sound, into] of [
      ["open_sound", DOOR_OPEN],
      ["close_sound", DOOR_CLOSED],
    ] as const) {
      if (typeof door[sound] !== "string" || !door[sound]) continue;
      const builder = new ItemGraphBuilder(itemKey, `import:door-${into === DOOR_OPEN ? "open" : "close"}`).root(
        "theatron:item.furniture-state",
        { into },
        false,
      );
      builder.action("theatron:player.sound", { soundKey: soundKey(door[sound] as string) });
      bindings.push(builder.build());
      report.mapped(`${key}.door.${sound}`, `theatron:player.sound on entering ${into}.`);
    }
    report.approximated(
      `${key}.door`,
      "door-states",
      "Door as two states (closed/open) switched by click; the model does not move.",
    );
    for (const sub of Object.keys(door)) {
      if (!["open_sound", "close_sound"].includes(sub))
        report.dropped(`${key}.door.${sub}`, "no-runtime-meaning", "Door movement, hitbox and timing not converted.");
    }
  }

  const clickActions: ConvertedFurniture["clickActions"] = [];
  const clicks = config.clickActions ?? config.click_actions;
  if (Array.isArray(clicks))
    clicks.forEach((entry, index) => {
      const at = `${key}.${"clickActions" in config ? "clickActions" : "click_actions"}.${index}`;
      if (isRecord(entry)) clickActions.push({ key: at, entry });
      else report.refused(at, "invalid-value", "Unreadable click action.");
    });

  for (const sub of Object.keys(config)) {
    if (HANDLED.has(sub)) continue;
    const why = DROPPED[sub];
    if (why) report.dropped(`${key}.${sub}`, "no-runtime-meaning", why);
    else report.dropped(`${key}.${sub}`, "unknown-key", "Unknown key, ignored.");
  }

  const issues = validateFurnitureProfileConfig(profile, "furniture", "authored");
  if (issues.length) {
    report.retract(key);
    report.refused(
      key,
      "furniture-profile",
      `Furniture cannot be converted: ${issues
        .slice(0, 3)
        .map((issue) => `${issue.path} — ${issue.message}`)
        .join("; ")}`,
    );
    return null;
  }
  report.mapped(
    key,
    `theatron:furniture v2: ${footprint.length} celle, ${hitboxes.length} hitbox, rotazione ${rotation}.`,
  );
  return {
    capability: { id: FURNITURE_CAPABILITY as NamespacedKey, version: FURNITURE_PROFILE_VERSION, config: profile },
    bindings,
    clickActions,
  };
}

/** "x,y,z" with optional integer ranges ("1,0..2,0"), "origin", or `{ x, y, z }`; null when unreadable. */
function parseCells(raw: unknown): Cell[] | null {
  if (raw === "origin") return [{ x: 0, y: 0, z: 0 }];
  if (isRecord(raw)) {
    const cell = { x: raw.x ?? 0, y: raw.y ?? 0, z: raw.z ?? 0 };
    return [cell.x, cell.y, cell.z].every((v) => Number.isInteger(v)) ? [cell as Cell] : null;
  }
  if (typeof raw !== "string") return null;
  const axes = raw.split(",").map((part) => part.trim());
  if (axes.length !== 3) return null;
  const values = axes.map((part) => {
    const range = /^(-?\d+)\.\.(-?\d+)$/.exec(part);
    if (range) {
      const [low, high] = [Number(range[1]), Number(range[2])].sort((a, b) => a - b) as [number, number];
      return high - low > 8 ? null : Array.from({ length: high - low + 1 }, (_, i) => low + i);
    }
    return /^-?\d+$/.test(part) ? [Number(part)] : null;
  });
  if (values.some((v) => !v)) return null;
  const [xs, ys, zs] = values as [number[], number[], number[]];
  return xs.flatMap((x) => ys.flatMap((y) => zs.map((z) => ({ x, y, z }))));
}

/** "x,y,z width,height" (Nexo `hitbox.interactions`, Oraxen `hitboxes`). */
function parseHitbox(raw: unknown): Hitbox | null {
  if (typeof raw !== "string") return null;
  const parts = raw
    .trim()
    .replace(/\s*,\s*/g, ",")
    .split(/\s+/);
  if (parts.length !== 2) return null;
  const offset = parts[0]!.split(",").map(Number),
    size = parts[1]!.split(",").map(Number);
  if (
    offset.length !== 3 ||
    size.length !== 2 ||
    [...offset, ...size].some((v) => !Number.isFinite(v)) ||
    size.some((v) => v <= 0)
  )
    return null;
  return { x: offset[0]!, y: offset[1]!, z: offset[2]!, width: size[0]!, height: size[1]! };
}

/** "x,y,z [yaw]", or Oraxen's legacy `{ height, yaw }` whose seat sits at height − 1, as Oraxen places it. */
function parseSeat(raw: unknown): Seat | null {
  if (isRecord(raw)) {
    if (typeof raw.height !== "number") return null;
    return { x: 0, y: raw.height - 1, z: 0, facing: facing(raw.yaw) };
  }
  if (typeof raw !== "string") return null;
  const parts = raw
    .trim()
    .replace(/\s*,\s*/g, ",")
    .split(/\s+/);
  if (parts.length < 1 || parts.length > 2) return null;
  const offset = parts[0]!.split(",").map(Number);
  if (offset.length !== 3 || offset.some((v) => !Number.isFinite(v))) return null;
  const yaw = parts[1] === undefined ? undefined : Number(parts[1]);
  if (yaw !== undefined && !Number.isFinite(yaw)) return null;
  return { x: offset[0]!, y: offset[1]!, z: offset[2]!, facing: facing(yaw) };
}

/** A yaw in degrees, from the furniture's own facing, to the nearest eighth of a turn. */
function facing(yaw: unknown): number {
  return typeof yaw === "number" && Number.isFinite(yaw) ? ((Math.round(yaw / 45) % 8) + 8) % 8 : 0;
}

/**
 * "x,y,z [skipNight] [resetPhantoms]" (Nexo's `bed`/`beds`, both dialects): the offset rounds to a footprint cell with the
 * seats' own rule (`seatCell`); `approximatedCell` says whether that rounded anything. Missing flags default to `true` (a
 * normal bed, per Nexo's docs); a bench-like bed spells out `false false`.
 */
function parseBed(
  raw: unknown,
): { cell: Cell; approximatedCell: boolean; skipNight: boolean; resetPhantoms: boolean } | null {
  if (typeof raw !== "string") return null;
  const parts = raw
    .trim()
    .replace(/\s*,\s*/g, ",")
    .split(/\s+/);
  if (parts.length < 1 || parts.length > 3) return null;
  const offset = parts[0]!.split(",").map(Number);
  if (offset.length !== 3 || offset.some((v) => !Number.isFinite(v))) return null;
  const flags: boolean[] = [];
  for (const part of parts.slice(1)) {
    if (part === "true") flags.push(true);
    else if (part === "false") flags.push(false);
    else return null;
  }
  const point = { x: offset[0]!, y: offset[1]!, z: offset[2]! };
  const cell = seatCell(point);
  return {
    cell,
    approximatedCell: !sameCell(point, cell),
    skipNight: flags[0] ?? true,
    resetPhantoms: flags[1] ?? true,
  };
}

function soundKey(raw: string): string {
  const lower = raw.trim().toLowerCase();
  return lower.includes(":") ? lower : `minecraft:${lower}`;
}

function num(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function sameCell(left: Cell, right: Cell): boolean {
  return left.x === right.x && left.y === right.y && left.z === right.z;
}

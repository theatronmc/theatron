/**
 * THE NPC-KIT CONTRACT — the equipment / objective / inventory shape an authored NPC carries.
 *
 * Single source for the two TypeScript consumers:
 *  - the web authoring editor (`apps/web/.../world-map/inhabitant-model.ts` re-exports this), and
 *  - the engine's population zod schema (`modules/authoring/.../population.module.ts` builds its
 *    enums from these consts and type-checks its inferred output against these types).
 *
 * The plugin (`apps/plugin`, Java, outside the Bun workspace) CANNOT import this. Its hand-written
 * copy in the Regions module's `RegionRuntime`/`NpcSpec` is guarded against drift by the golden fixture
 * `__fixtures__/npc-kit.fixture.json` plus a text-mirror test — not by codegen. When you change a
 * name or an enumerable list here, that test tells you the Java side needs the same edit.
 *
 * Types + pure helpers only, zero zod: this package stays framework-agnostic.
 */

/* ------------------------------------------------------------------ *
 * Equipment — what a character WEARS (six visible slots)
 * ------------------------------------------------------------------ */

/** The six equipment slots, in the order the character sheet lays them out. */
export const EQUIP_SLOTS = ["hand", "offhand", "head", "chest", "legs", "feet"] as const;
export type EquipSlot = (typeof EQUIP_SLOTS)[number];

/**
 * What one inhabitant wears. Each slot holds an item's **key** — `minecraft:oak_log` from the
 * vanilla registry, or a tenant item's own key — and never an item id: a UUID is this database's
 * fact and does not survive the package leaving it (ADR-0014).
 */
export type Equipment = Record<EquipSlot, string | null>;

export const EMPTY_EQUIPMENT: Equipment = {
  hand: null,
  offhand: null,
  head: null,
  chest: null,
  legs: null,
  feet: null,
};

/**
 * Item keys that make a character fight from a DISTANCE instead of walking into melee.
 *
 * The weapon decides, not a separate setting — "se dotato di arco" is the whole rule. The plugin
 * reads the hand slot and makes the same decision from the same list, so the sheet can say what
 * will happen before anyone publishes. **Mirrored by hand in Java — keep the two in step.**
 */
export const RANGED_WEAPONS = [
  "minecraft:bow",
  "minecraft:crossbow",
  "minecraft:trident",
  "minecraft:snowball",
  "minecraft:egg",
] as const;

/** Whether what a character is holding makes it a shooter. Accepts bare or namespaced keys. */
export function isRangedWeapon(itemKey: string | null | undefined): boolean {
  if (!itemKey) return false;
  const key = itemKey.includes(":") ? itemKey : `minecraft:${itemKey}`;
  return (RANGED_WEAPONS as readonly string[]).includes(key);
}

/** Read one equipment object defensively — external, possibly hand-edited data. */
export function readEquipment(raw: unknown): Equipment {
  const src = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const out = { ...EMPTY_EQUIPMENT };
  for (const slot of EQUIP_SLOTS) {
    out[slot] = typeof src[slot] === "string" && src[slot] ? src[slot] : null;
  }
  return out;
}

/** Whether any slot is filled. An all-empty equipment is not a customisation. */
export function hasEquipment(equipment: Equipment | null | undefined): boolean {
  return !!equipment && EQUIP_SLOTS.some((s) => equipment[s] !== null && equipment[s] !== undefined);
}

/* ------------------------------------------------------------------ *
 * Inventory — what a character CARRIES (the bag)
 * ------------------------------------------------------------------ */

/** A player's layout: nine hotbar slots, then three rows of nine. */
export const INVENTORY_SIZE = 36;
export const HOTBAR_SIZE = 9;

/**
 * One stack in a character's bag. Positional and stored sparsely — only the filled slots.
 * `slot` is 0–35 with the hotbar first, exactly as a player sees it. `key` is an item key for the
 * same portability reason the equipment slots are.
 */
export interface InventoryEntry {
  slot: number;
  key: string;
  amount: number;
}

/** The stored/wire form: only the filled slots. */
export type Inventory = InventoryEntry[];

/** Read a bag defensively — external, possibly hand-edited data. Out-of-range slots are dropped. */
export function readInventory(raw: unknown): Inventory {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<number>();
  const out: Inventory = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const e = item as Record<string, unknown>;
    const slot = typeof e.slot === "number" ? Math.floor(e.slot) : -1;
    const key = typeof e.key === "string" ? e.key : "";
    if (slot < 0 || slot >= INVENTORY_SIZE || !key) continue;
    // A duplicate slot is a corrupt bag, not a merge: the first one wins rather than the last,
    // so a re-read of the same data always produces the same bag.
    if (seen.has(slot)) continue;
    seen.add(slot);
    const amount = typeof e.amount === "number" ? Math.max(1, Math.min(64, Math.floor(e.amount))) : 1;
    out.push({ slot, key, amount });
  }
  return out.sort((a, b) => a.slot - b.slot);
}

/** What is in one slot, or null. */
export function inventoryAt(inventory: Inventory, slot: number): InventoryEntry | null {
  return inventory.find((e) => e.slot === slot) ?? null;
}

/** Put something in a slot, or empty it. Returns a new bag, kept sorted by slot. */
export function setInventorySlot(
  inventory: Inventory,
  slot: number,
  entry: { key: string; amount: number } | null,
): Inventory {
  const rest = inventory.filter((e) => e.slot !== slot);
  if (!entry) return rest.sort((a, b) => a.slot - b.slot);
  return [...rest, { slot, key: entry.key, amount: entry.amount }].sort((a, b) => a.slot - b.slot);
}

/* ------------------------------------------------------------------ *
 * Goal — what a character DOES about the things around it
 * ------------------------------------------------------------------ */

export const STANCES = ["ignore", "defend", "hunt"] as const;
export type Stance = (typeof STANCES)[number];

/** The selector meaning "anything hostile", stored unexpanded — see the engine schema for why. */
export const ANY_HOSTILE = "any-hostile";
/** The selector meaning "players". */
export const PLAYERS = "player";

/**
 * What a character does about the things around it. `targets` holds SELECTORS — `any-hostile`,
 * `player`, or a mob id — and is deliberately never expanded into a list of mob ids at authoring
 * time: a scenario that says "attack whatever is hostile" has to keep meaning that on a server
 * whose Minecraft has mobs this one never heard of.
 */
export interface Goal {
  stance: Stance;
  targets: string[];
  rangeBlocks: number;
  /** Whether it can be hurt and killed by what it fights. Off by default, deliberately. */
  vulnerable: boolean;
  /** Whether Citizens should spawn it again after an actual death. */
  respawnEnabled: boolean;
  /** Delay before respawn; ignored when respawnEnabled is false. */
  respawnSeconds: number;
}

export const DEFAULT_GOAL: Goal = {
  stance: "ignore",
  targets: [],
  rangeBlocks: 12,
  vulnerable: false,
  respawnEnabled: false,
  respawnSeconds: 30,
};

/** Read a goal defensively. `null` is meaningful on an inhabitant: "follow the crowd". */
export function readGoal(raw: unknown): Goal | null {
  if (!raw || typeof raw !== "object") return null;
  const g = raw as Record<string, unknown>;
  const stance = STANCES.includes(g.stance as Stance) ? (g.stance as Stance) : "ignore";
  return {
    stance,
    targets: Array.isArray(g.targets) ? g.targets.filter((t): t is string => typeof t === "string") : [],
    rangeBlocks: typeof g.rangeBlocks === "number" ? g.rangeBlocks : 12,
    vulnerable: g.vulnerable === true,
    respawnEnabled: g.respawnEnabled === true,
    respawnSeconds:
      typeof g.respawnSeconds === "number" ? Math.max(1, Math.min(3600, Math.floor(g.respawnSeconds))) : 30,
  };
}

/**
 * Whether an objective can ever make the character fight. A stance with no targets is inert, and
 * that is the engine's rule too: the two have to agree before anything happens, so turning a
 * stance on cannot arm a town by itself.
 */
export function isArmed(goal: Goal | null | undefined): boolean {
  return !!goal && goal.stance !== "ignore" && goal.targets.length > 0;
}

/* ------------------------------------------------------------------ *
 * Patrol — an explicit A/B/n loop, separate from random wandering
 * ------------------------------------------------------------------ */

export interface PatrolPoint {
  x: number;
  y: number | null;
  z: number;
}

export interface PatrolRoute {
  enabled: boolean;
  points: PatrolPoint[];
  pauseSeconds: number;
}

export const DEFAULT_PATROL_ROUTE: PatrolRoute = {
  enabled: false,
  points: [],
  pauseSeconds: 2,
};

function finiteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function readPatrolRoute(raw: unknown): PatrolRoute | null {
  if (!raw || typeof raw !== "object") return null;
  const route = raw as Record<string, unknown>;
  const points = Array.isArray(route.points)
    ? route.points
        .filter((point): point is Record<string, unknown> => !!point && typeof point === "object")
        .map((point) => {
          const x = finiteNumber(point.x);
          const z = finiteNumber(point.z);
          if (x === null || x === undefined || z === null || z === undefined) return null;
          return { x, y: finiteNumber(point.y), z } satisfies PatrolPoint;
        })
        .filter((point): point is PatrolPoint => point !== null && point !== undefined)
        .slice(0, 24)
    : [];
  const pause = finiteNumber(route.pauseSeconds);
  return {
    enabled: route.enabled === true,
    points,
    pauseSeconds: pause === null || pause === undefined ? 2 : Math.max(0, Math.min(120, Math.floor(pause))),
  };
}

export function isPatrolling(route: PatrolRoute | null | undefined): boolean {
  return !!route && route.enabled && route.points.length >= 2;
}

/* ------------------------------------------------------------------ *
 * Appearance — cosmetic / stance fields (Report B batch 1)
 * ------------------------------------------------------------------ */

/**
 * Body stance. `stand` is the default; the others make the NPC static. No "sit": a Citizens
 * player-type NPC has no sitting pose (SITTING is a mob pose), so it would render as nothing.
 */
export const POSES = ["stand", "sleep", "sneak"] as const;
export type Pose = (typeof POSES)[number];

/** Read a pose defensively. Unknown/absent -> null (inherit the default "stand"). */
export function readPose(raw: unknown): Pose | null {
  return typeof raw === "string" && (POSES as readonly string[]).includes(raw) ? (raw as Pose) : null;
}

/** The 16 Minecraft named colours, in vanilla code order (index 0-15 -> §0-§f). */
export const NAMEPLATE_COLORS = [
  "black",
  "dark_blue",
  "dark_green",
  "dark_aqua",
  "dark_red",
  "dark_purple",
  "gold",
  "gray",
  "dark_gray",
  "blue",
  "green",
  "aqua",
  "red",
  "light_purple",
  "yellow",
  "white",
] as const;
export type NameplateColor = (typeof NAMEPLATE_COLORS)[number];

export interface NameplateLine {
  text: string;
  color: NameplateColor;
}

/** The NPC's name plate: whether its own name shows, plus up to 3 extra lines above it. */
export interface Nameplate {
  visible: boolean;
  lines: NameplateLine[];
}

export const NAMEPLATE_MAX_LINES = 3;

export const DEFAULT_NAMEPLATE: Nameplate = { visible: true, lines: [] };

/** Read a nameplate defensively — external, possibly hand-edited data. `null` = inherit default. */
export function readNameplate(raw: unknown): Nameplate | null {
  if (!raw || typeof raw !== "object") return null;
  const n = raw as Record<string, unknown>;
  const linesRaw = Array.isArray(n.lines) ? n.lines : [];
  const lines: NameplateLine[] = [];
  for (const item of linesRaw) {
    if (lines.length >= NAMEPLATE_MAX_LINES) break;
    if (!item || typeof item !== "object") continue;
    const l = item as Record<string, unknown>;
    // Keep empty-text lines: the editor adds a blank line for the author to fill, so dropping it on
    // the next read would make "Aggiungi riga" appear to do nothing. A blank line is harmless — the
    // plugin skips blanks when rendering the hologram in-game.
    const text = typeof l.text === "string" ? l.text.slice(0, 64) : "";
    const color = (NAMEPLATE_COLORS as readonly string[]).includes(l.color as string)
      ? (l.color as NameplateColor)
      : "white";
    lines.push({ text, color });
  }
  return { visible: n.visible !== false, lines };
}

/** Read a nullable boolean flag — `true`/`false` pass through, anything else is null (inherit). */
export function readBoolOrNull(raw: unknown): boolean | null {
  return typeof raw === "boolean" ? raw : null;
}

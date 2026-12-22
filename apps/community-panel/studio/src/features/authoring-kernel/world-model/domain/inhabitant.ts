import {
  hasEquipment,
  readEquipment,
  readGoal,
  readInventory,
  readPose,
  readNameplate,
  readBoolOrNull,
  readPatrolRoute,
  readNpcSkinSource,
  isPatrolling,
  type Equipment,
  type Goal,
  type Inventory,
  type Pose,
  type Nameplate,
  type PatrolRoute,
  type ContentPropertyValue,
  type NpcSkinSource,
  type NamespacedKey,
} from "@apeyron-engineering/shared-types";

export {
  ANY_HOSTILE,
  DEFAULT_GOAL,
  EMPTY_EQUIPMENT,
  EQUIP_SLOTS,
  HOTBAR_SIZE,
  INVENTORY_SIZE,
  PLAYERS,
  RANGED_WEAPONS,
  STANCES,
  hasEquipment,
  inventoryAt,
  isArmed,
  isRangedWeapon,
  readEquipment,
  readGoal,
  readInventory,
  setInventorySlot,
  POSES,
  NAMEPLATE_COLORS,
  NAMEPLATE_MAX_LINES,
  DEFAULT_NAMEPLATE,
  readPose,
  readNameplate,
  readBoolOrNull,
  readPatrolRoute,
  isPatrolling,
  DEFAULT_PATROL_ROUTE,
  type EquipSlot,
  type Equipment,
  type Goal,
  type Inventory,
  type InventoryEntry,
  type Stance,
  type Pose,
  type Nameplate,
  type NameplateLine,
  type NameplateColor,
  type PatrolPoint,
  type PatrolRoute,
} from "@apeyron-engineering/shared-types";

export interface Override {
  index: number;
  name?: string | null;
  skin?: string | null;
  /** A missing source falls back to the Mojang account in `skin`. */
  skinSource?: NpcSkinSource | null;
  character?: string | null;
  movement?: string | null;
  /** Standalone-NPC wander radius. Population inhabitants use their owning region instead. */
  roamRadius?: number | null;
  speed?: string | null;
  /** Seconds between moves. Null inherits the default. */
  pauseSeconds?: number | null;
  equipment?: Equipment | null;
  /** Replaces the crowd's goal as a whole. Null inherits it. */
  goal?: Goal | null;
  /** Omission leaves the inventory empty. The crowd has no inventory default. */
  inventory?: Inventory;
  /** Null uses the default (off). */
  lookClose?: boolean | null;
  /** Body stance; a non-"stand" pose makes it static. `null` inherits "stand". */
  pose?: Pose | null;
  nameplate?: Nameplate | null;
  /** Null indicates no authored patrol route. */
  patrol?: PatrolRoute | null;
  /** Additional properties exposed through NPC capabilities. */
  properties?: Record<NamespacedKey, ContentPropertyValue>;
}

export type OverridePatch = Partial<Omit<Override, "index">>;

export const CHARACTERS = ["calm", "busy", "lazy", "social", "sentry"] as const;
export const MOVEMENTS = ["idle", "roam", "patrol"] as const;
export const SPEEDS = ["slow", "normal", "fast"] as const;

export interface CrowdDefaults {
  genericName: string;
}

export function crowdDefaults(config: Record<string, unknown>): CrowdDefaults {
  return {
    genericName:
      typeof config.genericName === "string" && config.genericName.trim() ? config.genericName.trim() : "Citizen",
  };
}

export function inhabitantName(defaults: CrowdDefaults, _index: number, override?: Override): string {
  if (override?.name && override.name.trim()) return override.name;
  return defaults.genericName;
}

export function readOverrides(raw: unknown): Override[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((o): o is Record<string, unknown> => !!o && typeof o === "object")
    .map((o) => ({
      index: typeof o.index === "number" ? o.index : -1,
      name: typeof o.name === "string" ? o.name : null,
      skin: typeof o.skin === "string" ? o.skin : null,
      skinSource: readNpcSkinSource(o.skinSource, o.skin),
      character: typeof o.character === "string" ? o.character : null,
      movement: typeof o.movement === "string" ? o.movement : null,
      speed: typeof o.speed === "string" ? o.speed : null,
      pauseSeconds: typeof o.pauseSeconds === "number" ? o.pauseSeconds : null,
      equipment: readEquipment(o.equipment),
      goal: readGoal(o.goal),
      inventory: readInventory(o.inventory),
      lookClose: readBoolOrNull(o.lookClose),
      pose: readPose(o.pose),
      nameplate: readNameplate(o.nameplate),
      patrol: readPatrolRoute(o.patrol),
      properties: readNpcProperties(o.properties),
    }))
    .filter((o) => o.index >= 0);
}

export function isCustomised(o: Override | undefined): boolean {
  return (
    !!o &&
    ((o.name !== null && o.name !== undefined) ||
      (o.skin !== null && o.skin !== undefined) ||
      (o.skinSource !== null && o.skinSource !== undefined) ||
      (o.character !== null && o.character !== undefined) ||
      (o.movement !== null && o.movement !== undefined) ||
      (o.speed !== null && o.speed !== undefined) ||
      (o.pauseSeconds !== null && o.pauseSeconds !== undefined) ||
      hasEquipment(o.equipment) ||
      (o.goal !== null && o.goal !== undefined) ||
      (o.inventory?.length ?? 0) > 0 ||
      (o.lookClose !== null && o.lookClose !== undefined) ||
      (o.pose !== null && o.pose !== undefined && o.pose !== "stand") ||
      (o.nameplate !== null && o.nameplate !== undefined && (!o.nameplate.visible || o.nameplate.lines.length > 0)) ||
      isPatrolling(o.patrol) ||
      Object.keys(o.properties ?? {}).length > 0)
  );
}

export function readNpcProperties(raw: unknown): Record<NamespacedKey, ContentPropertyValue> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  return Object.fromEntries(
    Object.entries(raw as Record<string, unknown>).filter(
      ([key, value]) =>
        /^[a-z0-9_.-]+:[a-z0-9_./-]+$/.test(key) &&
        !!value &&
        typeof value === "object" &&
        !Array.isArray(value) &&
        typeof (value as { type?: unknown }).type === "string",
    ),
  ) as Record<NamespacedKey, ContentPropertyValue>;
}

export function clampCount(raw: unknown): number {
  const n = typeof raw === "number" ? raw : 8;
  return Math.max(1, Math.min(50, Math.floor(n)));
}

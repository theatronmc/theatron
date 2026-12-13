import {
  DEFAULT_GOAL,
  DEFAULT_NAMEPLATE,
  EMPTY_EQUIPMENT,
  readEquipment,
  readGoal,
  readInventory,
  readPose,
  readNameplate,
  readBoolOrNull,
  readNpcProperties,
  readPatrolRoute,
  type Equipment,
  type Goal,
  type Inventory,
  type Pose,
  type Nameplate,
  type PatrolRoute,
} from "./inhabitant";
import {
  readNpcSkinSource,
  type NpcSkinSource,
} from "@apeyron-engineering/shared-types";
import type { MapMarker } from "./model";

export interface SpawnSettings {
  /** Facing in degrees. 0 is due south, the game's own convention. */
  yaw: number;
}

export const DEFAULT_SPAWN: SpawnSettings = { yaw: 0 };

export const YAW_CHOICES: Array<{ value: number; direction: "north" | "east" | "south" | "west" }> = [
  { value: 180, direction: "north" },
  { value: -90, direction: "east" },
  { value: 0, direction: "south" },
  { value: 90, direction: "west" },
];

export function readSpawn(raw: unknown): SpawnSettings {
  const s = (raw && typeof raw === "object" ? raw : {}) as Record<
    string,
    unknown
  >;
  return { yaw: typeof s.yaw === "number" ? s.yaw : 0 };
}

export const POI_DISPLAYS = ["actionbar", "chat", "title"] as const;
export type PoiDisplay = (typeof POI_DISPLAYS)[number];

export const POI_SOUNDS = [
  "none",
  "chime",
  "bell",
  "level",
  "portal",
  "pop",
] as const;
export type PoiSound = (typeof POI_SOUNDS)[number];

/** Announces arrival within a horizontal radius, regardless of height. */
export interface PoiSettings {
  radius: number;
  /** An empty message uses the marker label. */
  message: string | null;
  display: PoiDisplay;
  sound: PoiSound;
  /** Announce only the first arrival for each player. Defaults to false. */
  once: boolean;
}

export const DEFAULT_POI: PoiSettings = {
  radius: 8,
  message: null,
  display: "actionbar",
  sound: "chime",
  once: false,
};

export function readPoi(raw: unknown): PoiSettings {
  const s = (raw && typeof raw === "object" ? raw : {}) as Record<
    string,
    unknown
  >;
  const display = POI_DISPLAYS.includes(s.display as PoiDisplay)
    ? (s.display as PoiDisplay)
    : DEFAULT_POI.display;
  const sound = POI_SOUNDS.includes(s.sound as PoiSound)
    ? (s.sound as PoiSound)
    : DEFAULT_POI.sound;
  return {
    radius:
      typeof s.radius === "number"
        ? Math.max(1, Math.min(128, s.radius))
        : DEFAULT_POI.radius,
    message: typeof s.message === "string" && s.message ? s.message : null,
    display,
    sound,
    once: s.once === true,
  };
}

export const NPC_MOVEMENTS = ["idle", "roam", "patrol"] as const;
export type NpcMovement = (typeof NPC_MOVEMENTS)[number];

export interface NpcPointSettings {
  /** An empty name uses the marker label. */
  name: string | null;
  /** An empty skin name uses the default. */
  skin: string | null;
  skinSource?: NpcSkinSource | null;
  movement: NpcMovement;
  roamRadius: number;
  speed: "slow" | "normal" | "fast";
  /** Seconds between moves while roaming. */
  pauseSeconds: number;
  /** Six visible equipment slots, including the weapon used in combat. */
  equipment: Equipment;
  goal: Goal;
  /** Positional, sparse inventory slots. */
  inventory: Inventory;
  lookClose: boolean | null;
  /** Body stance; a non-"stand" pose makes it static. */
  pose: Pose;
  nameplate: Nameplate;
  /** An active patrol route takes precedence over random roaming. */
  patrol: PatrolRoute | null;
  properties: Record<
    import("@apeyron-engineering/shared-types").NamespacedKey,
    import("@apeyron-engineering/shared-types").ContentPropertyValue
  >;
}

export const DEFAULT_NPC_POINT: NpcPointSettings = {
  name: null,
  skin: null,
  skinSource: null,
  movement: "idle",
  roamRadius: 8,
  speed: "normal",
  pauseSeconds: 2,
  equipment: EMPTY_EQUIPMENT,
  goal: DEFAULT_GOAL,
  inventory: [],
  lookClose: null,
  pose: "stand",
  nameplate: DEFAULT_NAMEPLATE,
  patrol: null,
  properties: {},
};

export function readNpcPoint(raw: unknown): NpcPointSettings {
  const s = (raw && typeof raw === "object" ? raw : {}) as Record<
    string,
    unknown
  >;
  const movement = NPC_MOVEMENTS.includes(s.movement as NpcMovement)
    ? (s.movement as NpcMovement)
    : DEFAULT_NPC_POINT.movement;
  const speed =
    s.speed === "slow" || s.speed === "fast" || s.speed === "normal"
      ? (s.speed as NpcPointSettings["speed"])
      : "normal";
  return {
    name: typeof s.name === "string" && s.name ? s.name : null,
    skin: typeof s.skin === "string" && s.skin ? s.skin : null,
    skinSource: readNpcSkinSource(s.skinSource, s.skin),
    movement,
    roamRadius:
      typeof s.roamRadius === "number"
        ? Math.max(1, Math.min(128, s.roamRadius))
        : DEFAULT_NPC_POINT.roamRadius,
    speed,
    pauseSeconds:
      typeof s.pauseSeconds === "number"
        ? Math.max(0, Math.min(120, s.pauseSeconds))
        : DEFAULT_NPC_POINT.pauseSeconds,
    equipment: readEquipment(s.equipment),
    goal: readGoal(s.goal) ?? DEFAULT_GOAL,
    inventory: readInventory(s.inventory),
    lookClose: readBoolOrNull(s.lookClose),
    pose: readPose(s.pose) ?? "stand",
    nameplate: readNameplate(s.nameplate) ?? DEFAULT_NAMEPLATE,
    patrol: readPatrolRoute(s.patrol),
    properties: readNpcProperties(s.properties),
  };
}

/** Wire payload for a `theatron:world.point` resource. */
export interface PointPayload {
  key: string;
  kind: "spawn" | "poi";
  label: string;
  world: string;
  x: number;
  z: number;
  y: number | null;
  config: Record<string, unknown>;
}

/** Projects a spawn or POI. A null height lets the runtime resolve the ground. */
export function pointPayload(
  marker: MapMarker & { kind: "spawn" | "poi" },
  world = "world",
): PointPayload {
  const base = {
    key: marker.key,
    kind: marker.kind,
    label: marker.label,
    world,
    x: Math.round(marker.x),
    z: Math.round(marker.z),
    y: typeof marker.y === "number" ? Math.round(marker.y) : null,
  };

  switch (marker.kind) {
    case "spawn": {
      const s = readSpawn(marker.spawn);
      return { ...base, config: { yaw: s.yaw } };
    }
    case "poi": {
      const p = readPoi(marker.poi);
      return {
        ...base,
        config: {
          radius: p.radius,
          message: p.message,
          display: p.display,
          sound: p.sound,
          once: p.once,
        },
      };
    }
  }
}

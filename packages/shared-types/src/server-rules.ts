/**
 * The server-wide game rules an operator sets on a single server (Instance config) and
 * publishes to the running server through the protected runtime deployment. NOT authored, NOT
 * portable — a Definition never references these (ADR-0014). See sprint 12.
 */
export const DIFFICULTIES = ["peaceful", "easy", "normal", "hard"] as const;
export type Difficulty = (typeof DIFFICULTIES)[number];

export const SERVER_GAME_MODES = [
  "survival",
  "creative",
  "adventure",
  "spectator",
] as const;
export type ServerGameMode = (typeof SERVER_GAME_MODES)[number];

/** Runtime-discovered gamerule value. Paper currently exposes booleans and integers. */
export type GameRuleValue = boolean | number;

export interface GameRuleCatalogEntry {
  /** Exact runtime key, e.g. `keepInventory`. Never translated on the wire. */
  key: string;
  valueType: "boolean" | "integer";
  currentValue: GameRuleValue;
  defaultValue?: GameRuleValue;
  min?: number;
  max?: number;
}

export interface ServerSettingsCatalog {
  minecraftVersion: string;
  world: string | null;
  gameRules: GameRuleCatalogEntry[];
}

/** Sprint-23 desired state. PvP is first-class because it is not a Minecraft gamerule. */
export interface ServerSettingsProjection {
  difficulty: Difficulty | null;
  defaultGameMode: ServerGameMode | null;
  pvp: boolean;
  gameRules: Record<string, GameRuleValue>;
}

export interface ServerSettingsApplyResult {
  applied: string[];
  unchanged: string[];
  unsupported: string[];
  invalid: string[];
  projection: ServerSettingsProjection;
}

/** Non-gamerule settings edited on the same server settings page (sprint 23). */
export interface ServerOperationalSettings {
  whitelistEnabled: boolean;
  enforceWhitelist: boolean;
  maxPlayers: number;
  spawn: { x: number; y: number; z: number; yaw: number; pitch: number };
  worldBorder: {
    centerX: number;
    centerZ: number;
    size: number;
    warningDistance: number;
    warningTime: number;
  };
  viewDistance: number;
  simulationDistance: number;
  entityBroadcastRangePercentage: number;
}

/** A tenant-owned, content-addressed Minecraft Java resource-pack ZIP used as the base layer. */
export interface ServerResourcePackArchive {
  assetHash: string;
  filename: string;
}

export function isServerResourcePackArchive(
  value: unknown,
): value is ServerResourcePackArchive {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const archive = value as Record<string, unknown>;
  return (
    Object.keys(archive).every((key) =>
      ["assetHash", "filename"].includes(key),
    ) &&
    typeof archive.assetHash === "string" &&
    /^[a-f0-9]{64}$/.test(archive.assetHash) &&
    typeof archive.filename === "string" &&
    archive.filename.length >= 5 &&
    archive.filename.length <= 255 &&
    archive.filename.toLowerCase().endsWith(".zip")
  );
}

export const DEFAULT_SERVER_OPERATIONAL_SETTINGS: ServerOperationalSettings = {
  whitelistEnabled: false,
  enforceWhitelist: false,
  maxPlayers: 20,
  spawn: { x: 0, y: 64, z: 0, yaw: 0, pitch: 0 },
  worldBorder: {
    centerX: 0,
    centerZ: 0,
    size: 59_999_968,
    warningDistance: 5,
    warningTime: 15,
  },
  viewDistance: 10,
  simulationDistance: 10,
  entityBroadcastRangePercentage: 100,
};

/** The six gamerule-class booleans this sprint ships. Applied to the main overworld. */
export interface ServerGameRules {
  [key: string]: GameRuleValue;
  keepInventory: boolean;
  doDaylightCycle: boolean;
  doWeatherCycle: boolean;
  doMobSpawning: boolean;
  mobGriefing: boolean;
  /** Server/world PvP flag (World.setPVP) — distinct from a region's per-event pvp override. */
  pvp: boolean;
}

/** Vanilla defaults — what the form shows before an operator has saved anything. */
export const DEFAULT_SERVER_GAME_RULES: ServerGameRules = {
  keepInventory: false,
  doDaylightCycle: true,
  doWeatherCycle: true,
  doMobSpawning: true,
  mobGriefing: true,
  pvp: true,
};

/**
 * The whole desired rule-state of a server — exactly what the page saves and what a publish
 * sends. Declarative: applying it twice is identical (idempotent). `null` difficulty/gamemode
 * means "leave the server's own default".
 */
export interface ServerRulesProjection {
  difficulty: Difficulty | null;
  defaultGameMode: ServerGameMode | null;
  gameRules: ServerGameRules;
  operationalSettings: ServerOperationalSettings;
}

/** One canonical projection builder for Server rows and captured runtime resources. */
export function buildServerRulesProjection(
  source: Partial<ServerRulesProjection>,
): ServerRulesProjection {
  return {
    difficulty: source.difficulty ?? null,
    defaultGameMode: source.defaultGameMode ?? null,
    gameRules: source.gameRules ?? DEFAULT_SERVER_GAME_RULES,
    operationalSettings:
      source.operationalSettings ?? DEFAULT_SERVER_OPERATIONAL_SETTINGS,
  };
}

import {
  canonicalJson,
  type ServerGameRules,
  type ServerOperationalSettings,
  type ServerRulesProjection,
} from "@apeyron-engineering/shared-types";

/** Order-independent equality for the saved projection and its Postgres jsonb publish snapshot. */
export function sameRulesProjection(
  current: ServerRulesProjection,
  published: ServerRulesProjection | null,
): boolean {
  if (!published) return false;
  if (current.difficulty !== published.difficulty) return false;
  if (current.defaultGameMode !== published.defaultGameMode) return false;
  if (canonicalJson(current.gameRules) !== canonicalJson(published.gameRules)) return false;
  return canonicalJson(current.operationalSettings) === canonicalJson(published.operationalSettings);
}

export type CuratedRuleKind = "boolean" | "integer";
export type CuratedRuleGroup = "base" | "advanced";

export interface RuntimeRuleDefinition {
  key: string;
  type: CuratedRuleKind;
  defaultValue: boolean | number;
}

export interface CuratedRuleDefinition {
  id: string;
  type: CuratedRuleKind;
  defaultValue: boolean | number;
  group: CuratedRuleGroup;
  keys: string[];
}

export interface ResolvedCuratedRule extends CuratedRuleDefinition {
  key: string;
}

const BASE_RULES = [
  {
    id: "pvp",
    type: "boolean",
    defaultValue: true,
    keys: ["pvp", "minecraft:pvp"],
  },
  {
    id: "keepInventory",
    type: "boolean",
    defaultValue: false,
    keys: ["keepInventory", "minecraft:keep_inventory"],
  },
  {
    id: "doDaylightCycle",
    type: "boolean",
    defaultValue: true,
    keys: ["doDaylightCycle", "minecraft:advance_time"],
  },
  {
    id: "doWeatherCycle",
    type: "boolean",
    defaultValue: true,
    keys: ["doWeatherCycle", "minecraft:advance_weather"],
  },
  {
    id: "doMobSpawning",
    type: "boolean",
    defaultValue: true,
    keys: ["doMobSpawning", "minecraft:spawn_mobs", "minecraft:spawn_monsters"],
  },
  {
    id: "mobGriefing",
    type: "boolean",
    defaultValue: true,
    keys: ["mobGriefing", "minecraft:mob_griefing"],
  },
  {
    id: "naturalRegeneration",
    type: "boolean",
    defaultValue: true,
    keys: ["naturalRegeneration", "minecraft:natural_health_regeneration"],
  },
  {
    id: "doImmediateRespawn",
    type: "boolean",
    defaultValue: false,
    keys: ["doImmediateRespawn", "minecraft:immediate_respawn"],
  },
  {
    id: "showDeathMessages",
    type: "boolean",
    defaultValue: true,
    keys: ["showDeathMessages", "minecraft:show_death_messages"],
  },
  {
    id: "fallDamage",
    type: "boolean",
    defaultValue: true,
    keys: ["fallDamage", "minecraft:fall_damage"],
  },
  {
    id: "fireDamage",
    type: "boolean",
    defaultValue: true,
    keys: ["fireDamage", "minecraft:fire_damage"],
  },
  {
    id: "drowningDamage",
    type: "boolean",
    defaultValue: true,
    keys: ["drowningDamage", "minecraft:drowning_damage"],
  },
  {
    id: "doInsomnia",
    type: "boolean",
    defaultValue: true,
    keys: ["doInsomnia", "minecraft:spawn_phantoms"],
  },
  {
    id: "playersSleepingPercentage",
    type: "integer",
    defaultValue: 100,
    keys: ["playersSleepingPercentage", "minecraft:players_sleeping_percentage"],
  },
] as const satisfies ReadonlyArray<Omit<CuratedRuleDefinition, "group">>;

const ADVANCED_RULES = [
  {
    id: "randomTickSpeed",
    type: "integer",
    defaultValue: 3,
    keys: ["randomTickSpeed", "minecraft:random_tick_speed"],
  },
  {
    id: "doTileDrops",
    type: "boolean",
    defaultValue: true,
    keys: ["doTileDrops", "minecraft:block_drops"],
  },
  {
    id: "doMobLoot",
    type: "boolean",
    defaultValue: true,
    keys: ["doMobLoot", "minecraft:mob_drops"],
  },
  {
    id: "doEntityDrops",
    type: "boolean",
    defaultValue: true,
    keys: ["doEntityDrops", "minecraft:entity_drops"],
  },
  {
    id: "doLimitedCrafting",
    type: "boolean",
    defaultValue: false,
    keys: ["doLimitedCrafting", "minecraft:limited_crafting"],
  },
] as const satisfies ReadonlyArray<Omit<CuratedRuleDefinition, "group">>;

export const CURATED_BASE_RULES: CuratedRuleDefinition[] = BASE_RULES.map((rule) => ({
  ...rule,
  group: "base",
}));

export const CURATED_ADVANCED_RULES: CuratedRuleDefinition[] = ADVANCED_RULES.map((rule) => ({
  ...rule,
  group: "advanced",
}));

export const CURATED_RULES: CuratedRuleDefinition[] = [
  ...CURATED_BASE_RULES,
  ...CURATED_ADVANCED_RULES,
];

export function resolveCuratedRules(
  catalog: RuntimeRuleDefinition[],
): ResolvedCuratedRule[] {
  const byKey = new Map(catalog.map((rule) => [rule.key, rule]));
  return CURATED_RULES.flatMap((rule) => {
    const match = rule.keys
      .map((key) => byKey.get(key))
      .find((candidate) => candidate && candidate.type === rule.type);
    const key = match?.key ?? rule.keys[0];
    return [{ ...rule, key, defaultValue: match?.defaultValue ?? rule.defaultValue }];
  });
}

export function curatedFallbackValues(rules: ResolvedCuratedRule[]): ServerGameRules {
  return Object.fromEntries(rules.map((rule) => [rule.key, rule.defaultValue])) as ServerGameRules;
}

export function normalizeCuratedGameRules(
  values: ServerGameRules,
  rules: ResolvedCuratedRule[],
): ServerGameRules {
  return Object.fromEntries(
    rules.map((rule) => {
      const matchingValue = rule.keys
        .map((key) => values[key])
        .find((value) => typeof value === "boolean" || typeof value === "number");
      return [rule.key, matchingValue ?? values[rule.key] ?? rule.defaultValue];
    }),
  ) as ServerGameRules;
}

export function preserveHiddenOperationalSettings(
  visible: ServerOperationalSettings,
  saved: ServerOperationalSettings | null | undefined,
): ServerOperationalSettings {
  return {
    ...visible,
    spawn: saved?.spawn ?? visible.spawn,
    worldBorder: saved?.worldBorder ?? visible.worldBorder,
    entityBroadcastRangePercentage:
      saved?.entityBroadcastRangePercentage ?? visible.entityBroadcastRangePercentage,
  };
}

export function countDirtyFields(dirtyFields: unknown): number {
  if (dirtyFields === true) return 1;
  if (Array.isArray(dirtyFields)) return dirtyFields.reduce<number>((sum, entry) => sum + countDirtyFields(entry), 0);
  if (dirtyFields && typeof dirtyFields === "object") {
    return Object.values(dirtyFields).reduce<number>((sum, entry) => sum + countDirtyFields(entry), 0);
  }
  return 0;
}

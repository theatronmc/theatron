export interface ServerRuleDefinition {
  key: string;
  type: "boolean" | "integer";
  defaultValue: boolean | number;
  label?: string;
}

const LEGACY_BOOLEAN_RULES = [
  ["announceAdvancements", true],
  ["commandBlockOutput", true],
  ["disablePlayerMovementCheck", false],
  ["disableElytraMovementCheck", false],
  ["doDaylightCycle", true],
  ["doEntityDrops", true],
  ["doLimitedCrafting", false],
  ["doMobLoot", true],
  ["projectilesCanBreakBlocks", true],
  ["doMobSpawning", true],
  ["doTileDrops", true],
  ["doWeatherCycle", true],
  ["keepInventory", false],
  ["logAdminCommands", true],
  ["mobGriefing", true],
  ["naturalRegeneration", true],
  ["reducedDebugInfo", false],
  ["sendCommandFeedback", true],
  ["showDeathMessages", true],
  ["spectatorsGenerateChunks", true],
  ["disableRaids", false],
  ["doInsomnia", true],
  ["doImmediateRespawn", false],
  ["drowningDamage", true],
  ["fallDamage", true],
  ["fireDamage", true],
  ["freezeDamage", true],
  ["doPatrolSpawning", true],
  ["doTraderSpawning", true],
  ["doWardenSpawning", true],
  ["forgiveDeadPlayers", true],
  ["universalAnger", false],
  ["blockExplosionDropDecay", true],
  ["mobExplosionDropDecay", true],
  ["tntExplosionDropDecay", false],
  ["waterSourceConversion", true],
  ["lavaSourceConversion", false],
  ["globalSoundEvents", true],
  ["doVinesSpread", true],
  ["enderPearlsVanishOnDeath", true],
] as const;

const LEGACY_INTEGER_RULES: ServerRuleDefinition[] = [
  { key: "randomTickSpeed", type: "integer", defaultValue: 3 },
  { key: "spawnRadius", type: "integer", defaultValue: 10 },
  { key: "maxEntityCramming", type: "integer", defaultValue: 24 },
  { key: "maxCommandChainLength", type: "integer", defaultValue: 65_536 },
  { key: "maxCommandForkCount", type: "integer", defaultValue: 65_536 },
  {
    key: "commandModificationBlockLimit",
    type: "integer",
    defaultValue: 32_768,
  },
  { key: "playersSleepingPercentage", type: "integer", defaultValue: 100 },
  { key: "snowAccumulationHeight", type: "integer", defaultValue: 1 },
  { key: "playersNetherPortalDefaultDelay", type: "integer", defaultValue: 80 },
  { key: "playersNetherPortalCreativeDelay", type: "integer", defaultValue: 1 },
  { key: "minecartMaxSpeed", type: "integer", defaultValue: 8 },
  { key: "spawnChunkRadius", type: "integer", defaultValue: 2 },
];

const LEGACY_GAME_RULES: ServerRuleDefinition[] = [
  ...LEGACY_BOOLEAN_RULES.map(([key, defaultValue]) => ({
    key,
    type: "boolean" as const,
    defaultValue,
  })),
  ...LEGACY_INTEGER_RULES,
];

const PAPER_26_NEW_RULES: ServerRuleDefinition[] = [
  { key: "minecraft:tnt_explodes", type: "boolean", defaultValue: true },
  { key: "minecraft:locator_bar", type: "boolean", defaultValue: true },
  { key: "minecraft:pvp", type: "boolean", defaultValue: true },
  { key: "minecraft:spawn_monsters", type: "boolean", defaultValue: true },
  {
    key: "minecraft:allow_entering_nether_using_portals",
    type: "boolean",
    defaultValue: true,
  },
  { key: "minecraft:command_blocks_work", type: "boolean", defaultValue: true },
  { key: "minecraft:spawner_blocks_work", type: "boolean", defaultValue: true },
];

const PAPER_26_RENAMES: Record<string, { key: string; invert?: boolean }> = {
  announceAdvancements: { key: "show_advancement_messages" },
  commandModificationBlockLimit: { key: "max_block_modifications" },
  disableElytraMovementCheck: { key: "elytra_movement_check", invert: true },
  disablePlayerMovementCheck: { key: "player_movement_check", invert: true },
  disableRaids: { key: "raids", invert: true },
  doDaylightCycle: { key: "advance_time" },
  doEntityDrops: { key: "entity_drops" },
  doImmediateRespawn: { key: "immediate_respawn" },
  doInsomnia: { key: "spawn_phantoms" },
  doLimitedCrafting: { key: "limited_crafting" },
  doMobLoot: { key: "mob_drops" },
  doMobSpawning: { key: "spawn_mobs" },
  doPatrolSpawning: { key: "spawn_patrols" },
  doTileDrops: { key: "block_drops" },
  doTraderSpawning: { key: "spawn_wandering_traders" },
  doVinesSpread: { key: "spread_vines" },
  doWardenSpawning: { key: "spawn_wardens" },
  doWeatherCycle: { key: "advance_weather" },
  maxCommandChainLength: { key: "max_command_sequence_length" },
  maxCommandForkCount: { key: "max_command_forks" },
  naturalRegeneration: { key: "natural_health_regeneration" },
  snowAccumulationHeight: { key: "max_snow_accumulation_height" },
  spawnRadius: { key: "respawn_radius" },
};

function snakeCase(key: string): string {
  return key.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();
}

function toPaper26Rule(rule: ServerRuleDefinition): ServerRuleDefinition {
  const rename = PAPER_26_RENAMES[rule.key];
  return {
    ...rule,
    key: `minecraft:${rename?.key ?? snakeCase(rule.key)}`,
    defaultValue:
      rename?.invert && typeof rule.defaultValue === "boolean"
        ? !rule.defaultValue
        : rule.defaultValue,
  };
}

export function fallbackCatalog(
  minecraftVersion: string | null | undefined,
): ServerRuleDefinition[] {
  if (!minecraftVersion || !/^26(?:\.|$)/.test(minecraftVersion)) {
    return LEGACY_GAME_RULES;
  }
  return [
    ...LEGACY_GAME_RULES.filter((rule) => rule.key !== "spawnChunkRadius").map(
      toPaper26Rule,
    ),
    ...PAPER_26_NEW_RULES,
  ];
}

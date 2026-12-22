import manifest from "./npc-entity-types-1.21.4.json" with { type: "json" };
import type { NamespacedKey } from "./content-definition-v2";

export type NpcLocomotionProfile = "ground" | "aquatic" | "flying" | "amphibious" | "special";
export type NpcEntityFamily =
  | "living"
  | "humanoid"
  | "animal"
  | "tamable"
  | "ageable"
  | "merchant"
  | "hostile"
  | "golem"
  | "boss"
  | "aquatic"
  | "flying"
  | "special";
export type NpcEquipmentSlot = "head" | "chest" | "legs" | "feet" | "mainhand" | "offhand";
export type NpcInventoryMode = "none" | "cosmetic" | "usable";
export type NpcCombatMode = "none" | "passive" | "defensive" | "hunt";

export interface NpcEntityAuthoringProfile {
  families: readonly NpcEntityFamily[];
  locomotion: NpcLocomotionProfile;
  previewKey: NamespacedKey;
  equipmentSlots: readonly NpcEquipmentSlot[];
  inventory: NpcInventoryMode;
  combat: readonly NpcCombatMode[];
  genericPropertyKeys: readonly NamespacedKey[];
}

export interface NpcEntityTypeDescriptor {
  key: NamespacedKey;
  /**
   * The certified catalog's original Italian fields. They stay because the catalog's hash is
   * pinned by the plugin and `categoryIt` derives capability families; nothing displays them —
   * the application shows {@link npcEntityDisplayName} and {@link npcEntityCategoryName}.
   */
  labelIt: string;
  categoryIt: string;
  aliases: readonly string[];
  locomotion: NpcLocomotionProfile;
  previewKey: NamespacedKey;
  capabilities: NpcEntityAuthoringProfile;
  runtime: {
    available: boolean;
    minecraftVersion: string;
  };
}

export const NPC_ENTITY_TYPE_CATALOG_VERSION = manifest.catalogVersion;
export const NPC_ENTITY_TYPE_MINECRAFT_VERSION = manifest.minecraftVersion;
export const NPC_ENTITY_TYPE_CATALOG_HASH = manifest.hash;

const HUMANOID_TYPES = new Set<string>([
  "minecraft:player",
  "minecraft:villager",
  "minecraft:wandering_trader",
  "minecraft:zombie_villager",
  "minecraft:witch",
  "minecraft:evoker",
  "minecraft:illusioner",
  "minecraft:vindicator",
  "minecraft:pillager",
  "minecraft:zombie",
  "minecraft:husk",
  "minecraft:drowned",
  "minecraft:skeleton",
  "minecraft:stray",
  "minecraft:bogged",
  "minecraft:wither_skeleton",
  "minecraft:piglin",
  "minecraft:piglin_brute",
  "minecraft:zombified_piglin",
]);

const MERCHANT_TYPES = new Set<string>(["minecraft:villager", "minecraft:wandering_trader"]);

const TAMABLE_TYPES = new Set<string>([
  "minecraft:cat",
  "minecraft:wolf",
  "minecraft:parrot",
  "minecraft:horse",
  "minecraft:donkey",
  "minecraft:mule",
  "minecraft:llama",
  "minecraft:trader_llama",
  "minecraft:skeleton_horse",
  "minecraft:zombie_horse",
]);

const AGEABLE_TYPES = new Set<string>([
  "minecraft:armadillo",
  "minecraft:axolotl",
  "minecraft:camel",
  "minecraft:cat",
  "minecraft:chicken",
  "minecraft:cow",
  "minecraft:donkey",
  "minecraft:fox",
  "minecraft:frog",
  "minecraft:goat",
  "minecraft:hoglin",
  "minecraft:horse",
  "minecraft:llama",
  "minecraft:mooshroom",
  "minecraft:mule",
  "minecraft:ocelot",
  "minecraft:panda",
  "minecraft:pig",
  "minecraft:polar_bear",
  "minecraft:rabbit",
  "minecraft:sheep",
  "minecraft:sniffer",
  "minecraft:strider",
  "minecraft:turtle",
  "minecraft:villager",
  "minecraft:wandering_trader",
  "minecraft:wolf",
  "minecraft:zoglin",
  "minecraft:zombie_horse",
  "minecraft:zombie_villager",
]);

const GOLEM_TYPES = new Set<string>(["minecraft:iron_golem", "minecraft:snow_golem"]);

const BOSS_TYPES = new Set<string>(["minecraft:ender_dragon", "minecraft:wither", "minecraft:warden"]);

const PASSIVE_ONLY_TYPES = new Set<string>([
  "minecraft:cod",
  "minecraft:salmon",
  "minecraft:tropical_fish",
  "minecraft:pufferfish",
  "minecraft:tadpole",
  "minecraft:squid",
  "minecraft:glow_squid",
]);

const HOSTILE_CATEGORY = "Creature ostili";
const HUMANOID_EQUIPMENT: readonly NpcEquipmentSlot[] = Object.freeze([
  "head",
  "chest",
  "legs",
  "feet",
  "mainhand",
  "offhand",
]);
const EMPTY_SLOTS: readonly NpcEquipmentSlot[] = Object.freeze([]);

const BASE_GENERIC_PROPERTIES: readonly NamespacedKey[] = Object.freeze([
  "theatron:npc.identity.entity-type",
  "theatron:npc.identity.name",
  "theatron:npc.appearance.nameplate",
  "theatron:npc.appearance.hologram",
  "theatron:npc.appearance.glow",
  "theatron:npc.appearance.scale",
  "theatron:npc.look-close.enabled",
  "theatron:npc.look-close.range",
  "theatron:npc.look-close.line-of-sight",
  "theatron:npc.navigation.speed",
  "theatron:npc.navigation.wander",
  "theatron:npc.navigation.waypoints",
  "theatron:npc.physics.gravity",
  "theatron:npc.physics.collisions",
  "theatron:npc.physics.health",
  "theatron:npc.physics.controllable",
]);

const PLAYER_PROPERTIES: readonly NamespacedKey[] = Object.freeze([
  "theatron:npc.skin.account",
  "theatron:npc.skin.signed-texture",
  "theatron:npc.skin.update-source",
  "theatron:npc.skin.slim",
  "theatron:npc.skin.layers",
]);

const HUMANOID_PROPERTIES: readonly NamespacedKey[] = Object.freeze([
  "theatron:npc.equipment.armor",
  "theatron:npc.equipment.hands",
  "theatron:npc.equipment.inventory",
  "theatron:npc.animation.swing-main",
  "theatron:npc.animation.swing-offhand",
  "theatron:npc.animation.sneak",
]);

const MOVEMENT_PROPERTIES: readonly NamespacedKey[] = Object.freeze([
  "theatron:npc.navigation.minimum-distance",
  "theatron:npc.navigation.speed-modifier",
  "theatron:npc.navigation.stop-distance",
  "theatron:npc.navigation.path-range",
  "theatron:npc.navigation.path-distance-margin",
  "theatron:npc.navigation.water",
]);

function authoringProfileFor(entry: {
  key: NamespacedKey;
  categoryIt: string;
  locomotion: NpcLocomotionProfile;
}): NpcEntityAuthoringProfile {
  const families = new Set<NpcEntityFamily>(["living"]);
  if (HUMANOID_TYPES.has(entry.key)) families.add("humanoid");
  if (MERCHANT_TYPES.has(entry.key)) families.add("merchant");
  if (TAMABLE_TYPES.has(entry.key)) families.add("tamable");
  if (AGEABLE_TYPES.has(entry.key)) families.add("ageable");
  if (GOLEM_TYPES.has(entry.key)) families.add("golem");
  if (BOSS_TYPES.has(entry.key)) families.add("boss");
  if (entry.categoryIt === HOSTILE_CATEGORY) families.add("hostile");
  if (entry.categoryIt === "Animali" || entry.categoryIt === "Creature acquatiche") families.add("animal");
  if (entry.locomotion === "aquatic" || entry.locomotion === "amphibious") families.add("aquatic");
  if (entry.locomotion === "flying") families.add("flying");
  if (entry.locomotion === "special") families.add("special");

  const genericPropertyKeys = new Set<NamespacedKey>(BASE_GENERIC_PROPERTIES);
  if (entry.locomotion !== "aquatic" && entry.locomotion !== "special") {
    for (const key of MOVEMENT_PROPERTIES) genericPropertyKeys.add(key);
  }
  if (entry.key === "minecraft:player") {
    for (const key of PLAYER_PROPERTIES) genericPropertyKeys.add(key);
  }
  if (families.has("humanoid")) {
    for (const key of HUMANOID_PROPERTIES) genericPropertyKeys.add(key);
  }

  const passiveOnly = PASSIVE_ONLY_TYPES.has(entry.key);
  const combat: readonly NpcCombatMode[] = passiveOnly ? ["passive"] : ["passive", "defensive", "hunt"];
  return Object.freeze({
    families: Object.freeze([...families]),
    locomotion: entry.locomotion,
    previewKey: entry.key,
    equipmentSlots: families.has("humanoid") ? HUMANOID_EQUIPMENT : EMPTY_SLOTS,
    inventory: families.has("humanoid") ? "usable" : families.has("tamable") ? "cosmetic" : "none",
    combat: Object.freeze([...combat]),
    genericPropertyKeys: Object.freeze([...genericPropertyKeys]),
  });
}

/** The catalog's editorial categories, keyed by their certified Italian names, in English. */
const ENTITY_CATEGORY_LABEL: Readonly<Record<string, string>> = {
  Giocatori: "Players",
  Abitanti: "Inhabitants",
  Animali: "Animals",
  "Creature acquatiche": "Aquatic mobs",
  "Creature volanti": "Flying mobs",
  "Creature ostili": "Hostile mobs",
  "Creature speciali": "Special mobs",
};

/** The English display category of an entity type, from its certified `categoryIt`. */
export function npcEntityCategoryName(descriptor: Pick<NpcEntityTypeDescriptor, "categoryIt">): string {
  return ENTITY_CATEGORY_LABEL[descriptor.categoryIt] ?? descriptor.categoryIt;
}

/** The English display name of an entity type, from its key: `minecraft:wandering_trader` → "Wandering trader". */
export function npcEntityDisplayName(key: string): string {
  const path = key.includes(":") ? key.slice(key.indexOf(":") + 1) : key;
  const words = path.replaceAll("_", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export const NPC_ENTITY_TYPE_CATALOG = Object.freeze(
  manifest.entries.map((entry) =>
    Object.freeze({
      ...entry,
      key: entry.key as NamespacedKey,
      previewKey: entry.key as NamespacedKey,
      capabilities: Object.freeze(
        authoringProfileFor({
          key: entry.key as NamespacedKey,
          categoryIt: entry.categoryIt,
          locomotion: entry.locomotion as NpcLocomotionProfile,
        }),
      ),
      aliases: Object.freeze([...entry.aliases]),
      runtime: Object.freeze({ ...entry.runtime }),
    }),
  ) as readonly NpcEntityTypeDescriptor[],
);

const NPC_ENTITY_TYPE_BY_KEY = new Map(NPC_ENTITY_TYPE_CATALOG.map((entry) => [entry.key, entry]));

export function npcEntityTypeDescriptor(key: string): NpcEntityTypeDescriptor | undefined {
  return NPC_ENTITY_TYPE_BY_KEY.get(key as NamespacedKey);
}

export function isSupportedNpcEntityType(key: string): key is NamespacedKey {
  return NPC_ENTITY_TYPE_BY_KEY.has(key as NamespacedKey);
}

export function npcEntityAuthoringProfile(key: string): NpcEntityAuthoringProfile | undefined {
  return NPC_ENTITY_TYPE_BY_KEY.get(key as NamespacedKey)?.capabilities;
}

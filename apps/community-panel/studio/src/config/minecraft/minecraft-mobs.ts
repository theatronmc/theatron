/**
 * THE VANILLA MINECRAFT MOB REGISTRY — what an NPC's objective can be pointed at.
 *
 * GENERATED. Do not hand-edit: run `bun run scripts/data/generate-minecraft-data.ts`.
 *
 * Living mobs only (43 hostile, 44 passive). Boats,
 * minecarts, arrows and paintings are entities too and are deliberately absent: they are not
 * something you tell a guard to attack.
 *
 * Registry version: 26.1.
 */

/** Which half of the roster a mob belongs to — the picker groups by this. */
export type MobKind = "hostile" | "passive";

export interface MinecraftMob {
  /** The entity id WITHOUT the `minecraft:` namespace, e.g. `zombie`. */
  key: string;
  kind: MobKind;
}

export const MINECRAFT_MOBS: readonly MinecraftMob[] = [
  { key: "allay", kind: "passive" },
  { key: "armadillo", kind: "passive" },
  { key: "axolotl", kind: "passive" },
  { key: "bee", kind: "passive" },
  { key: "blaze", kind: "hostile" },
  { key: "bogged", kind: "hostile" },
  { key: "breeze", kind: "hostile" },
  { key: "camel", kind: "passive" },
  { key: "camel_husk", kind: "passive" },
  { key: "cat", kind: "passive" },
  { key: "cave_spider", kind: "hostile" },
  { key: "chicken", kind: "passive" },
  { key: "cod", kind: "passive" },
  { key: "copper_golem", kind: "passive" },
  { key: "cow", kind: "passive" },
  { key: "creaking", kind: "hostile" },
  { key: "creeper", kind: "hostile" },
  { key: "dolphin", kind: "passive" },
  { key: "donkey", kind: "passive" },
  { key: "drowned", kind: "hostile" },
  { key: "elder_guardian", kind: "hostile" },
  { key: "end_crystal", kind: "hostile" },
  { key: "ender_dragon", kind: "hostile" },
  { key: "enderman", kind: "hostile" },
  { key: "endermite", kind: "hostile" },
  { key: "evoker", kind: "hostile" },
  { key: "fox", kind: "passive" },
  { key: "frog", kind: "passive" },
  { key: "ghast", kind: "hostile" },
  { key: "giant", kind: "hostile" },
  { key: "glow_squid", kind: "passive" },
  { key: "goat", kind: "passive" },
  { key: "guardian", kind: "hostile" },
  { key: "happy_ghast", kind: "passive" },
  { key: "hoglin", kind: "hostile" },
  { key: "horse", kind: "passive" },
  { key: "husk", kind: "hostile" },
  { key: "illusioner", kind: "hostile" },
  { key: "iron_golem", kind: "passive" },
  { key: "llama", kind: "passive" },
  { key: "magma_cube", kind: "hostile" },
  { key: "mooshroom", kind: "passive" },
  { key: "mule", kind: "passive" },
  { key: "nautilus", kind: "passive" },
  { key: "ocelot", kind: "passive" },
  { key: "panda", kind: "passive" },
  { key: "parched", kind: "hostile" },
  { key: "parrot", kind: "passive" },
  { key: "phantom", kind: "hostile" },
  { key: "pig", kind: "passive" },
  { key: "piglin", kind: "hostile" },
  { key: "piglin_brute", kind: "hostile" },
  { key: "pillager", kind: "hostile" },
  { key: "polar_bear", kind: "passive" },
  { key: "pufferfish", kind: "passive" },
  { key: "rabbit", kind: "passive" },
  { key: "ravager", kind: "hostile" },
  { key: "salmon", kind: "passive" },
  { key: "sheep", kind: "passive" },
  { key: "shulker", kind: "hostile" },
  { key: "silverfish", kind: "hostile" },
  { key: "skeleton", kind: "hostile" },
  { key: "skeleton_horse", kind: "passive" },
  { key: "slime", kind: "hostile" },
  { key: "sniffer", kind: "passive" },
  { key: "snow_golem", kind: "passive" },
  { key: "spider", kind: "hostile" },
  { key: "squid", kind: "passive" },
  { key: "stray", kind: "hostile" },
  { key: "strider", kind: "hostile" },
  { key: "tadpole", kind: "passive" },
  { key: "trader_llama", kind: "passive" },
  { key: "tropical_fish", kind: "passive" },
  { key: "turtle", kind: "passive" },
  { key: "vex", kind: "hostile" },
  { key: "vindicator", kind: "hostile" },
  { key: "warden", kind: "hostile" },
  { key: "witch", kind: "hostile" },
  { key: "wither", kind: "hostile" },
  { key: "wither_skeleton", kind: "hostile" },
  { key: "wolf", kind: "passive" },
  { key: "zoglin", kind: "hostile" },
  { key: "zombie", kind: "hostile" },
  { key: "zombie_horse", kind: "passive" },
  { key: "zombie_nautilus", kind: "passive" },
  { key: "zombie_villager", kind: "hostile" },
  { key: "zombified_piglin", kind: "hostile" },
];

/**
 * The display names that are NOT just the id title-cased. Everything else is derived, which is
 * correct for 87 of the 87 mobs.
 */
const MOB_NAME_EXCEPTIONS: Record<string, string> = {

};

/** `cave_spider` → `Cave Spider`, with the exceptions above honoured. */
export function minecraftMobName(key: string): string {
  return (
    MOB_NAME_EXCEPTIONS[key] ??
    key
      .split("_")
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(" ")
  );
}

/**
 * The selector that means "every hostile mob", stored instead of enumerating 43 ids.
 *
 * It is a SELECTOR and not sugar the UI expands: a scenario that says "attack whatever is hostile"
 * must keep meaning that on a server whose Minecraft version has mobs this one has never heard of.
 * Expanding it here would freeze the list at authoring time and quietly leave new mobs unattacked.
 */
export const ANY_HOSTILE = "any-hostile";

/** The selector that means "players". Kept next to the mobs because it is one more target kind. */
export const PLAYERS = "player";

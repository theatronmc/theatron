import {
  npcEntityTypeDescriptor,
  type NamespacedKey,
} from "@apeyron-engineering/shared-types";

const DIRECT_ENTITY_3D_MODELS = new Set<NamespacedKey>([
  "minecraft:allay",
  "minecraft:axolotl",
  "minecraft:bat",
  "minecraft:bee",
  "minecraft:blaze",
  "minecraft:camel",
  "minecraft:cat",
  "minecraft:cave_spider",
  "minecraft:chicken",
  "minecraft:cod",
  "minecraft:cow",
  "minecraft:creeper",
  "minecraft:dolphin",
  "minecraft:donkey",
  "minecraft:drowned",
  "minecraft:elder_guardian",
  "minecraft:ender_dragon",
  "minecraft:enderman",
  "minecraft:endermite",
  "minecraft:evoker",
  "minecraft:fox",
  "minecraft:frog",
  "minecraft:ghast",
  "minecraft:goat",
  "minecraft:guardian",
  "minecraft:hoglin",
  "minecraft:horse",
  "minecraft:husk",
  "minecraft:iron_golem",
  "minecraft:llama",
  "minecraft:magma_cube",
  "minecraft:mooshroom",
  "minecraft:mule",
  "minecraft:ocelot",
  "minecraft:panda",
  "minecraft:parrot",
  "minecraft:phantom",
  "minecraft:pig",
  "minecraft:piglin",
  "minecraft:piglin_brute",
  "minecraft:pillager",
  "minecraft:polar_bear",
  "minecraft:pufferfish",
  "minecraft:rabbit",
  "minecraft:ravager",
  "minecraft:salmon",
  "minecraft:sheep",
  "minecraft:shulker",
  "minecraft:silverfish",
  "minecraft:skeleton",
  "minecraft:skeleton_horse",
  "minecraft:slime",
  "minecraft:sniffer",
  "minecraft:snow_golem",
  "minecraft:spider",
  "minecraft:squid",
  "minecraft:stray",
  "minecraft:strider",
  "minecraft:tadpole",
  "minecraft:tropical_fish",
  "minecraft:turtle",
  "minecraft:vex",
  "minecraft:villager",
  "minecraft:vindicator",
  "minecraft:wandering_trader",
  "minecraft:warden",
  "minecraft:witch",
  "minecraft:wither",
  "minecraft:wither_skeleton",
  "minecraft:wolf",
  "minecraft:zoglin",
  "minecraft:zombie",
  "minecraft:zombie_horse",
  "minecraft:zombie_villager",
  "minecraft:zombified_piglin",
]);

export function npcEntityPreviewModelKey(entityType: NamespacedKey): NamespacedKey | null {
  if (DIRECT_ENTITY_3D_MODELS.has(entityType)) return entityType;
  return null;
}

export type NpcPreviewResolution =
  | {
      status: "ready";
      renderer: "player-skin";
      previewKey: NamespacedKey;
    }
  | {
      status: "ready";
      renderer: "entity-3d";
      previewKey: NamespacedKey;
      modelKey: NamespacedKey;
    }
  | {
      status: "unavailable";
      renderer: "entity-3d";
      previewKey: NamespacedKey;
      reason: string;
    };

export function resolveNpcPreview({
  entityType,
}: {
  entityType: string;
}): NpcPreviewResolution {
  if (entityType === "minecraft:player") {
    return {
      status: "ready",
      renderer: "player-skin",
      previewKey: "minecraft:player",
    };
  }

  const descriptor = npcEntityTypeDescriptor(entityType);
  const previewKey = descriptor?.previewKey ?? (entityType as NamespacedKey);
  if (!descriptor) {
    return {
      status: "unavailable",
      renderer: "entity-3d",
      previewKey,
      reason: "This NPC type isn’t in the certified living-entity catalog.",
    };
  }

  const modelKey = npcEntityPreviewModelKey(previewKey);
  if (!modelKey) {
    return {
      status: "unavailable",
      renderer: "entity-3d",
      previewKey,
      reason: "No 3D entity model is available for this NPC type yet.",
    };
  }

  return {
    status: "ready",
    renderer: "entity-3d",
    previewKey,
    modelKey,
  };
}

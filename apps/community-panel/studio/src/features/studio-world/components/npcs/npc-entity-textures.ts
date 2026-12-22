import type { NamespacedKey } from "@apeyron-engineering/shared-types";
import entities from "minecraft-renderer/src/three/entity/entities.json";

import tex_entity_bear_polarbear from "mc-assets/dist/other-textures/latest/entity/bear/polarbear.png";
import tex_entity_bee_bee from "mc-assets/dist/other-textures/latest/entity/bee/bee.png";
import tex_entity_bee_bee_angry from "mc-assets/dist/other-textures/latest/entity/bee/bee_angry.png";
import tex_entity_bee_bee_angry_nectar from "mc-assets/dist/other-textures/latest/entity/bee/bee_angry_nectar.png";
import tex_entity_bee_bee_nectar from "mc-assets/dist/other-textures/latest/entity/bee/bee_nectar.png";
import tex_entity_cow_brown_mooshroom from "mc-assets/dist/other-textures/latest/entity/cow/brown_mooshroom.png";
import tex_entity_cow_cow from "mc-assets/dist/other-textures/latest/entity/cow/cow.png";
import tex_entity_cow_red_mooshroom from "mc-assets/dist/other-textures/latest/entity/cow/red_mooshroom.png";
import tex_entity_fish_pufferfish from "mc-assets/dist/other-textures/latest/entity/fish/pufferfish.png";
import tex_entity_fish_salmon from "mc-assets/dist/other-textures/latest/entity/fish/salmon.png";
import tex_entity_fish_tropical_a from "mc-assets/dist/other-textures/latest/entity/fish/tropical_a.png";
import tex_entity_fish_tropical_a_pattern_1 from "mc-assets/dist/other-textures/latest/entity/fish/tropical_a_pattern_1.png";
import tex_entity_fish_tropical_a_pattern_2 from "mc-assets/dist/other-textures/latest/entity/fish/tropical_a_pattern_2.png";
import tex_entity_fish_tropical_a_pattern_3 from "mc-assets/dist/other-textures/latest/entity/fish/tropical_a_pattern_3.png";
import tex_entity_fish_tropical_a_pattern_4 from "mc-assets/dist/other-textures/latest/entity/fish/tropical_a_pattern_4.png";
import tex_entity_fish_tropical_a_pattern_5 from "mc-assets/dist/other-textures/latest/entity/fish/tropical_a_pattern_5.png";
import tex_entity_fish_tropical_a_pattern_6 from "mc-assets/dist/other-textures/latest/entity/fish/tropical_a_pattern_6.png";
import tex_entity_fish_tropical_b from "mc-assets/dist/other-textures/latest/entity/fish/tropical_b.png";
import tex_entity_fish_tropical_b_pattern_1 from "mc-assets/dist/other-textures/latest/entity/fish/tropical_b_pattern_1.png";
import tex_entity_fish_tropical_b_pattern_2 from "mc-assets/dist/other-textures/latest/entity/fish/tropical_b_pattern_2.png";
import tex_entity_fish_tropical_b_pattern_3 from "mc-assets/dist/other-textures/latest/entity/fish/tropical_b_pattern_3.png";
import tex_entity_fish_tropical_b_pattern_4 from "mc-assets/dist/other-textures/latest/entity/fish/tropical_b_pattern_4.png";
import tex_entity_fish_tropical_b_pattern_5 from "mc-assets/dist/other-textures/latest/entity/fish/tropical_b_pattern_5.png";
import tex_entity_fish_tropical_b_pattern_6 from "mc-assets/dist/other-textures/latest/entity/fish/tropical_b_pattern_6.png";
import tex_entity_guardian from "mc-assets/dist/other-textures/latest/entity/guardian.png";
import tex_entity_guardian_beam from "mc-assets/dist/other-textures/latest/entity/guardian_beam.png";
import tex_entity_guardian_elder from "mc-assets/dist/other-textures/latest/entity/guardian_elder.png";
import tex_entity_hoglin_hoglin from "mc-assets/dist/other-textures/latest/entity/hoglin/hoglin.png";
import tex_entity_hoglin_zoglin from "mc-assets/dist/other-textures/latest/entity/hoglin/zoglin.png";
import tex_entity_horse_armor_horse_armor_diamond from "mc-assets/dist/other-textures/latest/entity/horse/armor/horse_armor_diamond.png";
import tex_entity_horse_armor_horse_armor_gold from "mc-assets/dist/other-textures/latest/entity/horse/armor/horse_armor_gold.png";
import tex_entity_horse_armor_horse_armor_iron from "mc-assets/dist/other-textures/latest/entity/horse/armor/horse_armor_iron.png";
import tex_entity_horse_armor_horse_armor_leather from "mc-assets/dist/other-textures/latest/entity/horse/armor/horse_armor_leather.png";
import tex_entity_horse_donkey from "mc-assets/dist/other-textures/latest/entity/horse/donkey.png";
import tex_entity_horse_horse_black from "mc-assets/dist/other-textures/latest/entity/horse/horse_black.png";
import tex_entity_horse_horse_brown from "mc-assets/dist/other-textures/latest/entity/horse/horse_brown.png";
import tex_entity_horse_horse_chestnut from "mc-assets/dist/other-textures/latest/entity/horse/horse_chestnut.png";
import tex_entity_horse_horse_creamy from "mc-assets/dist/other-textures/latest/entity/horse/horse_creamy.png";
import tex_entity_horse_horse_darkbrown from "mc-assets/dist/other-textures/latest/entity/horse/horse_darkbrown.png";
import tex_entity_horse_horse_gray from "mc-assets/dist/other-textures/latest/entity/horse/horse_gray.png";
import tex_entity_horse_horse_markings_blackdots from "mc-assets/dist/other-textures/latest/entity/horse/horse_markings_blackdots.png";
import tex_entity_horse_horse_markings_white from "mc-assets/dist/other-textures/latest/entity/horse/horse_markings_white.png";
import tex_entity_horse_horse_markings_whitedots from "mc-assets/dist/other-textures/latest/entity/horse/horse_markings_whitedots.png";
import tex_entity_horse_horse_markings_whitefield from "mc-assets/dist/other-textures/latest/entity/horse/horse_markings_whitefield.png";
import tex_entity_horse_horse_skeleton from "mc-assets/dist/other-textures/latest/entity/horse/horse_skeleton.png";
import tex_entity_horse_horse_white from "mc-assets/dist/other-textures/latest/entity/horse/horse_white.png";
import tex_entity_horse_horse_zombie from "mc-assets/dist/other-textures/latest/entity/horse/horse_zombie.png";
import tex_entity_horse_mule from "mc-assets/dist/other-textures/latest/entity/horse/mule.png";
import tex_entity_illager_evoker from "mc-assets/dist/other-textures/latest/entity/illager/evoker.png";
import tex_entity_illager_ravager from "mc-assets/dist/other-textures/latest/entity/illager/ravager.png";
import tex_entity_illager_vindicator from "mc-assets/dist/other-textures/latest/entity/illager/vindicator.png";
import tex_entity_iron_golem_iron_golem from "mc-assets/dist/other-textures/latest/entity/iron_golem/iron_golem.png";
import tex_entity_panda_aggressive_panda from "mc-assets/dist/other-textures/latest/entity/panda/aggressive_panda.png";
import tex_entity_panda_brown_panda from "mc-assets/dist/other-textures/latest/entity/panda/brown_panda.png";
import tex_entity_panda_lazy_panda from "mc-assets/dist/other-textures/latest/entity/panda/lazy_panda.png";
import tex_entity_panda_panda from "mc-assets/dist/other-textures/latest/entity/panda/panda.png";
import tex_entity_panda_playful_panda from "mc-assets/dist/other-textures/latest/entity/panda/playful_panda.png";
import tex_entity_panda_weak_panda from "mc-assets/dist/other-textures/latest/entity/panda/weak_panda.png";
import tex_entity_panda_worried_panda from "mc-assets/dist/other-textures/latest/entity/panda/worried_panda.png";
import tex_entity_phantom from "mc-assets/dist/other-textures/latest/entity/phantom.png";
import tex_entity_pig_pig from "mc-assets/dist/other-textures/latest/entity/pig/pig.png";
import tex_entity_pig_pig_saddle from "mc-assets/dist/other-textures/latest/entity/pig/pig_saddle.png";
import tex_entity_piglin_piglin_brute from "mc-assets/dist/other-textures/latest/entity/piglin/piglin_brute.png";
import tex_entity_piglin_zombified_piglin from "mc-assets/dist/other-textures/latest/entity/piglin/zombified_piglin.png";
import tex_entity_rabbit_black from "mc-assets/dist/other-textures/latest/entity/rabbit/black.png";
import tex_entity_rabbit_brown from "mc-assets/dist/other-textures/latest/entity/rabbit/brown.png";
import tex_entity_rabbit_gold from "mc-assets/dist/other-textures/latest/entity/rabbit/gold.png";
import tex_entity_rabbit_salt from "mc-assets/dist/other-textures/latest/entity/rabbit/salt.png";
import tex_entity_rabbit_toast from "mc-assets/dist/other-textures/latest/entity/rabbit/toast.png";
import tex_entity_rabbit_white from "mc-assets/dist/other-textures/latest/entity/rabbit/white.png";
import tex_entity_rabbit_white_splotched from "mc-assets/dist/other-textures/latest/entity/rabbit/white_splotched.png";
import tex_entity_sheep_sheep from "mc-assets/dist/other-textures/latest/entity/sheep/sheep.png";
import tex_entity_sheep_sheep_fur from "mc-assets/dist/other-textures/latest/entity/sheep/sheep_fur.png";
import tex_entity_silverfish from "mc-assets/dist/other-textures/latest/entity/silverfish.png";
import tex_entity_skeleton_skeleton from "mc-assets/dist/other-textures/latest/entity/skeleton/skeleton.png";
import tex_entity_skeleton_stray from "mc-assets/dist/other-textures/latest/entity/skeleton/stray.png";
import tex_entity_skeleton_stray_overlay from "mc-assets/dist/other-textures/latest/entity/skeleton/stray_overlay.png";
import tex_entity_skeleton_wither_skeleton from "mc-assets/dist/other-textures/latest/entity/skeleton/wither_skeleton.png";
import tex_entity_slime_magmacube from "mc-assets/dist/other-textures/latest/entity/slime/magmacube.png";
import tex_entity_slime_slime from "mc-assets/dist/other-textures/latest/entity/slime/slime.png";
import tex_entity_snow_golem from "mc-assets/dist/other-textures/latest/entity/snow_golem.png";
import tex_entity_spider_cave_spider from "mc-assets/dist/other-textures/latest/entity/spider/cave_spider.png";
import tex_entity_squid from "mc-assets/dist/other-textures/latest/entity/squid.png";
import tex_entity_strider_strider from "mc-assets/dist/other-textures/latest/entity/strider/strider.png";
import tex_entity_strider_strider_cold from "mc-assets/dist/other-textures/latest/entity/strider/strider_cold.png";
import tex_entity_wandering_trader from "mc-assets/dist/other-textures/latest/entity/wandering_trader.png";
import tex_entity_wither_wither from "mc-assets/dist/other-textures/latest/entity/wither/wither.png";
import tex_entity_wither_wither_armor from "mc-assets/dist/other-textures/latest/entity/wither/wither_armor.png";
import tex_entity_wither_wither_invulnerable from "mc-assets/dist/other-textures/latest/entity/wither/wither_invulnerable.png";
import tex_entity_zombie_drowned from "mc-assets/dist/other-textures/latest/entity/zombie/drowned.png";
import tex_entity_zombie_husk from "mc-assets/dist/other-textures/latest/entity/zombie/husk.png";
import tex_entity_zombie_zombie from "mc-assets/dist/other-textures/latest/entity/zombie/zombie.png";

type TextureAsset = string | { src: string };

const TRANSPARENT_ENTITY_TEXTURE =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADElEQVR42mP8z8BQDwAFgwJ/lmM8kgAAAABJRU5ErkJggg==";

const MC_ASSET_TEXTURES: Partial<Record<string, TextureAsset>> = {
  "textures/entity/bear/polarbear": tex_entity_bear_polarbear,
  "textures/entity/bee/bee": tex_entity_bee_bee,
  "textures/entity/bee/bee_angry": tex_entity_bee_bee_angry,
  "textures/entity/bee/bee_angry_nectar": tex_entity_bee_bee_angry_nectar,
  "textures/entity/bee/bee_nectar": tex_entity_bee_bee_nectar,
  "textures/entity/cow/brown_mooshroom": tex_entity_cow_brown_mooshroom,
  "textures/entity/cow/cow": tex_entity_cow_cow,
  "textures/entity/cow/red_mooshroom": tex_entity_cow_red_mooshroom,
  "textures/entity/fish/pufferfish": tex_entity_fish_pufferfish,
  "textures/entity/fish/salmon": tex_entity_fish_salmon,
  "textures/entity/fish/tropical_a": tex_entity_fish_tropical_a,
  "textures/entity/fish/tropical_a_pattern_1": tex_entity_fish_tropical_a_pattern_1,
  "textures/entity/fish/tropical_a_pattern_2": tex_entity_fish_tropical_a_pattern_2,
  "textures/entity/fish/tropical_a_pattern_3": tex_entity_fish_tropical_a_pattern_3,
  "textures/entity/fish/tropical_a_pattern_4": tex_entity_fish_tropical_a_pattern_4,
  "textures/entity/fish/tropical_a_pattern_5": tex_entity_fish_tropical_a_pattern_5,
  "textures/entity/fish/tropical_a_pattern_6": tex_entity_fish_tropical_a_pattern_6,
  "textures/entity/fish/tropical_b": tex_entity_fish_tropical_b,
  "textures/entity/fish/tropical_b_pattern_1": tex_entity_fish_tropical_b_pattern_1,
  "textures/entity/fish/tropical_b_pattern_2": tex_entity_fish_tropical_b_pattern_2,
  "textures/entity/fish/tropical_b_pattern_3": tex_entity_fish_tropical_b_pattern_3,
  "textures/entity/fish/tropical_b_pattern_4": tex_entity_fish_tropical_b_pattern_4,
  "textures/entity/fish/tropical_b_pattern_5": tex_entity_fish_tropical_b_pattern_5,
  "textures/entity/fish/tropical_b_pattern_6": tex_entity_fish_tropical_b_pattern_6,
  "textures/entity/guardian": tex_entity_guardian,
  "textures/entity/guardian_beam": tex_entity_guardian_beam,
  "textures/entity/guardian_elder": tex_entity_guardian_elder,
  "textures/entity/hoglin/hoglin": tex_entity_hoglin_hoglin,
  "textures/entity/hoglin/zoglin": tex_entity_hoglin_zoglin,
  "textures/entity/horse/armor/horse_armor_diamond": tex_entity_horse_armor_horse_armor_diamond,
  "textures/entity/horse/armor/horse_armor_gold": tex_entity_horse_armor_horse_armor_gold,
  "textures/entity/horse/armor/horse_armor_iron": tex_entity_horse_armor_horse_armor_iron,
  "textures/entity/horse/armor/horse_armor_leather": tex_entity_horse_armor_horse_armor_leather,
  "textures/entity/horse/donkey": tex_entity_horse_donkey,
  "textures/entity/horse/horse_black": tex_entity_horse_horse_black,
  "textures/entity/horse/horse_brown": tex_entity_horse_horse_brown,
  "textures/entity/horse/horse_chestnut": tex_entity_horse_horse_chestnut,
  "textures/entity/horse/horse_creamy": tex_entity_horse_horse_creamy,
  "textures/entity/horse/horse_darkbrown": tex_entity_horse_horse_darkbrown,
  "textures/entity/horse/horse_gray": tex_entity_horse_horse_gray,
  "textures/entity/horse/horse_markings_blackdots": tex_entity_horse_horse_markings_blackdots,
  "textures/entity/horse/horse_markings_white": tex_entity_horse_horse_markings_white,
  "textures/entity/horse/horse_markings_whitedots": tex_entity_horse_horse_markings_whitedots,
  "textures/entity/horse/horse_markings_whitefield": tex_entity_horse_horse_markings_whitefield,
  "textures/entity/horse/horse_skeleton": tex_entity_horse_horse_skeleton,
  "textures/entity/horse/horse_white": tex_entity_horse_horse_white,
  "textures/entity/horse/horse_zombie": tex_entity_horse_horse_zombie,
  "textures/entity/horse/mule": tex_entity_horse_mule,
  "textures/entity/illager/evoker": tex_entity_illager_evoker,
  "textures/entity/illager/ravager": tex_entity_illager_ravager,
  "textures/entity/illager/vindicator": tex_entity_illager_vindicator,
  "textures/entity/iron_golem/iron_golem": tex_entity_iron_golem_iron_golem,
  "textures/entity/panda/aggressive_panda": tex_entity_panda_aggressive_panda,
  "textures/entity/panda/brown_panda": tex_entity_panda_brown_panda,
  "textures/entity/panda/lazy_panda": tex_entity_panda_lazy_panda,
  "textures/entity/panda/panda": tex_entity_panda_panda,
  "textures/entity/panda/playful_panda": tex_entity_panda_playful_panda,
  "textures/entity/panda/weak_panda": tex_entity_panda_weak_panda,
  "textures/entity/panda/worried_panda": tex_entity_panda_worried_panda,
  "textures/entity/phantom": tex_entity_phantom,
  "textures/entity/pig/pig": tex_entity_pig_pig,
  "textures/entity/pig/pig_saddle": tex_entity_pig_pig_saddle,
  "textures/entity/piglin/piglin_brute": tex_entity_piglin_piglin_brute,
  "textures/entity/piglin/zombified_piglin": tex_entity_piglin_zombified_piglin,
  "textures/entity/rabbit/black": tex_entity_rabbit_black,
  "textures/entity/rabbit/brown": tex_entity_rabbit_brown,
  "textures/entity/rabbit/gold": tex_entity_rabbit_gold,
  "textures/entity/rabbit/salt": tex_entity_rabbit_salt,
  "textures/entity/rabbit/toast": tex_entity_rabbit_toast,
  "textures/entity/rabbit/white": tex_entity_rabbit_white,
  "textures/entity/rabbit/white_splotched": tex_entity_rabbit_white_splotched,
  "textures/entity/sheep/sheep": tex_entity_sheep_sheep,
  "textures/entity/sheep/sheep_fur": tex_entity_sheep_sheep_fur,
  "textures/entity/silverfish": tex_entity_silverfish,
  "textures/entity/skeleton/skeleton": tex_entity_skeleton_skeleton,
  "textures/entity/skeleton/stray": tex_entity_skeleton_stray,
  "textures/entity/skeleton/stray_overlay": tex_entity_skeleton_stray_overlay,
  "textures/entity/skeleton/wither_skeleton": tex_entity_skeleton_wither_skeleton,
  "textures/entity/slime/magmacube": tex_entity_slime_magmacube,
  "textures/entity/slime/slime": tex_entity_slime_slime,
  "textures/entity/snow_golem": tex_entity_snow_golem,
  "textures/entity/spider/cave_spider": tex_entity_spider_cave_spider,
  "textures/entity/squid": tex_entity_squid,
  "textures/entity/strider/strider": tex_entity_strider_strider,
  "textures/entity/strider/strider_cold": tex_entity_strider_strider_cold,
  "textures/entity/wandering_trader": tex_entity_wandering_trader,
  "textures/entity/wither/wither": tex_entity_wither_wither,
  "textures/entity/wither/wither_armor": tex_entity_wither_wither_armor,
  "textures/entity/wither/wither_invulnerable": tex_entity_wither_wither_invulnerable,
  "textures/entity/zombie/drowned": tex_entity_zombie_drowned,
  "textures/entity/zombie/husk": tex_entity_zombie_husk,
  "textures/entity/zombie/zombie": tex_entity_zombie_zombie,
};

function entityName(modelKey: NamespacedKey): string {
  return modelKey.replace(/^minecraft:/, "");
}

function textureAssetUrl(asset: TextureAsset): string {
  return typeof asset === "string" ? asset : asset.src;
}

function resolveEntityTexture(texture: unknown): string {
  if (typeof texture !== "string") return TRANSPARENT_ENTITY_TEXTURE;
  if (texture.startsWith("data:image/")) return texture;
  return textureAssetUrl(MC_ASSET_TEXTURES[texture] ?? TRANSPARENT_ENTITY_TEXTURE);
}

export function npcEntityTextureOverrides(modelKey: NamespacedKey): Record<string, string> | undefined {
  const definition = (entities as Record<string, { textures?: Record<string, unknown> } | undefined>)[
    entityName(modelKey)
  ];
  if (!definition?.textures) return undefined;

  return Object.fromEntries(
    Object.entries(definition.textures).map(([slot, texture]) => [slot, resolveEntityTexture(texture)]),
  );
}

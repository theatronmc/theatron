import { describe, expect, test } from "bun:test";
import { ITEM_MATERIAL_KEYS, isItemMaterialOn } from "./item-materials";
import { VANILLA_FLOW_ITEM_KEYS } from "./minecraft-flow-registries";
import { PLUGIN_EXACT_TARGET_NAMES, type PluginExactTargetName } from "./plugin-targets";

const FIRST_LANE = PLUGIN_EXACT_TARGET_NAMES[0];
const LAST_LANE = PLUGIN_EXACT_TARGET_NAMES[PLUGIN_EXACT_TARGET_NAMES.length - 1] ?? FIRST_LANE;

function laneSize(target: PluginExactTargetName): number {
  return ITEM_MATERIAL_KEYS.filter((key) => isItemMaterialOn(target, key)).length;
}

describe("item materials per lane", () => {
  test("the last lane is the vanilla flow registry, the anchor that earlier lanes are derived from", () => {
    const vanilla = new Set<string>(VANILLA_FLOW_ITEM_KEYS);
    const lane = ITEM_MATERIAL_KEYS.filter((key) => isItemMaterialOn(LAST_LANE, key));
    expect(lane.every((key) => vanilla.has(key))).toBe(true);
    expect(lane).toHaveLength(vanilla.size);
  });

  test("lanes are derived walking back from the last lane, so an item added later is absent earlier", () => {
    expect(isItemMaterialOn("paper-1.21.6", "minecraft:music_disc_lava_chicken")).toBe(false);
    expect(isItemMaterialOn("paper-1.21.7", "minecraft:music_disc_lava_chicken")).toBe(true);
    expect(isItemMaterialOn("paper-1.21.11", "minecraft:golden_dandelion")).toBe(false);
    expect(isItemMaterialOn("paper-26.1.2", "minecraft:golden_dandelion")).toBe(true);
  });

  test("regenerating the flow registry alone does not shift the lane sizes", () => {
    expect(laneSize(FIRST_LANE)).toBe(1384);
    expect(laneSize(LAST_LANE)).toBe(1505);
  });
});

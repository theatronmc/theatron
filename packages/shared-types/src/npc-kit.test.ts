import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { compareCodeUnits } from "./code-unit-order";
import { DEFAULT_GOAL, PLAYERS, RANGED_WEAPONS, isArmed, isRangedWeapon } from "./npc-kit";

const pluginNpcSpec = readFileSync(
  join(
    import.meta.dir,
    "../../../apps/plugin/modules/regions/src/main/java/com/apeyron/theatron/module/regions/NpcSpec.java",
  ),
  "utf8",
);

function javaMethodBody(name: string): string {
  const start = pluginNpcSpec.indexOf(` ${name}(`);
  if (start < 0) throw new Error(`NpcSpec.java has no ${name} method`);
  const open = pluginNpcSpec.indexOf("{", start);
  const close = pluginNpcSpec.indexOf("\n        }", open);
  return pluginNpcSpec.slice(open, close);
}

test("the plugin shoots with the same weapons the Studio calls ranged", () => {
  const rangedCase = /case ([^>]+) -> true;/.exec(javaMethodBody("isRanged"))?.[1] ?? "";
  const pluginWeapons = [...rangedCase.matchAll(/"([a-z_]+)"/g)].map((match) => `minecraft:${match[1]}`);
  expect(pluginWeapons.toSorted(compareCodeUnits)).toEqual([...RANGED_WEAPONS].toSorted(compareCodeUnits));
  expect(isRangedWeapon("bow")).toBe(true);
  expect(isRangedWeapon("minecraft:iron_sword")).toBe(false);
});

test("the plugin arms an objective under the same rule as the Studio", () => {
  expect(javaMethodBody("isArmed")).toContain("return stance != Stance.IGNORE && !targets.isEmpty();");
  expect(isArmed({ ...DEFAULT_GOAL, stance: "ignore", targets: [PLAYERS] })).toBe(false);
  expect(isArmed({ ...DEFAULT_GOAL, stance: "hunt", targets: [] })).toBe(false);
  expect(isArmed({ ...DEFAULT_GOAL, stance: "hunt", targets: [PLAYERS] })).toBe(true);
});

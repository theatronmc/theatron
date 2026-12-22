import {
  recognizeItemMechanicPresets,
  type ItemMechanicPreset,
  type ItemMechanicPresetType,
} from "./item-mechanic-presets";
import type { PublishCaptureCandidate } from "./authoring";

/** Presentation evidence only: never projected into the executable manifest. */
export type ItemMechanicReview = Record<string, ItemMechanicPreset[]>;
export function captureItemMechanicReview(candidate: Pick<PublishCaptureCandidate, "composition">): ItemMechanicReview {
  return Object.fromEntries(
    (candidate.composition.items ?? []).map((item) => [
      item.key,
      recognizeItemMechanicPresets(Array.isArray(item.body.interactions) ? item.body.interactions : [], item.key).map(
        (group) => group.preset,
      ),
    ]),
  );
}
export function itemMechanicPresetName(type: ItemMechanicPresetType): string {
  return {
    cone: "Area sweep",
    "hit-effect": "On-hit effect",
    "hit-knockback": "On-hit knockback",
    lightning: "Lightning",
    "explosive-projectile": "Projectile",
    "charged-thrust": "Charged thrust",
    bleeding: "Bleeding",
    combo: "Combo",
    lifeleech: "Life leech",
    "area-mining": "Area mining",
    "harvest-replant": "Harvest and replant",
  }[type];
}
const number = (value: number) => (Number.isFinite(value) ? String(value) : "—");
const families = { any: "any harvestable block", pickaxe: "pickaxe", axe: "axe", shovel: "shovel", hoe: "hoe" };
const crops = {
  wheat: "Wheat",
  carrots: "Carrots",
  potatoes: "Potatoes",
  beetroots: "Beetroots",
  netherWart: "Nether wart",
};
export function itemMechanicPresetSummary(preset: ItemMechanicPreset): string {
  const cooldown =
    preset.cooldownSeconds === 0 ? "No cooldown." : `Cooldown: ${number(preset.cooldownSeconds)} seconds.`;
  switch (preset.type) {
    case "cone":
      return `Left click, main hand: vanilla swing and a ${number(preset.angle)}° sweep, range ${number(preset.range)} blocks, up to ${number(preset.maxTargets)} visible secondary targets, ${number(preset.damageHearts)} hearts per target. The direct melee target only takes the normal hit. ${cooldown}`;
    case "hit-effect":
      return `After a successful hit, applies ${preset.effect} level ${preset.amplifier + 1} for ${number(preset.durationSeconds)} seconds. ${cooldown}`;
    case "hit-knockback":
      return `After a successful hit, knocks the target back with strength ${number(preset.strength)}. ${cooldown}`;
    case "lightning":
      return `Right click, main hand: ${number(preset.strikes)} ${preset.mode === "visual" ? "visual-only lightning strikes, no damage" : "damaging lightning strikes"}, range ${number(preset.range)} blocks, spread ${number(preset.spread)} blocks. ${cooldown}`;
    case "explosive-projectile":
      const terrain =
        preset.terrain === "none" ? "Does not break blocks." : "Breaks blocks only where protections allow it.";
      return preset.explosive
        ? `Right click, main hand: explosive ${preset.kind} projectile, speed ${number(preset.speed)} blocks/tick, power ${number(preset.power)}. ${terrain} ${cooldown}`
        : `Right click, main hand: vanilla ${preset.kind} projectile, speed ${number(preset.speed)} blocks/tick, no added explosion. ${cooldown}`;
    case "charged-thrust": {
      const dash = preset.dashSpeed
        ? `Forward dash up to ${number(preset.dashSpeed)} blocks/tick, proportional to the charge. `
        : "No character dash. ";
      return `Right click starts charging, left click releases, main hand. ${dash}Full charge in ${number(preset.chargeSeconds)} seconds, minimum ${number(preset.minimumChargePercent)}%, maximum hold ${number(preset.maxHoldSeconds)} seconds. Range ${number(preset.range)}, radius ${number(preset.radius)}, up to ${number(preset.maxTargets)} targets; damage from ${number(preset.minimumDamageHearts)} to ${number(preset.damageHearts)} hearts, knockback from ${number(preset.minimumKnockback)} to ${number(preset.knockback)}. An invalid release does not start the cooldown; a valid release starts it even with no targets. ${cooldown}`;
    }
    case "bleeding":
      return `After a successful hit: ${number(preset.chancePercent)}% chance of bleeding, ${number(preset.damageHearts)} hearts every ${number(preset.intervalSeconds)} seconds for ${number(preset.durationSeconds)} seconds. Up to ${number(Math.floor(Math.round(preset.durationSeconds * 20) / Math.round(preset.intervalSeconds * 20)) * preset.damageHearts)} hearts in total if every damage tick is allowed. A new application renews the duration without stacking effects. ${cooldown}`;
    case "combo":
      return `${number(preset.hits)} successful hits on the same target, within ${number(preset.windowSeconds)} seconds between hits: final knockback horizontal ${number(preset.horizontal)}, vertical ${number(preset.vertical)}. No extra damage. Changing target or item, or pausing, resets the sequence. ${cooldown}`;
    case "lifeleech":
      return `After a successful hit, recovers up to ${number(preset.hearts)} hearts, within the damage dealt and the missing health. ${cooldown}`;
    case "area-mining":
      return `After breaking a block: radius ${number(preset.radius)}, depth ${number(preset.depth)}, ${families[preset.family]}. Up to ${number((2 * preset.radius + 1) ** 2 * preset.depth - 1)} extra blocks; protected, changed or unharvestable blocks are skipped. ${cooldown}`;
    case "harvest-replant":
      return `Right click on a block, main hand: radius ${number(preset.radius)}, height ${number(preset.height)}; ${preset.crops.map((crop) => crops[crop]).join(", ")}. ${preset.replant === "inventory" ? "Replants with plain seeds from the inventory, consumed only after the removal and placement are allowed." : "Harvest only, no replanting."} ${cooldown}`;
  }
}

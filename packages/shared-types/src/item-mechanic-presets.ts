import type { ItemInteractionBinding } from "./item-interactions";
import { compareCodeUnits } from "./code-unit-order";

export const ITEM_MECHANIC_PRESET_TYPES = [
  "lifeleech",
  "area-mining",
  "harvest-replant",
  "bleeding",
  "combo",
  "cone",
  "hit-effect",
  "hit-knockback",
  "lightning",
  "explosive-projectile",
  "charged-thrust",
] as const;
export type ItemMechanicPresetType = (typeof ITEM_MECHANIC_PRESET_TYPES)[number];
export const ITEM_MECHANIC_HIT_EFFECTS = ["poison", "slowness", "weakness", "wither", "blindness", "glowing"] as const;
export const ITEM_MECHANIC_PROJECTILES = [
  "arrow",
  "spectral-arrow",
  "trident",
  "egg",
  "ender-pearl",
  "experience-bottle",
  "fireball",
  "small-fireball",
  "dragon-fireball",
  "wither-skull",
  "llama-spit",
  "wind-charge",
  "snowball",
] as const;
export const ITEM_MECHANIC_EXPLOSIVE_PROJECTILES = ["fireball", "wither-skull", "charged-wither-skull"] as const;
export const ITEM_MECHANIC_CROPS = ["wheat", "carrots", "potatoes", "beetroots", "netherWart"] as const;
export type ItemMechanicCrop = (typeof ITEM_MECHANIC_CROPS)[number];
export const ITEM_MECHANIC_FAMILIES = ["any", "pickaxe", "axe", "shovel", "hoe"] as const;
type Base = { version: 1; cooldownSeconds: number };
export type ItemMechanicPreset = Base &
  (
    | { type: "cone"; range: number; angle: number; maxTargets: number; damageHearts: number }
    | {
        type: "hit-effect";
        effect: (typeof ITEM_MECHANIC_HIT_EFFECTS)[number];
        durationSeconds: number;
        amplifier: number;
      }
    | { type: "hit-knockback"; strength: number }
    | { type: "lightning"; range: number; strikes: number; spread: number; mode: "damaging" | "visual" }
    | {
        type: "explosive-projectile";
        explosive: boolean;
        kind: (typeof ITEM_MECHANIC_PROJECTILES)[number] | "charged-wither-skull";
        speed: number;
        power: number;
        terrain: "none" | "protected";
      }
    | {
        type: "charged-thrust";
        dashSpeed?: number;
        chargeSeconds: number;
        minimumChargePercent: number;
        maxHoldSeconds: number;
        range: number;
        radius: number;
        maxTargets: number;
        minimumDamageHearts: number;
        damageHearts: number;
        minimumKnockback: number;
        knockback: number;
      }
    | { type: "lifeleech"; hearts: number }
    | {
        type: "bleeding";
        chancePercent: number;
        damageHearts: number;
        intervalSeconds: number;
        durationSeconds: number;
      }
    | { type: "combo"; hits: number; windowSeconds: number; horizontal: number; vertical: number }
    | { type: "area-mining"; radius: number; depth: number; family: (typeof ITEM_MECHANIC_FAMILIES)[number] }
    | {
        type: "harvest-replant";
        radius: number;
        height: number;
        crops: ItemMechanicCrop[];
        replant: "inventory" | "none";
      }
  );
export type ItemMechanicPresetIssue = { path: string; code: string; message: string };
export interface ItemMechanicPresetCatalog {
  types: ItemMechanicPresetType[];
  lockDigest: string;
}
export interface ItemMechanicPresetPreflight {
  valid: boolean;
  diagnostics: ItemMechanicPresetIssue[];
  lockDigest: string;
}
const templates = {
  cone: ["theatron:item.interact", "theatron:combat.filtered-cone"],
  "hit-effect": ["theatron:item.hit", "theatron:combat.hit-effect"],
  "hit-knockback": ["theatron:item.hit", "theatron:combat.hit-knockback"],
  lightning: ["theatron:item.interact", "theatron:combat.lightning"],
  "explosive-projectile": [
    "theatron:item.interact",
    "theatron:combat.projectile",
    "theatron:item.launch-projectile",
    "theatron:logic.binary64",
  ],
  "charged-thrust": [
    "theatron:item.interact",
    "theatron:combat.thrust",
    "theatron:combat.thrust-charge",
    "theatron:combat.thrust-release",
    "theatron:item.cooldown-ready",
    "theatron:item.set-cooldown",
    "theatron:logic.branch",
  ],
  bleeding: ["theatron:item.hit", "theatron:combat.bleed"],
  combo: ["theatron:item.hit", "theatron:combat.combo"],
  lifeleech: ["theatron:item.hit", "theatron:combat.lifeleech"],
  "area-mining": ["theatron:item.break", "theatron:farming.area-mining"],
  "harvest-replant": ["theatron:item.interact", "theatron:farming.harvest"],
} as const;
export function availableItemMechanicPresetTypes(
  entries: readonly { id: string; revision: number }[],
): ItemMechanicPresetType[] {
  const ids = new Set(entries.filter((entry) => entry.revision === 1).map((entry) => entry.id));
  return ITEM_MECHANIC_PRESET_TYPES.filter((type) =>
    [...templates[type], "theatron:item.use"].every((id) => ids.has(id)),
  );
}
export function defaultItemMechanicPreset(type: ItemMechanicPresetType): ItemMechanicPreset {
  const base = { version: 1 as const, cooldownSeconds: 0 };
  switch (type) {
    case "cone":
      return { ...base, type, cooldownSeconds: 2, range: 3, angle: 90, maxTargets: 3, damageHearts: 2 };
    case "hit-effect":
      return { ...base, type, cooldownSeconds: 2, effect: "poison", durationSeconds: 3, amplifier: 0 };
    case "hit-knockback":
      return { ...base, type, cooldownSeconds: 2, strength: 1 };
    case "lightning":
      return { ...base, type, cooldownSeconds: 2, range: 12, strikes: 1, spread: 0, mode: "visual" };
    case "explosive-projectile":
      return {
        ...base,
        type,
        cooldownSeconds: 2,
        explosive: true,
        kind: "fireball",
        speed: 1,
        power: 1,
        terrain: "none",
      };
    case "charged-thrust":
      return {
        ...base,
        type,
        dashSpeed: 1,
        cooldownSeconds: 2,
        chargeSeconds: 1,
        minimumChargePercent: 50,
        maxHoldSeconds: 3,
        range: 4,
        radius: 0.5,
        maxTargets: 2,
        minimumDamageHearts: 1,
        damageHearts: 3,
        minimumKnockback: 0,
        knockback: 1,
      };
    case "bleeding":
      return { ...base, type, chancePercent: 25, damageHearts: 0.5, intervalSeconds: 1, durationSeconds: 5 };
    case "combo":
      return { ...base, type, hits: 3, windowSeconds: 2, horizontal: 1, vertical: 0.3 };
    case "lifeleech":
      return { ...base, type, hearts: 1 };
    case "area-mining":
      return { ...base, type, radius: 1, depth: 1, family: "pickaxe" };
    case "harvest-replant":
      return { ...base, type, radius: 0, height: 0, crops: [...ITEM_MECHANIC_CROPS], replant: "inventory" };
  }
}
export function itemMechanicMaximumAdditionalBlocks(radius: number, depth: number): number {
  return (2 * radius + 1) ** 2 * depth - 1;
}
/** Round only after validating the exact public step; avoids binary64 errors such as 0.15 * 20. */
export function itemMechanicCooldownTicks(seconds: number): number {
  return Math.round(seconds * 20);
}
const PRESET_FIELDS: Record<ItemMechanicPresetType, readonly string[]> = {
  cone: ["range", "angle", "maxTargets", "damageHearts"],
  lightning: ["range", "strikes", "spread", "mode"],
  "hit-effect": ["effect", "durationSeconds", "amplifier"],
  "hit-knockback": ["strength"],
  "explosive-projectile": ["explosive", "kind", "speed", "power", "terrain"],
  "charged-thrust": [
    "dashSpeed",
    "chargeSeconds",
    "minimumChargePercent",
    "maxHoldSeconds",
    "range",
    "radius",
    "maxTargets",
    "minimumDamageHearts",
    "damageHearts",
    "minimumKnockback",
    "knockback",
  ],
  bleeding: ["chancePercent", "damageHearts", "intervalSeconds", "durationSeconds"],
  combo: ["hits", "windowSeconds", "horizontal", "vertical"],
  lifeleech: ["hearts"],
  "area-mining": ["radius", "depth", "family"],
  "harvest-replant": ["radius", "height", "crops", "replant"],
};
type PresetCheck = {
  preset: Record<string, unknown>;
  path: string;
  fail: (path: string, code: string, message: string) => void;
};
function bounded(check: PresetCheck, field: string, min: number, max: number, step = 1): void {
  const number = check.preset[field];
  if (
    typeof number !== "number" ||
    !Number.isFinite(number) ||
    number < min ||
    number > max ||
    number !== Math.round(number / step) / (1 / step)
  )
    check.fail(`${check.path}.${field}`, "range", `Enter a value from ${min} to ${max}, in steps of ${step}.`);
}
function atMost(check: PresetCheck, lower: string, upper: string, message: string): void {
  const low = check.preset[lower];
  const high = check.preset[upper];
  if (typeof low === "number" && typeof high === "number" && low > high)
    check.fail(`${check.path}.${lower}`, "order", message);
}
function checkReachAndDamage(check: PresetCheck): void {
  bounded(check, "range", 1, 16, 0.5);
  bounded(check, "maxTargets", 1, 8);
  bounded(check, "damageHearts", 0.5, 20, 0.5);
}
function checkChargedThrust(check: PresetCheck): void {
  checkReachAndDamage(check);
  if (check.preset.dashSpeed !== undefined) bounded(check, "dashSpeed", 0, 2, 0.1);
  bounded(check, "chargeSeconds", 0.05, 10, 0.05);
  bounded(check, "minimumChargePercent", 0, 100);
  bounded(check, "maxHoldSeconds", 0.05, 60, 0.05);
  bounded(check, "radius", 0.1, 4, 0.1);
  bounded(check, "minimumDamageHearts", 0.5, 20, 0.5);
  bounded(check, "minimumKnockback", 0, 4, 0.1);
  bounded(check, "knockback", 0, 4, 0.1);
  atMost(check, "chargeSeconds", "maxHoldSeconds", "The charge must complete within the maximum hold time.");
  atMost(check, "minimumDamageHearts", "damageHearts", "The minimum damage cannot exceed the full-charge damage.");
  atMost(check, "minimumKnockback", "knockback", "The minimum knockback cannot exceed the full-charge knockback.");
}
function checkExplosiveProjectile(check: PresetCheck): void {
  const { preset, path, fail } = check;
  bounded(check, "speed", 0.05, 4, 0.05);
  bounded(check, "power", 0, 4, 0.1);
  if (typeof preset.explosive !== "boolean")
    fail(`${path}.explosive`, "explosive", "Choose a plain or explosive projectile.");
  const supported = preset.explosive ? ITEM_MECHANIC_EXPLOSIVE_PROJECTILES : ITEM_MECHANIC_PROJECTILES;
  if (!(supported as readonly string[]).includes(String(preset.kind)))
    fail(`${path}.kind`, "kind", "Choose a projectile supported in this mode.");
  if (preset.terrain !== "none" && preset.terrain !== "protected")
    fail(`${path}.terrain`, "terrain", "Choose a supported terrain mode.");
}
function checkBleeding(check: PresetCheck): void {
  const { preset, path, fail } = check;
  bounded(check, "chancePercent", 1, 100);
  bounded(check, "damageHearts", 0.5, 20, 0.5);
  bounded(check, "intervalSeconds", 1, 60, 0.05);
  bounded(check, "durationSeconds", 1, 60, 0.05);
  if (
    typeof preset.intervalSeconds === "number" &&
    typeof preset.durationSeconds === "number" &&
    preset.intervalSeconds > preset.durationSeconds
  )
    fail(`${path}.intervalSeconds`, "interval", "The interval cannot exceed the duration.");
}
function checkCombo(check: PresetCheck): void {
  const { preset, path, fail } = check;
  bounded(check, "hits", 2, 16);
  bounded(check, "windowSeconds", 0.05, 60, 0.05);
  bounded(check, "horizontal", 0, 4, 0.1);
  bounded(check, "vertical", 0, 2, 0.1);
  if (
    typeof preset.cooldownSeconds === "number" &&
    typeof preset.windowSeconds === "number" &&
    preset.cooldownSeconds > preset.windowSeconds
  )
    fail(`${path}.cooldownSeconds`, "combo-cooldown", "The cooldown between hits cannot exceed the combo window.");
}
function checkHarvestReplant(check: PresetCheck): void {
  const { preset, path, fail } = check;
  bounded(check, "radius", 0, 4);
  bounded(check, "height", 0, 4);
  if (
    !Array.isArray(preset.crops) ||
    !preset.crops.length ||
    preset.crops.some((crop) => !ITEM_MECHANIC_CROPS.includes(crop)) ||
    new Set(preset.crops).size !== preset.crops.length
  )
    fail(`${path}.crops`, "crops", "Select at least one supported crop, without duplicates.");
  if (preset.replant !== "inventory" && preset.replant !== "none")
    fail(`${path}.replant`, "replant", "Choose a supported replanting mode.");
}
const PRESET_CHECKS: Record<ItemMechanicPresetType, (check: PresetCheck) => void> = {
  cone: (check) => {
    checkReachAndDamage(check);
    bounded(check, "angle", 1, 180);
  },
  "hit-effect": (check) => {
    bounded(check, "durationSeconds", 0.05, 60, 0.05);
    bounded(check, "amplifier", 0, 4);
    if (!ITEM_MECHANIC_HIT_EFFECTS.includes(check.preset.effect as (typeof ITEM_MECHANIC_HIT_EFFECTS)[number]))
      check.fail(`${check.path}.effect`, "effect", "Choose a supported effect.");
  },
  "hit-knockback": (check) => bounded(check, "strength", 0.1, 4, 0.1),
  lightning: (check) => {
    bounded(check, "range", 1, 32);
    bounded(check, "strikes", 1, 8);
    bounded(check, "spread", 0, 4, 0.1);
    if (check.preset.mode !== "damaging" && check.preset.mode !== "visual")
      check.fail(`${check.path}.mode`, "mode", "Choose visual or damaging lightning.");
  },
  "explosive-projectile": checkExplosiveProjectile,
  "charged-thrust": checkChargedThrust,
  bleeding: checkBleeding,
  combo: checkCombo,
  lifeleech: (check) => bounded(check, "hearts", 0.5, 20, 0.5),
  "area-mining": (check) => {
    bounded(check, "radius", 1, 4);
    bounded(check, "depth", 1, 3);
    if (!ITEM_MECHANIC_FAMILIES.includes(check.preset.family as (typeof ITEM_MECHANIC_FAMILIES)[number]))
      check.fail(`${check.path}.family`, "family", "Choose a supported block family.");
  },
  "harvest-replant": checkHarvestReplant,
};
function validatePreset(preset: unknown, path: string, seen: Set<string>, issues: ItemMechanicPresetIssue[]): void {
  const fail = (at: string, code: string, message: string) => {
    issues.push({ path: at, code: `item.preset.${code}`, message });
  };
  if (!record(preset)) {
    fail(path, "object", "Invalid mechanic configuration.");
    return;
  }
  const type = preset.type;
  if (!ITEM_MECHANIC_PRESET_TYPES.includes(type as ItemMechanicPresetType)) {
    fail(`${path}.type`, "type", "Mechanic not supported.");
    return;
  }
  if (seen.has(String(type))) fail(`${path}.type`, "duplicate", "You can add only one mechanic per type.");
  seen.add(String(type));
  const fields = ["type", "version", "cooldownSeconds", ...PRESET_FIELDS[type as ItemMechanicPresetType]];
  for (const key of Object.keys(preset))
    if (!fields.includes(key)) fail(`${path}.${key}`, "field", "Field not supported.");
  if (preset.version !== 1) fail(`${path}.version`, "version", "Mechanic version not supported.");
  const check: PresetCheck = { preset, path, fail };
  bounded(check, "cooldownSeconds", 0, 3600, 0.05);
  PRESET_CHECKS[type as ItemMechanicPresetType](check);
}
export function validateItemMechanicPresets(value: unknown): ItemMechanicPresetIssue[] {
  if (!Array.isArray(value) || value.length > ITEM_MECHANIC_PRESET_TYPES.length)
    return [
      {
        path: "presets",
        code: "item.preset.list",
        message: `Add at most ${ITEM_MECHANIC_PRESET_TYPES.length} mechanics.`,
      },
    ];
  const issues: ItemMechanicPresetIssue[] = [];
  const seen = new Set<string>();
  value.forEach((preset: unknown, index) => validatePreset(preset, `presets.${index}`, seen, issues));
  return issues;
}
type PresetItemRef = { kind: string; key: string };
type PresetNode = { id: string; entryId: string; revision: number; configuration: Record<string, unknown> };
type PlainPreset = Exclude<ItemMechanicPreset, { type: "charged-thrust" }>;
function graphEdge(from: string, port: string, to: string, input: string) {
  return { from: { node: from, port }, to: { node: to, port: input } };
}
function observedConfiguration(type: PlainPreset["type"]): Record<string, unknown> {
  if (type === "harvest-replant") return { hand: "main", button: "right", target: "block" };
  if (type === "cone") return { hand: "main", button: "left", target: "any" };
  if (type === "lightning" || type === "explosive-projectile") return { hand: "main", button: "right", target: "any" };
  return {};
}
function effectConfiguration(preset: PlainPreset, item: PresetItemRef): Record<string, unknown> {
  switch (preset.type) {
    case "cone":
      return {
        range: String(preset.range),
        angle: String(preset.angle),
        maxTargets: preset.maxTargets,
        damage: String(preset.damageHearts * 2),
      };
    case "hit-effect":
      return {
        effect: `minecraft:${preset.effect}`,
        durationTicks: itemMechanicCooldownTicks(preset.durationSeconds),
        amplifier: preset.amplifier,
      };
    case "hit-knockback":
      return { strength: String(preset.strength) };
    case "lightning":
      return { range: preset.range, strikes: preset.strikes, spread: String(preset.spread), mode: preset.mode };
    case "explosive-projectile":
      return {
        item,
        kind: preset.kind,
        speed: String(preset.speed),
        power: String(preset.power),
        terrain: preset.terrain,
        charges: 0,
      };
    case "bleeding":
      return {
        item,
        chance: String(preset.chancePercent / 100),
        damage: String(preset.damageHearts * 2),
        interval: itemMechanicCooldownTicks(preset.intervalSeconds),
        duration: itemMechanicCooldownTicks(preset.durationSeconds),
      };
    case "combo":
      return {
        item,
        hits: preset.hits,
        window: itemMechanicCooldownTicks(preset.windowSeconds),
        horizontal: String(preset.horizontal),
        vertical: String(preset.vertical),
      };
    case "lifeleech":
      return { amount: String(preset.hearts * 2) };
    case "area-mining":
      return { radius: preset.radius, depth: preset.depth, mineable: preset.family };
    case "harvest-replant":
      return {
        radius: preset.radius,
        height: preset.height,
        ...Object.fromEntries(ITEM_MECHANIC_CROPS.map((crop) => [crop, preset.crops.includes(crop)])),
        replant: preset.replant,
      };
  }
}
function effectEdges(preset: PlainPreset): ReturnType<typeof graphEdge>[] {
  switch (preset.type) {
    case "cone":
      return [graphEdge("observed", "actionTarget", "effect", "excludedTarget")];
    case "lightning":
      return [];
    case "hit-effect":
    case "hit-knockback":
    case "bleeding":
      return [graphEdge("observed", "actionTarget", "effect", "victim")];
    case "combo":
      return [
        graphEdge("observed", "actionTarget", "effect", "victim"),
        graphEdge("observed", "damage", "effect", "damage"),
      ];
    default: {
      const port = preset.type === "lifeleech" ? "damage" : "details";
      return [graphEdge("observed", port, "effect", port)];
    }
  }
}
function materializePlainProjectile(
  id: string,
  preset: Extract<ItemMechanicPreset, { type: "explosive-projectile" }>,
  item: PresetItemRef,
  observed: PresetNode,
  admission: PresetNode,
): ItemInteractionBinding {
  return {
    id,
    presetType: preset.type,
    presetVersion: 1,
    consumeOne: false,
    cooldownTicks: itemMechanicCooldownTicks(preset.cooldownSeconds),
    program: {
      protocol: 1 as const,
      scope: "player" as const,
      nodes: [
        observed,
        admission,
        {
          id: "speed",
          entryId: "theatron:logic.binary64",
          revision: 1,
          configuration: { value: String(preset.speed) },
        },
        {
          id: "effect",
          entryId: "theatron:item.launch-projectile",
          revision: 1,
          configuration: { item, projectile: `minecraft:${preset.kind.replaceAll("-", "_")}` },
        },
      ],
      edges: [
        graphEdge("observed", "out", "admission", "in"),
        graphEdge("observed", "details", "admission", "details"),
        graphEdge("admission", "out", "effect", "in"),
        graphEdge("speed", "result", "effect", "velocity"),
      ],
    },
  };
}
function materializePreset(itemKey: string, preset: ItemMechanicPreset): ItemInteractionBinding[] {
  if (preset.type === "charged-thrust") return materializeThrust(itemKey, preset);
  const id = `preset:${preset.type}`;
  const item = { kind: "theatron:item", key: itemKey };
  const observed = {
    id: "observed",
    entryId: templates[preset.type][0],
    revision: 1,
    configuration: { item, ...observedConfiguration(preset.type) },
  };
  const admission = {
    id: "admission",
    entryId: "theatron:item.use",
    revision: 1,
    configuration: { item, bindingId: id },
  };
  if (preset.type === "explosive-projectile" && !preset.explosive)
    return [materializePlainProjectile(id, preset, item, observed, admission)];
  return [
    {
      id,
      presetType: preset.type,
      presetVersion: preset.type === "cone" ? 2 : 1,
      consumeOne: false,
      cooldownTicks: itemMechanicCooldownTicks(preset.cooldownSeconds),
      program: {
        protocol: 1,
        scope: "player",
        nodes: [
          observed,
          admission,
          {
            id: "effect",
            entryId: templates[preset.type][1],
            revision: 1,
            configuration: effectConfiguration(preset, item),
          },
        ],
        edges: [
          graphEdge("observed", "out", "admission", "in"),
          graphEdge("observed", "details", "admission", "details"),
          graphEdge("admission", "out", "effect", "in"),
          ...effectEdges(preset),
        ],
      },
    },
  ];
}
export function materializeItemMechanicPresets(
  itemKey: string,
  presets: readonly ItemMechanicPreset[],
): ItemInteractionBinding[] {
  const issues = validateItemMechanicPresets(presets);
  if (issues.length) throw new Error(issues.map((issue) => `${issue.path}: ${issue.message}`).join("; "));
  return presets.flatMap((preset) => materializePreset(itemKey, preset));
}
function nodeConfiguration(nodes: unknown[], id: string): Record<string, unknown> {
  const node = nodes.find((candidate: unknown) => record(candidate) && candidate.id === id);
  return record(node) && record(node.configuration) ? node.configuration : {};
}
function projectileCandidate(
  base: Record<string, unknown>,
  effect: Record<string, unknown>,
  config: Record<string, unknown>,
  nodes: unknown[],
): Record<string, unknown> {
  if (effect.entryId === "theatron:item.launch-projectile")
    return {
      ...base,
      explosive: false,
      kind:
        typeof config.projectile === "string"
          ? config.projectile.replace(/^minecraft:/, "").replaceAll("_", "-")
          : config.projectile,
      speed: decimal(nodeConfiguration(nodes, "speed").value),
      power: 1,
      terrain: "none",
    };
  return {
    ...base,
    explosive: true,
    kind: config.kind,
    speed: decimal(config.speed),
    power: decimal(config.power),
    terrain: config.terrain,
  };
}
function presetCandidate(
  type: ItemMechanicPresetType,
  base: Record<string, unknown>,
  effect: Record<string, unknown>,
  config: Record<string, unknown>,
  nodes: unknown[],
): Record<string, unknown> {
  switch (type) {
    case "cone":
      return {
        ...base,
        range: decimal(config.range),
        angle: decimal(config.angle),
        maxTargets: config.maxTargets,
        damageHearts: decimal(config.damage) / 2,
      };
    case "hit-effect":
      return {
        ...base,
        effect: typeof config.effect === "string" ? config.effect.replace(/^minecraft:/, "") : config.effect,
        durationSeconds: typeof config.durationTicks === "number" ? config.durationTicks / 20 : NaN,
        amplifier: config.amplifier,
      };
    case "hit-knockback":
      return { ...base, strength: decimal(config.strength) };
    case "lightning":
      return {
        ...base,
        range: config.range,
        strikes: config.strikes,
        spread: decimal(config.spread),
        mode: config.mode,
      };
    case "explosive-projectile":
      return projectileCandidate(base, effect, config, nodes);
    case "bleeding":
      return {
        ...base,
        chancePercent: typeof config.chance === "string" ? Math.round(Number(config.chance) * 100) : NaN,
        damageHearts: typeof config.damage === "string" ? Number(config.damage) / 2 : NaN,
        intervalSeconds: typeof config.interval === "number" ? config.interval / 20 : NaN,
        durationSeconds: typeof config.duration === "number" ? config.duration / 20 : NaN,
      };
    case "combo":
      return {
        ...base,
        hits: config.hits,
        windowSeconds: typeof config.window === "number" ? config.window / 20 : NaN,
        horizontal: typeof config.horizontal === "string" ? Number(config.horizontal) : NaN,
        vertical: typeof config.vertical === "string" ? Number(config.vertical) : NaN,
      };
    case "lifeleech":
      return { ...base, hearts: typeof config.amount === "string" ? Number(config.amount) / 2 : NaN };
    case "area-mining":
      return { ...base, radius: config.radius, depth: config.depth, family: config.mineable };
    default:
      return {
        ...base,
        radius: config.radius,
        height: config.height,
        crops: ITEM_MECHANIC_CROPS.filter((crop) => config[crop] === true),
        replant: config.replant,
      };
  }
}
/** Metadata is only an editor hint. Exact canonical shape is required before treating any binding as owned. */
export function decodeItemMechanicPreset(binding: unknown, itemKey: string): ItemMechanicPreset | undefined {
  if (!record(binding) || !record(binding.program) || !Array.isArray(binding.program.nodes)) return;
  const type = binding.presetType;
  if (type === "charged-thrust") return;
  if (!ITEM_MECHANIC_PRESET_TYPES.includes(type as ItemMechanicPresetType)) return;
  if (binding.presetVersion !== (type === "cone" ? 2 : 1)) return;
  const effect = binding.program.nodes.find((node) => record(node) && node.id === "effect");
  if (!record(effect) || !record(effect.configuration) || typeof binding.cooldownTicks !== "number") return;
  const base = { type, version: 1, cooldownSeconds: binding.cooldownTicks / 20 };
  const candidate = presetCandidate(
    type as ItemMechanicPresetType,
    base,
    effect,
    effect.configuration,
    binding.program.nodes,
  );
  if (validateItemMechanicPresets([candidate]).length) return;
  const preset = candidate as ItemMechanicPreset;
  if (canonical(binding) !== canonical(materializeItemMechanicPresets(itemKey, [preset])[0])) return;
  return preset;
}
export function replaceItemMechanicPresets(
  itemKey: string,
  existing: readonly ItemInteractionBinding[],
  presets: readonly ItemMechanicPreset[],
): ItemInteractionBinding[] {
  const owned = new Set(recognizeItemMechanicPresets(existing, itemKey).flatMap((group) => group.bindingIds));
  for (const binding of existing) if (isLegacyConePreset(binding, itemKey)) owned.add(binding.id);
  const preserved = existing.filter((binding) => !owned.has(binding.id));
  const generated = materializeItemMechanicPresets(itemKey, presets);
  if (generated.some((binding) => preserved.some((other) => other.id === binding.id)))
    throw new Error("A hidden mechanic already uses this identity.");
  return [...preserved, ...generated];
}
function isLegacyConePreset(binding: ItemInteractionBinding, itemKey: string): boolean {
  if (binding.id !== "preset:cone" || binding.presetType !== "cone" || binding.presetVersion !== 1) return false;
  const upgraded = structuredClone(binding);
  upgraded.presetVersion = 2;
  const observed = upgraded.program.nodes.find((node) => node.id === "observed");
  if (!observed || !record(observed.configuration)) return false;
  if (observed.configuration.button !== "right") return false;
  observed.configuration.button = "left";
  const effect = upgraded.program.nodes.find((node) => node.id === "effect");
  if (!effect || effect.entryId !== "theatron:combat.cone") return false;
  effect.entryId = "theatron:combat.filtered-cone";
  upgraded.program.edges.push({
    from: { node: "observed", port: "actionTarget" },
    to: { node: "effect", port: "excludedTarget" },
  });
  return decodeItemMechanicPreset(upgraded, itemKey)?.type === "cone";
}
function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (record(value))
    return `{${Object.keys(value)
      .sort(compareCodeUnits)
      .map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`)
      .join(",")}}`;
  return JSON.stringify(value) ?? "undefined";
}

function decimal(value: unknown): number {
  return typeof value === "string" ? Number(value) : NaN;
}
const THRUST_CHARGE_ID = "preset:charged-thrust:charge";
const THRUST_RELEASE_ID = "preset:charged-thrust:release";
const THRUST_COOLDOWN = "theatron:guided-thrust";
type ThrustPreset = Extract<ItemMechanicPreset, { type: "charged-thrust" }>;
function materializeThrust(itemKey: string, preset: ThrustPreset): ItemInteractionBinding[] {
  const item = { kind: "theatron:item", key: itemKey };
  const edge = (from: string, port: string, to: string, input = "in") => ({
    from: { node: from, port },
    to: { node: to, port: input },
  });
  const node = (id: string, entryId: string, configuration: Record<string, unknown>) => ({
    id,
    entryId,
    revision: 1,
    configuration,
  });
  const admission = (id: string) => node("admission", "theatron:item.use", { item, bindingId: id });
  const observed = (button: string) =>
    node("observed", "theatron:item.interact", { item, hand: "main", button, target: "any" });
  const base = { presetType: "charged-thrust", presetVersion: 1, consumeOne: false, cooldownTicks: 0 };
  const gated = preset.cooldownSeconds > 0;
  return [
    {
      ...base,
      id: THRUST_CHARGE_ID,
      program: {
        protocol: 1,
        scope: "player",
        nodes: [
          observed("right"),
          admission(THRUST_CHARGE_ID),
          node("charge", "theatron:combat.thrust-charge", {
            item,
            chargeTicks: itemMechanicCooldownTicks(preset.chargeSeconds),
            minimumCharge: String(preset.minimumChargePercent / 100),
            maximumHold: itemMechanicCooldownTicks(preset.maxHoldSeconds),
          }),
        ],
        edges: [
          edge("observed", "out", "admission"),
          edge("observed", "details", "admission", "details"),
          edge("admission", "out", "charge"),
          edge("observed", "details", "charge", "details"),
        ],
      },
    },
    {
      ...base,
      id: THRUST_RELEASE_ID,
      program: {
        protocol: 1,
        scope: "player",
        nodes: [
          observed("left"),
          admission(THRUST_RELEASE_ID),
          ...(gated
            ? [
                node("ready", "theatron:item.cooldown-ready", { item, name: THRUST_COOLDOWN }),
                node("gate", "theatron:logic.branch", {}),
              ]
            : []),
          node("release", "theatron:combat.thrust-release", { item }),
          ...(gated
            ? [
                node("cooldown", "theatron:item.set-cooldown", {
                  item,
                  name: THRUST_COOLDOWN,
                  ticks: itemMechanicCooldownTicks(preset.cooldownSeconds),
                }),
              ]
            : []),
          node("effect", "theatron:combat.thrust", {
            range: String(preset.range),
            radius: String(preset.radius),
            maxTargets: preset.maxTargets,
            ...(preset.dashSpeed === undefined ? {} : { dashSpeed: String(preset.dashSpeed) }),
            minimumDamage: String(preset.minimumDamageHearts * 2),
            damage: String(preset.damageHearts * 2),
            minimumKnockback: String(preset.minimumKnockback),
            knockback: String(preset.knockback),
          }),
        ],
        edges: [
          edge("observed", "out", "admission"),
          edge("observed", "details", "admission", "details"),
          ...(gated
            ? [
                edge("admission", "out", "gate"),
                edge("ready", "result", "gate", "value"),
                edge("gate", "yes", "release"),
              ]
            : [edge("admission", "out", "release")]),
          edge("observed", "details", "release", "details"),
          ...(gated
            ? [edge("release", "out", "cooldown"), edge("cooldown", "out", "effect")]
            : [edge("release", "out", "effect")]),
          edge("release", "charge", "effect", "charge"),
        ],
      },
    },
  ];
}

/** Collection ownership is atomic: both charged-thrust bindings must match before either can be edited. */
export function recognizeItemMechanicPresets(
  bindings: readonly unknown[],
  itemKey: string,
): Array<{ preset: ItemMechanicPreset; bindingIds: string[] }> {
  const groups: Array<{ preset: ItemMechanicPreset; bindingIds: string[] }> = [];
  for (const binding of bindings) {
    const preset = decodeItemMechanicPreset(binding, itemKey);
    if (
      preset &&
      record(binding) &&
      typeof binding.id === "string" &&
      bindings.filter((other) => record(other) && other.id === binding.id).length === 1
    )
      groups.push({ preset, bindingIds: [binding.id] });
  }
  const charge = bindings.filter((binding) => record(binding) && binding.id === THRUST_CHARGE_ID);
  const release = bindings.filter((binding) => record(binding) && binding.id === THRUST_RELEASE_ID);
  if (charge.length !== 1 || release.length !== 1) return groups;
  const configuration = (binding: unknown, id: string): Record<string, unknown> => {
    if (!record(binding) || !record(binding.program) || !Array.isArray(binding.program.nodes)) return {};
    const node = binding.program.nodes.find((node) => record(node) && node.id === id);
    return record(node) && record(node.configuration) ? node.configuration : {};
  };
  const charging = configuration(charge[0], "charge"),
    effect = configuration(release[0], "effect"),
    cooldown = configuration(release[0], "cooldown");
  const preset: ThrustPreset = {
    type: "charged-thrust",
    version: 1,
    ...(effect.dashSpeed === undefined ? {} : { dashSpeed: decimal(effect.dashSpeed) }),
    cooldownSeconds: typeof cooldown.ticks === "number" ? cooldown.ticks / 20 : 0,
    chargeSeconds: typeof charging.chargeTicks === "number" ? charging.chargeTicks / 20 : NaN,
    minimumChargePercent: Math.round(decimal(charging.minimumCharge) * 100),
    maxHoldSeconds: typeof charging.maximumHold === "number" ? charging.maximumHold / 20 : NaN,
    range: decimal(effect.range),
    radius: decimal(effect.radius),
    maxTargets: typeof effect.maxTargets === "number" ? effect.maxTargets : NaN,
    minimumDamageHearts: decimal(effect.minimumDamage) / 2,
    damageHearts: decimal(effect.damage) / 2,
    minimumKnockback: decimal(effect.minimumKnockback),
    knockback: decimal(effect.knockback),
  };
  if (
    !validateItemMechanicPresets([preset]).length &&
    canonical([charge[0], release[0]]) === canonical(materializeThrust(itemKey, preset))
  )
    groups.push({ preset, bindingIds: [THRUST_CHARGE_ID, THRUST_RELEASE_ID] });
  return groups;
}

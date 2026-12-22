import type { ItemInteractionBinding } from "./item-interactions";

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
export function validateItemMechanicPresets(value: unknown): ItemMechanicPresetIssue[] {
  const issues: ItemMechanicPresetIssue[] = [];
  const fail = (path: string, code: string, message: string) =>
    issues.push({ path, code: `item.preset.${code}`, message });
  if (!Array.isArray(value) || value.length > ITEM_MECHANIC_PRESET_TYPES.length) {
    fail("presets", "list", `Add at most ${ITEM_MECHANIC_PRESET_TYPES.length} mechanics.`);
    return issues;
  }
  const seen = new Set<string>();
  value.forEach((preset: unknown, index) => {
    const path = `presets.${index}`;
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
    const fieldsByType = {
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
    const fields = ["type", "version", "cooldownSeconds", ...fieldsByType[type as ItemMechanicPresetType]];
    for (const key of Object.keys(preset))
      if (!fields.includes(key)) fail(`${path}.${key}`, "field", "Field not supported.");
    if (preset.version !== 1) fail(`${path}.version`, "version", "Mechanic version not supported.");
    const bounded = (field: string, min: number, max: number, step = 1) => {
      const number = preset[field];
      if (
        typeof number !== "number" ||
        !Number.isFinite(number) ||
        number < min ||
        number > max ||
        number !== Math.round(number / step) / (1 / step)
      )
        fail(`${path}.${field}`, "range", `Enter a value from ${min} to ${max}, in steps of ${step}.`);
    };
    bounded("cooldownSeconds", 0, 3600, 0.05);
    const atMost = (lower: string, upper: string, message: string) => {
      if (typeof preset[lower] === "number" && typeof preset[upper] === "number" && preset[lower] > preset[upper])
        fail(`${path}.${lower}`, "order", message);
    };
    if (type === "cone" || type === "charged-thrust") {
      bounded("range", 1, 16, 0.5);
      bounded("maxTargets", 1, 8);
      bounded("damageHearts", 0.5, 20, 0.5);
    }
    if (type === "cone") bounded("angle", 1, 180);
    if (type === "hit-effect") {
      bounded("durationSeconds", 0.05, 60, 0.05);
      bounded("amplifier", 0, 4);
      if (!ITEM_MECHANIC_HIT_EFFECTS.includes(preset.effect as (typeof ITEM_MECHANIC_HIT_EFFECTS)[number]))
        fail(`${path}.effect`, "effect", "Choose a supported effect.");
    }
    if (type === "hit-knockback") bounded("strength", 0.1, 4, 0.1);
    if (type === "lightning") {
      bounded("range", 1, 32);
      bounded("strikes", 1, 8);
      bounded("spread", 0, 4, 0.1);
      if (preset.mode !== "damaging" && preset.mode !== "visual")
        fail(`${path}.mode`, "mode", "Choose visual or damaging lightning.");
    }
    if (type === "explosive-projectile") {
      bounded("speed", 0.05, 4, 0.05);
      bounded("power", 0, 4, 0.1);
      if (typeof preset.explosive !== "boolean")
        fail(`${path}.explosive`, "explosive", "Choose a plain or explosive projectile.");
      const supported = preset.explosive ? ITEM_MECHANIC_EXPLOSIVE_PROJECTILES : ITEM_MECHANIC_PROJECTILES;
      if (!(supported as readonly string[]).includes(String(preset.kind)))
        fail(`${path}.kind`, "kind", "Choose a projectile supported in this mode.");
      if (preset.terrain !== "none" && preset.terrain !== "protected")
        fail(`${path}.terrain`, "terrain", "Choose a supported terrain mode.");
    }
    if (type === "charged-thrust") {
      if (preset.dashSpeed !== undefined) bounded("dashSpeed", 0, 2, 0.1);
      bounded("chargeSeconds", 0.05, 10, 0.05);
      bounded("minimumChargePercent", 0, 100);
      bounded("maxHoldSeconds", 0.05, 60, 0.05);
      bounded("radius", 0.1, 4, 0.1);
      bounded("minimumDamageHearts", 0.5, 20, 0.5);
      bounded("minimumKnockback", 0, 4, 0.1);
      bounded("knockback", 0, 4, 0.1);
      atMost("chargeSeconds", "maxHoldSeconds", "The charge must complete within the maximum hold time.");
      atMost("minimumDamageHearts", "damageHearts", "The minimum damage cannot exceed the full-charge damage.");
      atMost("minimumKnockback", "knockback", "The minimum knockback cannot exceed the full-charge knockback.");
    }
    if (type === "bleeding") {
      bounded("chancePercent", 1, 100);
      bounded("damageHearts", 0.5, 20, 0.5);
      bounded("intervalSeconds", 1, 60, 0.05);
      bounded("durationSeconds", 1, 60, 0.05);
      if (
        typeof preset.intervalSeconds === "number" &&
        typeof preset.durationSeconds === "number" &&
        preset.intervalSeconds > preset.durationSeconds
      )
        fail(`${path}.intervalSeconds`, "interval", "The interval cannot exceed the duration.");
    }
    if (type === "combo") {
      bounded("hits", 2, 16);
      bounded("windowSeconds", 0.05, 60, 0.05);
      bounded("horizontal", 0, 4, 0.1);
      bounded("vertical", 0, 2, 0.1);
      if (
        typeof preset.cooldownSeconds === "number" &&
        typeof preset.windowSeconds === "number" &&
        preset.cooldownSeconds > preset.windowSeconds
      )
        fail(`${path}.cooldownSeconds`, "combo-cooldown", "The cooldown between hits cannot exceed the combo window.");
    }
    if (type === "lifeleech") bounded("hearts", 0.5, 20, 0.5);
    if (type === "area-mining") {
      bounded("radius", 1, 4);
      bounded("depth", 1, 3);
      if (!ITEM_MECHANIC_FAMILIES.includes(preset.family as (typeof ITEM_MECHANIC_FAMILIES)[number]))
        fail(`${path}.family`, "family", "Choose a supported block family.");
    }
    if (type === "harvest-replant") {
      bounded("radius", 0, 4);
      bounded("height", 0, 4);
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
  });
  return issues;
}
export function materializeItemMechanicPresets(
  itemKey: string,
  presets: readonly ItemMechanicPreset[],
): ItemInteractionBinding[] {
  const issues = validateItemMechanicPresets(presets);
  if (issues.length) throw new Error(issues.map((issue) => `${issue.path}: ${issue.message}`).join("; "));
  return presets.flatMap((preset) => {
    if (preset.type === "charged-thrust") return materializeThrust(itemKey, preset);
    const id = `preset:${preset.type}`;
    const item = { kind: "theatron:item", key: itemKey };
    const edge = (from: string, port: string, to: string, input: string) => ({
      from: { node: from, port },
      to: { node: to, port: input },
    });
    const observed = {
      id: "observed",
      entryId: templates[preset.type][0],
      revision: 1,
      configuration: {
        item,
        ...(preset.type === "harvest-replant"
          ? { hand: "main", button: "right", target: "block" }
          : preset.type === "cone"
            ? { hand: "main", button: "left", target: "any" }
            : ["lightning", "explosive-projectile"].includes(preset.type)
              ? { hand: "main", button: "right", target: "any" }
              : {}),
      },
    };
    const admission = {
      id: "admission",
      entryId: "theatron:item.use",
      revision: 1,
      configuration: { item, bindingId: id },
    };
    if (preset.type === "explosive-projectile" && !preset.explosive)
      return [
        {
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
              edge("observed", "out", "admission", "in"),
              edge("observed", "details", "admission", "details"),
              edge("admission", "out", "effect", "in"),
              edge("speed", "result", "effect", "velocity"),
            ],
          },
        },
      ];
    const configuration =
      preset.type === "cone"
        ? {
            range: String(preset.range),
            angle: String(preset.angle),
            maxTargets: preset.maxTargets,
            damage: String(preset.damageHearts * 2),
          }
        : preset.type === "hit-effect"
          ? {
              effect: `minecraft:${preset.effect}`,
              durationTicks: itemMechanicCooldownTicks(preset.durationSeconds),
              amplifier: preset.amplifier,
            }
          : preset.type === "hit-knockback"
            ? { strength: String(preset.strength) }
            : preset.type === "lightning"
              ? { range: preset.range, strikes: preset.strikes, spread: String(preset.spread), mode: preset.mode }
              : preset.type === "explosive-projectile"
                ? {
                    item,
                    kind: preset.kind,
                    speed: String(preset.speed),
                    power: String(preset.power),
                    terrain: preset.terrain,
                    charges: 0,
                  }
                : preset.type === "bleeding"
                  ? {
                      item,
                      chance: String(preset.chancePercent / 100),
                      damage: String(preset.damageHearts * 2),
                      interval: itemMechanicCooldownTicks(preset.intervalSeconds),
                      duration: itemMechanicCooldownTicks(preset.durationSeconds),
                    }
                  : preset.type === "combo"
                    ? {
                        item,
                        hits: preset.hits,
                        window: itemMechanicCooldownTicks(preset.windowSeconds),
                        horizontal: String(preset.horizontal),
                        vertical: String(preset.vertical),
                      }
                    : preset.type === "lifeleech"
                      ? { amount: String(preset.hearts * 2) }
                      : preset.type === "area-mining"
                        ? { radius: preset.radius, depth: preset.depth, mineable: preset.family }
                        : {
                            radius: preset.radius,
                            height: preset.height,
                            ...Object.fromEntries(
                              ITEM_MECHANIC_CROPS.map((crop) => [crop, preset.crops.includes(crop)]),
                            ),
                            replant: preset.replant,
                          };
    return {
      id,
      presetType: preset.type,
      presetVersion: preset.type === "cone" ? 2 : 1,
      consumeOne: false,
      cooldownTicks: itemMechanicCooldownTicks(preset.cooldownSeconds),
      program: {
        protocol: 1,
        scope: "player",
        nodes: [observed, admission, { id: "effect", entryId: templates[preset.type][1], revision: 1, configuration }],
        edges: [
          edge("observed", "out", "admission", "in"),
          edge("observed", "details", "admission", "details"),
          edge("admission", "out", "effect", "in"),
          ...(preset.type === "cone"
            ? [edge("observed", "actionTarget", "effect", "excludedTarget")]
            : preset.type === "lightning"
              ? []
              : preset.type === "hit-effect" || preset.type === "hit-knockback"
                ? [edge("observed", "actionTarget", "effect", "victim")]
                : preset.type === "bleeding"
                  ? [edge("observed", "actionTarget", "effect", "victim")]
                  : preset.type === "combo"
                    ? [
                        edge("observed", "actionTarget", "effect", "victim"),
                        edge("observed", "damage", "effect", "damage"),
                      ]
                    : [
                        edge(
                          "observed",
                          preset.type === "lifeleech" ? "damage" : "details",
                          "effect",
                          preset.type === "lifeleech" ? "damage" : "details",
                        ),
                      ]),
        ],
      },
    };
  });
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
  const config = effect.configuration;
  const nodes = binding.program.nodes;
  const nodeConfiguration = (id: string) => {
    const node = nodes.find((node: unknown) => record(node) && node.id === id);
    return record(node) && record(node.configuration) ? node.configuration : {};
  };
  const base = { type, version: 1, cooldownSeconds: binding.cooldownTicks / 20 };
  const candidate =
    type === "cone"
      ? {
          ...base,
          range: decimal(config.range),
          angle: decimal(config.angle),
          maxTargets: config.maxTargets,
          damageHearts: decimal(config.damage) / 2,
        }
      : type === "hit-effect"
        ? {
            ...base,
            effect: typeof config.effect === "string" ? config.effect.replace(/^minecraft:/, "") : config.effect,
            durationSeconds: typeof config.durationTicks === "number" ? config.durationTicks / 20 : NaN,
            amplifier: config.amplifier,
          }
        : type === "hit-knockback"
          ? { ...base, strength: decimal(config.strength) }
          : type === "lightning"
            ? {
                ...base,
                range: config.range,
                strikes: config.strikes,
                spread: decimal(config.spread),
                mode: config.mode,
              }
            : type === "explosive-projectile"
              ? effect.entryId === "theatron:item.launch-projectile"
                ? {
                    ...base,
                    explosive: false,
                    kind:
                      typeof config.projectile === "string"
                        ? config.projectile.replace(/^minecraft:/, "").replaceAll("_", "-")
                        : config.projectile,
                    speed: decimal(nodeConfiguration("speed").value),
                    power: 1,
                    terrain: "none",
                  }
                : {
                    ...base,
                    explosive: true,
                    kind: config.kind,
                    speed: decimal(config.speed),
                    power: decimal(config.power),
                    terrain: config.terrain,
                  }
              : type === "bleeding"
                ? {
                    ...base,
                    chancePercent: typeof config.chance === "string" ? Math.round(Number(config.chance) * 100) : NaN,
                    damageHearts: typeof config.damage === "string" ? Number(config.damage) / 2 : NaN,
                    intervalSeconds: typeof config.interval === "number" ? config.interval / 20 : NaN,
                    durationSeconds: typeof config.duration === "number" ? config.duration / 20 : NaN,
                  }
                : type === "combo"
                  ? {
                      ...base,
                      hits: config.hits,
                      windowSeconds: typeof config.window === "number" ? config.window / 20 : NaN,
                      horizontal: typeof config.horizontal === "string" ? Number(config.horizontal) : NaN,
                      vertical: typeof config.vertical === "string" ? Number(config.vertical) : NaN,
                    }
                  : type === "lifeleech"
                    ? { ...base, hearts: typeof config.amount === "string" ? Number(config.amount) / 2 : NaN }
                    : type === "area-mining"
                      ? { ...base, radius: config.radius, depth: config.depth, family: config.mineable }
                      : {
                          ...base,
                          radius: config.radius,
                          height: config.height,
                          crops: ITEM_MECHANIC_CROPS.filter((crop) => config[crop] === true),
                          replant: config.replant,
                        };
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
      .sort()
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

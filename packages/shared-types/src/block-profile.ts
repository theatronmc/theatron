import {
  blockShapeFootprint,
  DOOR_FACES,
  isDoorSlabShape,
  normalizeBlockShapeOptions,
  validateBlockShapeOptions,
  validateDoorSlabShapeConfig,
  validateDoorSlabState,
} from "./block-door-slab-shapes";
import { normalizeBlockPhysics, validateBlockPhysics } from "./block-physics";
import { normalizeBindingTransition, normalizeBlockStates, validateBlockStatesConfig } from "./block-states";
import {
  isSupportBlockShape,
  SUPPORT_SHAPE_FACES,
  validateSupportShapeConfig,
  validateSupportShapeState,
} from "./block-support-shapes";
import { TOOL_CLASS_KEY } from "./tool-class";
import { compareCodeUnits } from "./code-unit-order";

export const BLOCK_PROFILE_CAPABILITY = "theatron:block";

export const BLOCK_SHAPES = ["full", "string", "chorus", "stair", "slab", "door", "trapdoor", "grate", "bulb"] as const;

export const BLOCK_ORIENTATIONS = ["fixed", "axis", "horizontal", "facing"] as const;

export interface BlockShapeRule {
  /** The orientations the shape is placed with; the first is the default when a Creator names none. */
  orientations: readonly string[];
  state: readonly string[];
  suffix?: string;
  /** The backing has a hand use a profile may allow (trapdoor, door); elsewhere `nativeUse: "allow"` is refused. */
  nativeUse?: true;
}

export const BLOCK_SHAPE_RULES: Readonly<Record<string, BlockShapeRule>> = {
  full: { orientations: ["fixed", "axis", "horizontal", "facing"], state: [] },
  string: { orientations: ["fixed"], state: [] },
  chorus: { orientations: ["fixed"], state: [] },
  stair: { orientations: ["horizontal"], state: ["waterlogged"], suffix: "_stairs" },
  slab: { orientations: ["fixed"], state: [], suffix: "_slab" },
  door: { orientations: ["horizontal"], state: [], suffix: "_door", nativeUse: true },
  trapdoor: {
    orientations: ["horizontal"],
    state: ["open", "powered", "waterlogged"],
    suffix: "_trapdoor",
    nativeUse: true,
  },
  grate: { orientations: ["fixed"], state: ["waterlogged"], suffix: "_grate" },
  bulb: { orientations: ["fixed"], state: ["lit", "powered"], suffix: "_bulb" },
};
export const AVAILABLE_BLOCK_SHAPES: ReadonlySet<string> = new Set(Object.keys(BLOCK_SHAPE_RULES));

/** The values a declared property may take. `waterlogged` and `powered` are only false (a placement in air is never
 * waterlogged); what water and redstone change later is the profile's `physics`. */
export const DECLARED_STATE_VALUES: Readonly<Record<string, readonly string[]>> = {
  waterlogged: ["false"],
  powered: ["false"],
  open: ["false", "true"],
  lit: ["false", "true"],
};

export const BLOCK_PROFILE_EXCLUSIVE_CAPABILITIES = ["theatron:furniture", "theatron:backpack"] as const;

export const BLOCK_PROFILE_LIMITS = {
  supportFilters: 8,
  stateProperties: 16,
  breakRules: 16,
  dropEntries: 32,
  /** Units one rule may drop before Fortune; the plugin clamps the Fortune-scaled total to the same number. */
  dropUnits: 256,
  dropAmount: 64,
  /** Break hardness in vanilla destroy-time units; 0 breaks at once. Obsidian is 50. */
  hardness: 100,
  toolDamage: 10_000,
  interactions: 32,
  /** Cells one instance owns (a door two); see `BLOCK_SHAPE_FOOTPRINT`. */
  footprint: 8,
} as const;

/** The one policy for the backing's own hand use on an owned cell: `deny` by default, `allow` only where the shape has one. */
export const BLOCK_NATIVE_USES = ["allow", "deny"] as const;
export const DEFAULT_BLOCK_NATIVE_USE = "deny";

export const BLOCK_INTERACTION_CLICKS = ["left", "right", "any"] as const;
export const BLOCK_INTERACTION_SNEAKING = ["any", "sneaking", "standing"] as const;
export const DEFAULT_BLOCK_INTERACTION_SNEAKING = "any";

export const BLOCK_INTERACTION_ID = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,63}$/;

/** How a break rule names a tool, most specific first: selection tries every class rule, then materials, then tags. */
export const BLOCK_TOOL_MATCHERS = ["class", "material", "tag"] as const;

/** A tool loses this much per break unless the rule says otherwise: vanilla's wear per block. */
export const DEFAULT_BREAK_TOOL_DAMAGE = 1;

/** A drop entry's own Silk Touch requirement; a rule's `silkTouch` instead replaces every entry with the block's own Item. */
export const BLOCK_DROP_SILK_TOUCH = ["required", "forbidden", "either"] as const;
export const DEFAULT_DROP_SILK_TOUCH = "either";
export const DEFAULT_DROP_CHANCE = 1;
export const DEFAULT_DROP_FORTUNE = false;
export const DEFAULT_OUTCOME_SILK_TOUCH = false;

export const BLOCK_FACES = ["floor", "wall", "ceiling"] as const;

/** Backings a hoe tills: Paper raises no event for tilling, so an owned one would change unguarded. Refused for every shape,
 * as the reference's backings cannot be tilled either. */
export const TILLABLE_BLOCK_BACKINGS: ReadonlySet<string> = new Set([
  "minecraft:dirt",
  "minecraft:coarse_dirt",
  "minecraft:rooted_dirt",
  "minecraft:grass_block",
  "minecraft:dirt_path",
]);

/** Golem heads: completing a golem removes one with no event naming the cell, leaving an ownerless record. Refused. */
export const GOLEM_HEAD_BLOCK_BACKINGS: ReadonlySet<string> = new Set([
  "minecraft:carved_pumpkin",
  "minecraft:jack_o_lantern",
]);

const FIELDS: ReadonlySet<string> = new Set([
  "shape",
  "orientation",
  "backing",
  "state",
  "faces",
  "supportFilters",
  "breakRules",
  "breakFallback",
  "interactions",
  "nativeUse",
  "mergeable",
  "physics",
  "light",
  "states",
  "initialState",
]);
const INTERACTION_FIELDS: ReadonlySet<string> = new Set(["id", "click", "sneaking", "set", "toggle"]);
const FILTER_FIELDS: ReadonlySet<string> = new Set(["effect", "block", "tag"]);
const RULE_FIELDS: ReadonlySet<string> = new Set(["tool", "hardness", "toolDamage", "silkTouch", "drops"]);
const OUTCOME_FIELDS: ReadonlySet<string> = new Set(["hardness", "toolDamage", "silkTouch", "drops"]);
const DROP_FIELDS: ReadonlySet<string> = new Set([
  "item",
  "material",
  "amountMin",
  "amountMax",
  "chance",
  "silkTouch",
  "fortune",
]);
const NATIVE_KEY = /^minecraft:[a-z0-9_./-]{1,95}$/;
const PROPERTY = /^[a-z0-9_]{1,32}$/;
const AIR: ReadonlySet<string> = new Set(["minecraft:air", "minecraft:cave_air", "minecraft:void_air"]);

export interface BlockProfileIssue {
  path: string;
  code: string;
  message: string;
}

/**
 * Exact-target registries, when the caller has them. Absent (authoring, the runtime contract), nothing is
 * checked against a registry; present, an unreported registry is refused rather than skipped.
 */
export interface BlockProfileRegistries {
  blocks?: ReadonlySet<string>;
  blockTags?: ReadonlySet<string>;
  items?: ReadonlySet<string>;
  itemTags?: ReadonlySet<string>;
}

function validateShapeField(shape: unknown, path: string, add: Add): void {
  if (typeof shape !== "string" || !(BLOCK_SHAPES as readonly string[]).includes(shape)) {
    add(`${path}.shape`, "enum", `Unsupported block shape "${String(shape)}".`);
  } else if (!AVAILABLE_BLOCK_SHAPES.has(shape)) {
    add(`${path}.shape`, "shape-unavailable", `Block shape "${shape}" is not available yet.`);
  } else if (blockShapeFootprint(shape) > BLOCK_PROFILE_LIMITS.footprint) {
    add(`${path}.shape`, "limit", `A block instance owns at most ${BLOCK_PROFILE_LIMITS.footprint} cells.`);
  }
}

function validateOrientationField(
  orientation: unknown,
  shape: unknown,
  rule: BlockShapeRule | undefined,
  form: "authored" | "published",
  path: string,
  add: Add,
): void {
  if (orientation === undefined) {
    if (form === "published") add(`${path}.orientation`, "type", "The orientation must be stated.");
  } else if (typeof orientation !== "string" || !(BLOCK_ORIENTATIONS as readonly string[]).includes(orientation)) {
    add(`${path}.orientation`, "enum", `Unsupported orientation "${String(orientation)}".`);
  } else if (rule && !rule.orientations.includes(orientation)) {
    add(
      `${path}.orientation`,
      "shape-orientation",
      `A ${String(shape)} block is placed ${rule.orientations.join(" or ")}, not ${orientation}.`,
    );
  }
}

function validateShapedBacking(backing: string, shape: unknown, rule: BlockShapeRule, path: string, add: Add): void {
  const owner = Object.entries(BLOCK_SHAPE_RULES).find(
    ([, other]) => other.suffix !== undefined && backing.endsWith(other.suffix),
  )?.[0];
  if ((rule.suffix !== undefined && !backing.endsWith(rule.suffix)) || (owner !== undefined && owner !== shape)) {
    add(
      `${path}.backing`,
      "shape-backing",
      rule.suffix !== undefined
        ? `A ${String(shape)} block's backing is a *${rule.suffix} block.`
        : `"${backing}" is a ${String(owner)} block, not a ${String(shape)} block.`,
    );
  }
}

function validateBackingField(
  backing: unknown,
  shape: unknown,
  rule: BlockShapeRule | undefined,
  registries: BlockProfileRegistries | undefined,
  path: string,
  add: Add,
): void {
  if (typeof backing !== "string" || !NATIVE_KEY.test(backing) || AIR.has(backing)) {
    add(`${path}.backing`, "type", "The backing must be a native minecraft: block other than air.");
    return;
  }
  if (TILLABLE_BLOCK_BACKINGS.has(backing)) {
    add(
      `${path}.backing`,
      "backing-tillable",
      `A hoe tills "${backing}" without any event the plugin could guard; choose another backing.`,
    );
  }
  if (GOLEM_HEAD_BLOCK_BACKINGS.has(backing)) {
    add(
      `${path}.backing`,
      "backing-golem-head",
      `A golem pattern takes "${backing}" out of the world without any event the plugin could guard.`,
    );
  }
  if (rule) validateShapedBacking(backing, shape, rule, path, add);
  if (registries) {
    if (!registries.blocks)
      add(
        `${path}.backing`,
        "target-registry-unavailable",
        "Selected target did not report minecraft:block registry values.",
      );
    else if (!registries.blocks.has(backing))
      add(
        `${path}.backing`,
        "target-registry-reference",
        `Block "${backing}" is absent from the selected target registry.`,
      );
  }
}

function optionalFullBlockState(shape: unknown, placedOrientation: unknown): string[] {
  if (shape === "full" && placedOrientation === "facing") return ["powered"];
  if (shape === "full" && placedOrientation === "fixed") return ["lit"];
  return [];
}

function validateDeclaredShapeState(
  shape: unknown,
  state: Record<string, unknown>,
  rule: BlockShapeRule,
  placedOrientation: unknown,
  path: string,
  add: Add,
): void {
  const optional = optionalFullBlockState(shape, placedOrientation);
  for (const [property, value] of Object.entries(state)) {
    if (!rule.state.includes(property) && !optional.includes(property)) {
      add(
        `${path}.state.${property}`,
        "shape-state",
        `A ${String(shape)} block does not declare "${property}": its backing, its orientation or its neighbours set it.`,
      );
    } else if (!(DECLARED_STATE_VALUES[property] ?? []).includes(value as string)) {
      add(
        `${path}.state.${property}`,
        "shape-state",
        `A ${String(shape)} block is not placed with ${property}=${String(value)}.`,
      );
    }
  }
  for (const property of rule.state) {
    if (!(property in state))
      add(`${path}.state`, "shape-state", `A ${String(shape)} block declares its native "${property}".`);
  }
}

function validateStateField(
  state: unknown,
  shape: unknown,
  rule: BlockShapeRule | undefined,
  placedOrientation: unknown,
  path: string,
  sink: { issues: BlockProfileIssue[]; add: Add },
): void {
  const { issues, add } = sink;
  if (!isRecord(state)) {
    add(
      `${path}.state`,
      "type",
      "The native state must be an explicit object of property names to values ({} for none).",
    );
    return;
  }
  const before = issues.length;
  if (Object.keys(state).length > BLOCK_PROFILE_LIMITS.stateProperties) {
    add(
      `${path}.state`,
      "limit",
      `At most ${BLOCK_PROFILE_LIMITS.stateProperties} native state properties are allowed.`,
    );
  }
  for (const [property, value] of Object.entries(state)) {
    if (!PROPERTY.test(property))
      add(`${path}.state.${property}`, "format", `Invalid native state property "${property}".`);
    else if (typeof value !== "string" || !PROPERTY.test(value))
      add(`${path}.state.${property}`, "type", `Native state "${property}" needs a value such as "true" or "north".`);
  }
  if (rule && issues.length === before && isSupportBlockShape(shape)) {
    validateSupportShapeState(shape, state, path, add);
  } else if (rule && issues.length === before && isDoorSlabShape(shape)) {
    validateDoorSlabState(shape, state, path, add);
  } else if (rule && issues.length === before) {
    validateDeclaredShapeState(shape, state, rule, placedOrientation, path, add);
  }
}

export function validateFacesField(faces: unknown, form: "authored" | "published", path: string, add: Add): void {
  if (faces === undefined) {
    if (form === "published") add(`${path}.faces`, "type", "Faces must state floor, wall and ceiling.");
  } else if (!isRecord(faces)) {
    add(`${path}.faces`, "type", "Faces must state floor, wall and ceiling.");
  } else {
    for (const field of Object.keys(faces)) {
      if (!(BLOCK_FACES as readonly string[]).includes(field))
        add(`${path}.faces.${field}`, "unsupported", `There is no "${field}" face.`);
    }
    for (const face of BLOCK_FACES) {
      if (typeof faces[face] !== "boolean")
        add(`${path}.faces.${face}`, "type", `Face "${face}" must be an explicit boolean.`);
    }
    if (BLOCK_FACES.every((face) => faces[face] === false))
      add(`${path}.faces`, "range", "At least one face must allow placement.");
  }
}

export function validateBlockProfileConfig(
  config: Record<string, unknown>,
  path: string,
  form: "authored" | "published",
  registries?: BlockProfileRegistries,
): BlockProfileIssue[] {
  const issues: BlockProfileIssue[] = [];
  const add = (at: string, code: string, message: string) => issues.push({ path: at, code, message });
  for (const field of Object.keys(config)) {
    if (!FIELDS.has(field)) add(`${path}.${field}`, "unsupported", `Block profile has no "${field}" field.`);
  }

  const shape = config.shape;
  validateShapeField(shape, path, add);
  const rule = typeof shape === "string" ? BLOCK_SHAPE_RULES[shape] : undefined;

  const orientation = config.orientation;
  validateOrientationField(orientation, shape, rule, form, path, add);
  const placedOrientation = typeof orientation === "string" ? orientation : rule?.orientations[0];

  validateBackingField(config.backing, shape, rule, registries, path, add);
  validateStateField(config.state, shape, rule, placedOrientation, path, { issues, add });
  validateFacesField(config.faces, form, path, add);

  validateSupportFilters(config.supportFilters, `${path}.supportFilters`, form, registries, add);
  validateBreaking(config, path, form, registries, add);
  if (isSupportBlockShape(shape)) {
    validateSupportShapeConfig(shape, config, path, add, !issues.some((issue) => issue.path === `${path}.backing`));
  }
  if (isDoorSlabShape(shape)) validateDoorSlabShapeConfig(shape, config, path, add);
  validateBlockShapeOptions(shape, config, path, form, add);
  validateInteractions(config, path, form, rule, add);
  validateBlockPhysics(shape, config, path, form, add);
  validateBlockStatesConfig(config, path, add);
  return issues;
}

type Add = (at: string, code: string, message: string) => void;

export function validateSupportFilters(
  filters: unknown,
  path: string,
  form: "authored" | "published",
  registries: BlockProfileRegistries | undefined,
  add: Add,
): void {
  if (filters === undefined) {
    if (form === "published") add(path, "type", "Support filters must be an array.");
    return;
  }
  if (!Array.isArray(filters)) {
    add(path, "type", "Support filters must be an array.");
    return;
  }
  if (filters.length > BLOCK_PROFILE_LIMITS.supportFilters) {
    add(path, "limit", `At most ${BLOCK_PROFILE_LIMITS.supportFilters} support filters are allowed.`);
  }
  const seen = new Set<string>();
  filters.forEach((raw, index) => {
    const at = `${path}.${index}`;
    if (!isRecord(raw)) {
      add(at, "type", "A support filter must be an object.");
      return;
    }
    for (const field of Object.keys(raw)) {
      if (!FILTER_FIELDS.has(field)) add(`${at}.${field}`, "unsupported", `A support filter has no "${field}" field.`);
    }
    if (raw.effect !== "allow" && raw.effect !== "deny")
      add(`${at}.effect`, "enum", "A support filter must allow or deny.");
    const hasBlock = raw.block !== undefined;
    const hasTag = raw.tag !== undefined;
    if (hasBlock === hasTag) {
      add(at, "combination", "A support filter names exactly one block or one block tag.");
      return;
    }
    const kind = hasBlock ? "block" : "tag";
    const target = hasBlock ? raw.block : raw.tag;
    if (typeof target !== "string" || !NATIVE_KEY.test(target) || (hasBlock && AIR.has(target))) {
      add(
        `${at}.${kind}`,
        "type",
        `A support filter's ${kind} must be a native minecraft: key${hasBlock ? " other than air" : ""}.`,
      );
      return;
    }
    if (seen.has(`${kind}:${target}`))
      add(`${at}.${kind}`, "duplicate", `Support ${kind} "${target}" is filtered twice.`);
    seen.add(`${kind}:${target}`);
    if (registries) {
      const registry = hasBlock ? registries.blocks : registries.blockTags;
      const name = hasBlock ? "minecraft:block" : "minecraft:block_tag";
      if (!registry)
        add(`${at}.${kind}`, "target-registry-unavailable", `Selected target did not report ${name} registry values.`);
      else if (!registry.has(target))
        add(
          `${at}.${kind}`,
          "target-registry-reference",
          `Support ${kind} "${target}" is absent from the selected target registry.`,
        );
    }
  });
}

export function normalizeSupportFilters(filters: unknown): Array<Record<string, unknown>> {
  const list = Array.isArray(filters) ? filters.filter(isRecord) : [];
  const key = (filter: Record<string, unknown>) =>
    `${filter.block !== undefined ? "block" : "tag"}:${String(filter.block ?? filter.tag)}`;
  return list
    .map((filter) =>
      filter.block !== undefined
        ? { effect: filter.effect, block: filter.block }
        : { effect: filter.effect, tag: filter.tag },
    )
    .sort((left, right) => compareCodeUnits(key(left), key(right)));
}

function validateInteractions(
  config: Record<string, unknown>,
  path: string,
  form: "authored" | "published",
  rule: BlockShapeRule | undefined,
  add: Add,
): void {
  const interactions = config.interactions;
  if (interactions === undefined) {
    if (form === "published")
      add(`${path}.interactions`, "type", "Interaction bindings must be an array (empty for none).");
  } else if (!Array.isArray(interactions)) {
    add(`${path}.interactions`, "type", "Interaction bindings must be an array (empty for none).");
  } else {
    if (interactions.length > BLOCK_PROFILE_LIMITS.interactions) {
      add(
        `${path}.interactions`,
        "limit",
        `At most ${BLOCK_PROFILE_LIMITS.interactions} interaction bindings are allowed.`,
      );
    }
    const seen = new Set<string>();
    interactions.forEach((binding, index) => {
      const at = `${path}.interactions.${index}`;
      if (!isRecord(binding)) {
        add(at, "type", "An interaction binding must be an object.");
        return;
      }
      for (const field of Object.keys(binding)) {
        if (!INTERACTION_FIELDS.has(field))
          add(`${at}.${field}`, "unsupported", `An interaction binding has no "${field}" field.`);
      }
      if (typeof binding.id !== "string" || !BLOCK_INTERACTION_ID.test(binding.id)) {
        add(
          `${at}.id`,
          "format",
          "An interaction binding id is 1-64 letters, digits, dots, underscores, colons or hyphens.",
        );
      } else {
        if (seen.has(binding.id))
          add(`${at}.id`, "duplicate", `Interaction binding "${binding.id}" is declared twice.`);
        seen.add(binding.id);
      }
      if (!(BLOCK_INTERACTION_CLICKS as readonly unknown[]).includes(binding.click)) {
        add(`${at}.click`, "enum", "An interaction binding answers a left, right or any click.");
      }
      if (binding.sneaking === undefined) {
        if (form === "published") add(`${at}.sneaking`, "type", "The sneaking filter must be stated.");
      } else if (!(BLOCK_INTERACTION_SNEAKING as readonly unknown[]).includes(binding.sneaking)) {
        add(`${at}.sneaking`, "enum", "The sneaking filter must be any, sneaking or standing.");
      }
    });
  }
  const nativeUse = config.nativeUse;
  if (nativeUse === undefined) {
    if (form === "published") add(`${path}.nativeUse`, "type", "The native-use policy must be stated.");
  } else if (!(BLOCK_NATIVE_USES as readonly unknown[]).includes(nativeUse)) {
    add(`${path}.nativeUse`, "enum", "The native-use policy must be allow or deny.");
  } else if (nativeUse === "allow" && rule && !rule.nativeUse) {
    add(`${path}.nativeUse`, "shape-native-use", "This shape's backing has no native use to allow.");
  }
}

function validateBreaking(
  config: Record<string, unknown>,
  path: string,
  form: "authored" | "published",
  registries: BlockProfileRegistries | undefined,
  add: Add,
): void {
  let entries = 0;
  const rules = config.breakRules;
  if (rules === undefined) {
    if (form === "published") add(`${path}.breakRules`, "type", "Break rules must be an array (empty for none).");
  } else if (!Array.isArray(rules)) {
    add(`${path}.breakRules`, "type", "Break rules must be an array (empty for none).");
  } else {
    if (rules.length > BLOCK_PROFILE_LIMITS.breakRules) {
      add(
        `${path}.breakRules`,
        "limit",
        `At most ${BLOCK_PROFILE_LIMITS.breakRules} break rules are allowed, plus one fallback.`,
      );
    }
    const seen = new Set<string>();
    rules.forEach((rule, index) => {
      const at = `${path}.breakRules.${index}`;
      if (!isRecord(rule)) {
        add(at, "type", "A break rule must be an object.");
        return;
      }
      for (const field of Object.keys(rule)) {
        if (!RULE_FIELDS.has(field)) add(`${at}.${field}`, "unsupported", `A break rule has no "${field}" field.`);
      }
      const matcher = validateTool(rule.tool, `${at}.tool`, registries, add);
      if (matcher) {
        if (seen.has(matcher))
          add(
            `${at}.tool.${matcher.split("|")[0]}`,
            "ambiguous",
            "Another rule of the same kind already names this tool.",
          );
        seen.add(matcher);
      }
      entries += validateOutcome(rule, at, form, registries, add);
    });
  }
  const fallback = config.breakFallback;
  if (fallback !== undefined) {
    if (!isRecord(fallback)) {
      add(`${path}.breakFallback`, "type", "The fallback must be an object.");
    } else {
      for (const field of Object.keys(fallback)) {
        if (!OUTCOME_FIELDS.has(field))
          add(`${path}.breakFallback.${field}`, "unsupported", `The fallback has no "${field}" field.`);
      }
      entries += validateOutcome(fallback, `${path}.breakFallback`, form, registries, add);
    }
  }
  if (entries > BLOCK_PROFILE_LIMITS.dropEntries) {
    add(
      `${path}.breakRules`,
      "limit",
      `At most ${BLOCK_PROFILE_LIMITS.dropEntries} drop entries are allowed across every rule and the fallback.`,
    );
  }
}

function validateTool(
  tool: unknown,
  path: string,
  registries: BlockProfileRegistries | undefined,
  add: Add,
): string | undefined {
  if (!isRecord(tool)) {
    add(path, "type", "A break rule names its tool as { class }, { material } or { tag }.");
    return undefined;
  }
  const kinds = BLOCK_TOOL_MATCHERS.filter((kind) => tool[kind] !== undefined);
  for (const field of Object.keys(tool)) {
    if (!(BLOCK_TOOL_MATCHERS as readonly string[]).includes(field))
      add(`${path}.${field}`, "unsupported", `A tool has no "${field}" matcher.`);
  }
  if (kinds.length !== 1) {
    add(path, "combination", "A break rule names exactly one tool class, material or tag.");
    return undefined;
  }
  const kind = kinds.at(0);
  if (kind === undefined) return undefined;
  const key = tool[kind];
  if (kind === "class") {
    if (typeof key !== "string" || !TOOL_CLASS_KEY.test(key)) {
      add(`${path}.class`, "format", "A tool class must be a namespaced key.");
      return undefined;
    }
    if (key.startsWith("minecraft:")) {
      add(
        `${path}.class`,
        "reserved",
        "A tool class cannot use the minecraft namespace; name a material or tag instead.",
      );
      return undefined;
    }
  } else if (typeof key !== "string" || !NATIVE_KEY.test(key) || (kind === "material" && AIR.has(key))) {
    add(
      `${path}.${kind}`,
      "type",
      `A tool ${kind} must be a native minecraft: key${kind === "material" ? " other than air" : ""}.`,
    );
    return undefined;
  } else if (registries) {
    const registry = kind === "material" ? registries.items : registries.itemTags;
    const name = kind === "material" ? "minecraft:item" : "minecraft:item_tag";
    if (!registry)
      add(`${path}.${kind}`, "target-registry-unavailable", `Selected target did not report ${name} registry values.`);
    else if (!registry.has(key))
      add(
        `${path}.${kind}`,
        "target-registry-reference",
        `Tool ${kind} "${key}" is absent from the selected target registry.`,
      );
  }
  return `${kind}|${key}`;
}

function validateDropTarget(
  drop: Record<string, unknown>,
  at: string,
  registries: BlockProfileRegistries | undefined,
  add: Add,
): void {
  const hasItem = drop.item !== undefined;
  if (hasItem === (drop.material !== undefined)) {
    add(at, "combination", "A drop names exactly one Custom Item or one native material.");
  } else if (hasItem) {
    if (typeof drop.item !== "string" || !TOOL_CLASS_KEY.test(drop.item) || drop.item.startsWith("minecraft:")) {
      add(`${at}.item`, "type", "A dropped Item is a Custom Item key; a native item is a material.");
    }
  } else if (typeof drop.material !== "string" || !NATIVE_KEY.test(drop.material) || AIR.has(drop.material)) {
    add(`${at}.material`, "type", "A dropped material must be a native minecraft: item other than air.");
  } else if (registries) {
    if (!registries.items)
      add(
        `${at}.material`,
        "target-registry-unavailable",
        "Selected target did not report minecraft:item registry values.",
      );
    else if (!registries.items.has(drop.material))
      add(
        `${at}.material`,
        "target-registry-reference",
        `Material "${drop.material}" is absent from the selected target registry.`,
      );
  }
}

function validateDropUnitsBeforeFortune(drop: Record<string, unknown>, at: string, add: Add): number {
  const amountMin = drop.amountMin;
  const amountMax = drop.amountMax;
  const validMin =
    typeof amountMin === "number" &&
    Number.isInteger(amountMin) &&
    amountMin >= 1 &&
    amountMin <= BLOCK_PROFILE_LIMITS.dropAmount;
  const validMax =
    typeof amountMax === "number" &&
    Number.isInteger(amountMax) &&
    amountMax >= 1 &&
    amountMax <= BLOCK_PROFILE_LIMITS.dropAmount;
  if (!validMin)
    add(
      `${at}.amountMin`,
      "range",
      `A drop's minimum amount must be an integer between 1 and ${BLOCK_PROFILE_LIMITS.dropAmount}.`,
    );
  if (!validMax)
    add(
      `${at}.amountMax`,
      "range",
      `A drop's maximum amount must be an integer between 1 and ${BLOCK_PROFILE_LIMITS.dropAmount}.`,
    );
  if (!validMin || !validMax) return 0;
  if (amountMax < amountMin) {
    add(`${at}.amountMax`, "range", "A drop's maximum amount cannot be less than its minimum.");
    return 0;
  }
  return amountMax;
}

function validateDropFlags(drop: Record<string, unknown>, at: string, form: "authored" | "published", add: Add): void {
  const chance = drop.chance;
  if (chance === undefined) {
    if (form === "published") add(`${at}.chance`, "type", "Chance must be stated.");
  } else if (typeof chance !== "number" || !Number.isFinite(chance) || chance < 0 || chance > 1) {
    add(`${at}.chance`, "range", "Chance must be a number between 0 and 1.");
  }
  const dropSilkTouch = drop.silkTouch;
  if (dropSilkTouch === undefined) {
    if (form === "published") add(`${at}.silkTouch`, "type", "The Silk Touch requirement must be stated.");
  } else if (!(BLOCK_DROP_SILK_TOUCH as readonly unknown[]).includes(dropSilkTouch)) {
    add(`${at}.silkTouch`, "enum", "The Silk Touch requirement must be required, forbidden or either.");
  }
  const fortune = drop.fortune;
  if (fortune === undefined) {
    if (form === "published") add(`${at}.fortune`, "type", "Whether Fortune scales this drop must be stated.");
  } else if (typeof fortune !== "boolean") {
    add(`${at}.fortune`, "type", "Whether Fortune scales this drop must be an explicit boolean.");
  }
}

function validateDrop(
  drop: unknown,
  at: string,
  form: "authored" | "published",
  registries: BlockProfileRegistries | undefined,
  add: Add,
): number {
  if (!isRecord(drop)) {
    add(at, "type", "A drop must be an object.");
    return 0;
  }
  for (const field of Object.keys(drop)) {
    if (!DROP_FIELDS.has(field)) add(`${at}.${field}`, "unsupported", `A drop has no "${field}" field.`);
  }
  validateDropTarget(drop, at, registries, add);
  const unitsBeforeFortune = validateDropUnitsBeforeFortune(drop, at, add);
  validateDropFlags(drop, at, form, add);
  return unitsBeforeFortune;
}

function validateOutcome(
  outcome: Record<string, unknown>,
  path: string,
  form: "authored" | "published",
  registries: BlockProfileRegistries | undefined,
  add: Add,
): number {
  const hardness = outcome.hardness;
  if (typeof hardness !== "number" || !Number.isFinite(hardness)) {
    add(`${path}.hardness`, "type", "Hardness is required: a number of vanilla destroy-time units.");
  } else if (hardness < 0 || hardness > BLOCK_PROFILE_LIMITS.hardness) {
    add(`${path}.hardness`, "range", `Hardness must be between 0 and ${BLOCK_PROFILE_LIMITS.hardness}.`);
  }
  const toolDamage = outcome.toolDamage;
  if (toolDamage === undefined) {
    if (form === "published") add(`${path}.toolDamage`, "type", "Tool damage must be stated.");
  } else if (
    typeof toolDamage !== "number" ||
    !Number.isInteger(toolDamage) ||
    toolDamage < 0 ||
    toolDamage > BLOCK_PROFILE_LIMITS.toolDamage
  ) {
    add(
      `${path}.toolDamage`,
      "range",
      `Tool damage must be an integer between 0 and ${BLOCK_PROFILE_LIMITS.toolDamage}.`,
    );
  }
  const outcomeSilkTouch = outcome.silkTouch;
  if (outcomeSilkTouch === undefined) {
    if (form === "published")
      add(`${path}.silkTouch`, "type", "Whether Silk Touch drops the Item itself must be stated.");
  } else if (typeof outcomeSilkTouch !== "boolean") {
    add(`${path}.silkTouch`, "type", "Whether Silk Touch drops the Item itself must be an explicit boolean.");
  }
  const drops = outcome.drops;
  if (drops === undefined) {
    if (form === "published") add(`${path}.drops`, "type", "Drops must be an array.");
    return 0;
  }
  if (!Array.isArray(drops)) {
    add(`${path}.drops`, "type", "Drops must be an array.");
    return 0;
  }
  let unitsBeforeFortune = 0;
  drops.forEach((drop, index) => {
    unitsBeforeFortune += validateDrop(drop, `${path}.drops.${index}`, form, registries, add);
  });
  if (unitsBeforeFortune > BLOCK_PROFILE_LIMITS.dropUnits) {
    add(`${path}.drops`, "limit", `One break drops at most ${BLOCK_PROFILE_LIMITS.dropUnits} units before Fortune.`);
  }
  return drops.length;
}

export function blockProfileItemDrops(config: Record<string, unknown>): Array<{ path: string; item: string }> {
  const outcomes: Array<[string, unknown]> = [];
  if (Array.isArray(config.breakRules))
    config.breakRules.forEach((rule, index) => outcomes.push([`breakRules.${index}`, rule]));
  if (config.breakFallback !== undefined) outcomes.push(["breakFallback", config.breakFallback]);
  const found: Array<{ path: string; item: string }> = [];
  for (const [path, outcome] of outcomes) {
    if (!isRecord(outcome) || !Array.isArray(outcome.drops)) continue;
    outcome.drops.forEach((drop, index) => {
      if (isRecord(drop) && typeof drop.item === "string")
        found.push({ path: `${path}.drops.${index}.item`, item: drop.item });
    });
  }
  return found;
}

export function validateBlockProfileCoexistence(capabilityIds: readonly unknown[], path: string): BlockProfileIssue[] {
  if (!capabilityIds.includes(BLOCK_PROFILE_CAPABILITY)) return [];
  const conflicting = BLOCK_PROFILE_EXCLUSIVE_CAPABILITIES.filter((id) => capabilityIds.includes(id));
  return conflicting.length === 0
    ? []
    : [
        {
          path,
          code: "combination",
          message: `A block profile cannot share its Item with ${conflicting.join(", ")}.`,
        },
      ];
}

function defaultBlockFace(shape: unknown, face: (typeof BLOCK_FACES)[number]) {
  if (isSupportBlockShape(shape)) return SUPPORT_SHAPE_FACES[face];
  return shape === "door" ? DOOR_FACES[face] : true;
}

function normalizeBlockFaces(config: Record<string, unknown>): Record<string, unknown> {
  const faces = isRecord(config.faces) ? config.faces : {};
  return Object.fromEntries(BLOCK_FACES.map((face) => [face, faces[face] ?? defaultBlockFace(config.shape, face)]));
}

function normalizeBlockInteractions(config: Record<string, unknown>) {
  return (Array.isArray(config.interactions) ? config.interactions.filter(isRecord) : [])
    .map((binding) => ({
      id: binding.id,
      click: binding.click,
      sneaking: binding.sneaking ?? DEFAULT_BLOCK_INTERACTION_SNEAKING,
      ...normalizeBindingTransition(binding),
    }))
    .sort((left, right) => compareCodeUnits(String(left.id), String(right.id)));
}

export function normalizeBlockProfileConfig(config: Record<string, unknown>): Record<string, unknown> {
  const faces = normalizeBlockFaces(config);
  return {
    shape: config.shape,
    orientation: config.orientation ?? BLOCK_SHAPE_RULES[String(config.shape)]?.orientations[0] ?? "fixed",
    backing: config.backing,
    state: Object.fromEntries(
      Object.entries(isRecord(config.state) ? config.state : {}).sort(([left], [right]) =>
        compareCodeUnits(left, right),
      ),
    ),
    faces,
    supportFilters: normalizeSupportFilters(config.supportFilters),
    ...normalizeBreaking(config),
    interactions: normalizeBlockInteractions(config),
    nativeUse: config.nativeUse ?? DEFAULT_BLOCK_NATIVE_USE,
    ...normalizeBlockShapeOptions(config),
    physics: normalizeBlockPhysics(config),
    ...normalizeBlockStates(config),
  };
}

function normalizeBreaking(config: Record<string, unknown>): Record<string, unknown> {
  const rules = Array.isArray(config.breakRules) ? config.breakRules.filter(isRecord) : [];
  const matcher = (tool: unknown): Record<string, unknown> => {
    const named = isRecord(tool) ? tool : {};
    const kind = BLOCK_TOOL_MATCHERS.find((candidate) => named[candidate] !== undefined) ?? "class";
    return { [kind]: named[kind] };
  };
  const order = (tool: Record<string, unknown>) => {
    const kind = Object.keys(tool)[0] as (typeof BLOCK_TOOL_MATCHERS)[number];
    return `${BLOCK_TOOL_MATCHERS.indexOf(kind)}|${String(tool[kind])}`;
  };
  const outcome = (value: Record<string, unknown>) => ({
    hardness: value.hardness,
    toolDamage: value.toolDamage ?? DEFAULT_BREAK_TOOL_DAMAGE,
    silkTouch: value.silkTouch ?? DEFAULT_OUTCOME_SILK_TOUCH,
    drops: (Array.isArray(value.drops) ? value.drops.filter(isRecord) : []).map((drop) => ({
      ...(drop.item !== undefined ? { item: drop.item } : { material: drop.material }),
      amountMin: drop.amountMin,
      amountMax: drop.amountMax,
      chance: drop.chance ?? DEFAULT_DROP_CHANCE,
      silkTouch: drop.silkTouch ?? DEFAULT_DROP_SILK_TOUCH,
      fortune: drop.fortune ?? DEFAULT_DROP_FORTUNE,
    })),
  });
  return {
    breakRules: rules
      .map((rule) => ({ tool: matcher(rule.tool), ...outcome(rule) }))
      .sort((left, right) => compareCodeUnits(order(left.tool), order(right.tool))),
    ...(isRecord(config.breakFallback) ? { breakFallback: outcome(config.breakFallback) } : {}),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

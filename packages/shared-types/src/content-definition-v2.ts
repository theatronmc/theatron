import type { ContentPresentation, ContentRecipe } from "./content-definition";
import { validateContentBehavior } from "./content-definition";
import { validateItemInteractions, type ItemInteractionBinding } from "./item-interactions";
import { validateVanillaPolicyConfig } from "./vanilla-policy";
import { TOOL_CLASS_CAPABILITY, validateToolClassConfig } from "./tool-class";
import { BLOCK_PROFILE_CAPABILITY, validateBlockProfileCoexistence, validateBlockProfileConfig } from "./block-profile";
import { retiredCapabilityIssue } from "./retired-capabilities";
import { FURNITURE_CAPABILITY, validateFurnitureCapability, validateFurnitureCoexistence } from "./furniture-profile";
import { isItemNameStyle } from "./item-name-style";
import { ITEM_ASSET_BINDING_LIMIT, validateItemPresentationVariants } from "./item-presentation-variants";

/** Capability-composed Content Studio contract (ADR-0057 / sprint 27). */
export const CONTENT_SCHEMA_VERSION_V2 = 2 as const;

export type NamespacedKey = `${string}:${string}`;
/**
 * Studio's starting point for a Definition. `"block"` is a Custom Item placed as a custom block, whose world behaviour is its
 * `theatron:block` capability; the display-entity `theatron:placeable` it once implied is retired and refused at every layer.
 */
export type ContentPreset =
  "item" | "block" | "tool" | "weapon" | "armor" | "consumable" | "furniture" | "special" | "blank";

export type PropertySupport = "editable" | "derived" | "read-only" | "unsupported-with-reason";
export type PropertyEditorMode = "essential" | "advanced" | "expert";
export type PropertyValueKind =
  "flag" | "boolean" | "integer" | "decimal" | "text" | "rich-text" | "namespaced-key" | "color" | "list" | "object";

export interface ContentPropertyDescriptor {
  key: NamespacedKey;
  paperConstant?: string;
  label: string;
  group: string;
  valueKind: PropertyValueKind;
  support: PropertySupport;
  mode: PropertyEditorMode;
  description?: string;
  reason?: string;
  module?: string;
  sinceMinecraft?: string;
  constraints?: Record<string, string | number | boolean>;
  requires?: NamespacedKey[];
  conflicts?: NamespacedKey[];
}

export type ContentPropertyValue =
  | { type: "flag" }
  | { type: "boolean"; value: boolean }
  | { type: "integer"; value: number }
  | { type: "decimal"; value: number }
  | { type: "text"; value: string }
  | { type: "rich-text"; value: string | string[] }
  | { type: "namespaced-key"; value: NamespacedKey }
  | { type: "color"; value: number }
  | { type: "list"; value: unknown[] }
  | { type: "object"; value: Record<string, unknown> };

export type ContentValueOrigin = "material" | "preset" | "author" | "compiler";
export interface ResolvedContentProperty {
  key: NamespacedKey;
  value: ContentPropertyValue;
  origin: ContentValueOrigin;
}

export interface ContentAssetBindingV2 {
  id: string;
  kind: "texture" | "model" | "equipment" | "animation";
  assetId: string;
  slot?: string;
  /** Authoring-only terminal source texture reference. Runtime uses slot. */
  sourceRef?: string;
  sha256?: string;
  /** A texture bound to a Presentation Variant's model (the `assets[]` id of that model); absent, it belongs to the base model. */
  forModel?: string;
}

export interface ContentPersistentEntry {
  key: NamespacedKey;
  type:
    | "byte"
    | "short"
    | "integer"
    | "long"
    | "float"
    | "double"
    | "string"
    | "byte-array"
    | "integer-array"
    | "long-array"
    | "uuid"
    | "container";
  value: unknown;
}

export interface ContentCapabilityV2 {
  id: NamespacedKey;
  version: number;
  config: Record<string, unknown>;
}

export interface ContentDefinitionV2 {
  schemaVersion: typeof CONTENT_SCHEMA_VERSION_V2;
  id: NamespacedKey;
  preset: ContentPreset;
  presentation: ContentPresentation;
  carrier: { material: NamespacedKey };
  dataComponents: Record<NamespacedKey, ContentPropertyValue>;
  capabilities: ContentCapabilityV2[];
  assets: ContentAssetBindingV2[];
  recipes: ContentRecipe[];
  /** Retired: legacy mechanics are refused at every layer; the field stays on the wire and is always empty. */
  mechanics: never[];
  persistentData?: ContentPersistentEntry[];
  interactions?: ItemInteractionBinding[];
  tags?: NamespacedKey[];
  extensions?: Record<NamespacedKey, unknown>;
}

/** Current authoring document used at wire and normalized-storage boundaries. */
export type ContentDefinitionDocument = ContentDefinitionV2;

export function isContentDefinitionV2(
  value: ContentDefinitionDocument | null | undefined,
): value is ContentDefinitionV2 {
  return value?.schemaVersion === CONTENT_SCHEMA_VERSION_V2;
}

export interface ContentCapabilityCatalog {
  schemaVersion: 1;
  minecraftVersion: string;
  paperVersion: string;
  hash: string;
  generatedAt: string;
  properties: ContentPropertyDescriptor[];
  registries: Record<NamespacedKey, NamespacedKey[]>;
  registryConstraints?: Record<NamespacedKey, Record<NamespacedKey, { maxLevel?: number; maxDurability?: number }>>;
  capabilities: Array<{
    id: NamespacedKey;
    version: number;
    label: string;
    description?: string;
    compatiblePresets?: ContentPreset[];
  }>;
}

export interface ServerContentCapabilityResponse {
  source: "server" | "pinned";
  targetMinecraftVersion: string | null;
  catalog: ContentCapabilityCatalog;
}

/** Paper 1.21.4 DataComponentTypes constants every target still has (26.3 removed MAP_COLOR). A plugin reflection test mirrors it. */
export const PAPER_1_21_4_DATA_COMPONENT_CONSTANTS = [
  "MAX_STACK_SIZE",
  "MAX_DAMAGE",
  "DAMAGE",
  "UNBREAKABLE",
  "CUSTOM_NAME",
  "ITEM_NAME",
  "ITEM_MODEL",
  "LORE",
  "RARITY",
  "ENCHANTMENTS",
  "CAN_PLACE_ON",
  "CAN_BREAK",
  "ATTRIBUTE_MODIFIERS",
  "CUSTOM_MODEL_DATA",
  "REPAIR_COST",
  "ENCHANTMENT_GLINT_OVERRIDE",
  "INTANGIBLE_PROJECTILE",
  "FOOD",
  "CONSUMABLE",
  "USE_REMAINDER",
  "USE_COOLDOWN",
  "DAMAGE_RESISTANT",
  "TOOL",
  "ENCHANTABLE",
  "EQUIPPABLE",
  "REPAIRABLE",
  "GLIDER",
  "TOOLTIP_STYLE",
  "DEATH_PROTECTION",
  "STORED_ENCHANTMENTS",
  "DYED_COLOR",
  "MAP_ID",
  "MAP_DECORATIONS",
  "MAP_POST_PROCESSING",
  "CHARGED_PROJECTILES",
  "BUNDLE_CONTENTS",
  "POTION_CONTENTS",
  "SUSPICIOUS_STEW_EFFECTS",
  "WRITABLE_BOOK_CONTENT",
  "WRITTEN_BOOK_CONTENT",
  "TRIM",
  "INSTRUMENT",
  "OMINOUS_BOTTLE_AMPLIFIER",
  "JUKEBOX_PLAYABLE",
  "RECIPES",
  "LODESTONE_TRACKER",
  "FIREWORK_EXPLOSION",
  "FIREWORKS",
  "PROFILE",
  "NOTE_BLOCK_SOUND",
  "BANNER_PATTERNS",
  "BASE_COLOR",
  "POT_DECORATIONS",
  "CONTAINER",
  "BLOCK_DATA",
  "CONTAINER_LOOT",
] as const;

export type Paper1214DataComponentConstant = (typeof PAPER_1_21_4_DATA_COMPONENT_CONSTANTS)[number];

const GROUPS: Record<Paper1214DataComponentConstant, string> = {
  MAX_STACK_SIZE: "Stack and durability",
  MAX_DAMAGE: "Stack and durability",
  DAMAGE: "Stack and durability",
  UNBREAKABLE: "Stack and durability",
  REPAIR_COST: "Stack and durability",
  USE_REMAINDER: "Use",
  USE_COOLDOWN: "Use",
  DAMAGE_RESISTANT: "Stack and durability",
  REPAIRABLE: "Stack and durability",
  CUSTOM_NAME: "Identity",
  ITEM_NAME: "Identity",
  LORE: "Identity",
  RARITY: "Identity",
  TOOLTIP_STYLE: "Tooltip",
  ENCHANTMENT_GLINT_OVERRIDE: "Tooltip",
  ITEM_MODEL: "Model",
  CUSTOM_MODEL_DATA: "Model",
  DYED_COLOR: "Model",
  GLIDER: "Equipment",
  ENCHANTMENTS: "Stats",
  STORED_ENCHANTMENTS: "Stats",
  CAN_PLACE_ON: "Rules",
  CAN_BREAK: "Rules",
  ATTRIBUTE_MODIFIERS: "Stats",
  TOOL: "Tool",
  ENCHANTABLE: "Stats",
  EQUIPPABLE: "Equipment",
  INTANGIBLE_PROJECTILE: "Projectiles",
  FOOD: "Consumption",
  CONSUMABLE: "Consumption",
  POTION_CONTENTS: "Consumption",
  SUSPICIOUS_STEW_EFFECTS: "Consumption",
  DEATH_PROTECTION: "Consumption",
  OMINOUS_BOTTLE_AMPLIFIER: "Consumption",
  CHARGED_PROJECTILES: "Container",
  BUNDLE_CONTENTS: "Container",
  CONTAINER: "Container",
  CONTAINER_LOOT: "Container",
  BLOCK_DATA: "Placement",
  MAP_ID: "Map",
  MAP_DECORATIONS: "Map",
  MAP_POST_PROCESSING: "Map",
  WRITABLE_BOOK_CONTENT: "Book",
  WRITTEN_BOOK_CONTENT: "Book",
  RECIPES: "Recipes",
  LODESTONE_TRACKER: "Map",
  TRIM: "Decoration",
  PROFILE: "Decoration",
  BANNER_PATTERNS: "Decoration",
  BASE_COLOR: "Decoration",
  POT_DECORATIONS: "Decoration",
  NOTE_BLOCK_SOUND: "Audio",
  INSTRUMENT: "Audio",
  JUKEBOX_PLAYABLE: "Audio",
  FIREWORK_EXPLOSION: "Show",
  FIREWORKS: "Show",
};

const FLAG_COMPONENTS = new Set<Paper1214DataComponentConstant>(["INTANGIBLE_PROJECTILE", "GLIDER"]);
const INTEGER_COMPONENTS = new Set<Paper1214DataComponentConstant>([
  "MAX_STACK_SIZE",
  "MAX_DAMAGE",
  "DAMAGE",
  "REPAIR_COST",
  "OMINOUS_BOTTLE_AMPLIFIER",
  "ENCHANTABLE",
]);
const COLOR_COMPONENTS = new Set<Paper1214DataComponentConstant>(["DYED_COLOR", "BASE_COLOR"]);
const KEY_COMPONENTS = new Set<Paper1214DataComponentConstant>([
  "ITEM_MODEL",
  "TOOLTIP_STYLE",
  "INSTRUMENT",
  "NOTE_BLOCK_SOUND",
]);
const LIST_COMPONENTS = new Set<Paper1214DataComponentConstant>([
  "LORE",
  "CHARGED_PROJECTILES",
  "BUNDLE_CONTENTS",
  "SUSPICIOUS_STEW_EFFECTS",
  "RECIPES",
  "BANNER_PATTERNS",
  "POT_DECORATIONS",
  "CONTAINER",
  "ATTRIBUTE_MODIFIERS",
]);
const DERIVED_COMPONENTS = new Set<Paper1214DataComponentConstant>(["ITEM_MODEL", "CUSTOM_MODEL_DATA"]);
const READ_ONLY_COMPONENTS = new Set<Paper1214DataComponentConstant>(["MAP_ID", "RECIPES"]);
const UNSUPPORTED_COMPONENTS = new Set<Paper1214DataComponentConstant>(["CONTAINER_LOOT"]);

function valueKindOf(key: Paper1214DataComponentConstant): PropertyValueKind {
  if (FLAG_COMPONENTS.has(key)) return "flag";
  if (INTEGER_COMPONENTS.has(key)) return "integer";
  if (COLOR_COMPONENTS.has(key)) return "color";
  if (KEY_COMPONENTS.has(key)) return "namespaced-key";
  if (LIST_COMPONENTS.has(key)) return "list";
  if (key === "CUSTOM_NAME" || key === "ITEM_NAME") return "rich-text";
  if (key === "RARITY") return "namespaced-key";
  if (key === "ENCHANTMENT_GLINT_OVERRIDE") return "boolean";
  return "object";
}

function supportOf(key: Paper1214DataComponentConstant): PropertySupport {
  if (UNSUPPORTED_COMPONENTS.has(key)) return "unsupported-with-reason";
  if (READ_ONLY_COMPONENTS.has(key)) return "read-only";
  if (DERIVED_COMPONENTS.has(key)) return "derived";
  return "editable";
}

function titleOf(key: string): string {
  return key
    .toLowerCase()
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export const PAPER_1_21_4_PROPERTY_CATALOG: readonly ContentPropertyDescriptor[] =
  PAPER_1_21_4_DATA_COMPONENT_CONSTANTS.map((constant) => ({
    key: `minecraft:${constant.toLowerCase()}` as NamespacedKey,
    paperConstant: constant,
    label: titleOf(constant),
    group: GROUPS[constant],
    valueKind: valueKindOf(constant),
    support: supportOf(constant),
    mode: ["CUSTOM_NAME", "LORE", "MAX_STACK_SIZE", "MAX_DAMAGE", "UNBREAKABLE", "RARITY"].includes(constant)
      ? "essential"
      : "advanced",
    sinceMinecraft: "1.21.4",
    ...(constant === "CONTAINER_LOOT"
      ? { reason: "The server owns the loot seed; use the Theatron drop table capability." }
      : {}),
  }));

export interface ContentV2ValidationIssue {
  path: string;
  code: string;
  message: string;
}

type IssueSink = (path: string, code: string, message: string) => void;

const CONTENT_PRESETS = ["item", "block", "tool", "weapon", "armor", "consumable", "furniture", "special", "blank"];
const PERSISTENT_ENTRY_TYPES = [
  "byte",
  "short",
  "integer",
  "long",
  "float",
  "double",
  "string",
  "byte-array",
  "integer-array",
  "long-array",
  "uuid",
];

function validateDefinitionHeader(value: Record<string, unknown>, issue: IssueSink): void {
  if (value.schemaVersion !== CONTENT_SCHEMA_VERSION_V2)
    issue("schemaVersion", "unsupported", "Content schema version 2 is required");
  if (!namespaced(value.id)) issue("id", "format", "A namespaced id is required");
  if (typeof value.preset !== "string" || !CONTENT_PRESETS.includes(value.preset))
    issue("preset", "enum", "Unsupported Content preset");
  if (
    !record(value.presentation) ||
    typeof value.presentation.name !== "string" ||
    value.presentation.name.trim().length < 2 ||
    value.presentation.name.length > 120
  )
    issue("presentation.name", "length", "Name must contain 2 to 120 characters");
  if (
    record(value.presentation) &&
    value.presentation.nameStyle !== undefined &&
    !isItemNameStyle(value.presentation.nameStyle)
  )
    issue("presentation.nameStyle", "format", "Invalid item name style");
  if (
    record(value.presentation) &&
    value.presentation.description !== undefined &&
    (typeof value.presentation.description !== "string" || value.presentation.description.length > 1000)
  )
    issue("presentation.description", "length", "Description must contain at most 1000 characters");
  if (!record(value.carrier) || !namespaced(value.carrier.material))
    issue("carrier.material", "format", "A namespaced material is required");
  if (!record(value.dataComponents)) issue("dataComponents", "type", "Data components must be a map");
  else
    for (const [key, component] of Object.entries(value.dataComponents)) {
      if (!namespaced(key)) issue(`dataComponents.${key}`, "key", "Component keys must be namespaced");
      if (!validPropertyValue(component)) issue(`dataComponents.${key}`, "value", "Invalid typed property value");
    }
}

function validateCapabilityConfig(
  capability: Record<string, unknown>,
  path: string,
  issues: ContentV2ValidationIssue[],
  issue: IssueSink,
): void {
  if (!record(capability.config)) issue(`${path}.config`, "type", "Capability config must be an object");
  else if (capability.id === FURNITURE_CAPABILITY) {
    issues.push(
      ...validateFurnitureCapability(
        capability.version,
        capability.config,
        `${path}.config`,
        `${path}.version`,
        "authored",
      ),
    );
  }
  // Validated at every layer, with the same validator projection uses.
  else if (capability.id === "theatron:vanilla-policy")
    issues.push(...validateVanillaPolicyConfig(capability.config, `${path}.config`, "authored"));
  // The same shared validator projection and the runtime contract use.
  else if (capability.id === TOOL_CLASS_CAPABILITY)
    issues.push(...validateToolClassConfig(capability.config, `${path}.config`, "authored"));
  else if (capability.id === BLOCK_PROFILE_CAPABILITY)
    issues.push(...validateBlockProfileConfig(capability.config, `${path}.config`, "authored"));
}

function validateCapabilityEntry(
  capability: unknown,
  index: number,
  ids: Set<string>,
  issues: ContentV2ValidationIssue[],
  issue: IssueSink,
): void {
  const path = `capabilities.${index}`;
  if (!record(capability)) {
    issue(path, "type", "Capability must be an object");
    return;
  }
  if (!namespaced(capability.id)) issue(`${path}.id`, "format", "Capability id must be namespaced");
  else if (ids.has(capability.id)) issue(`${path}.id`, "duplicate", "Capability id is duplicated");
  else ids.add(capability.id);
  // A retired capability is refused with its own code, the same one projection and the contract use.
  const retired = retiredCapabilityIssue(capability.id, `${path}.id`);
  if (retired) issue(retired.path, retired.code, retired.message);
  // Furniture's version (2, the profile; 1, retired display furniture) is reported by its own validator below.
  if (capability.id !== FURNITURE_CAPABILITY && (!Number.isInteger(capability.version) || capability.version !== 1)) {
    issue(`${path}.version`, "version", "Capability version 1 is required");
  }
  validateCapabilityConfig(capability, path, issues, issue);
}

function validateDefinitionCapabilities(
  value: Record<string, unknown>,
  issues: ContentV2ValidationIssue[],
  issue: IssueSink,
): void {
  if (!Array.isArray(value.capabilities)) {
    issue("capabilities", "type", "Capabilities must be an array");
    return;
  }
  if (value.capabilities.length > 16) issue("capabilities", "limit", "At most 16 capabilities are allowed");
  const ids = new Set<string>();
  value.capabilities.forEach((capability, index) => {
    validateCapabilityEntry(capability, index, ids, issues, issue);
  });
  issues.push(
    ...validateBlockProfileCoexistence(
      value.capabilities.map((capability) => (record(capability) ? capability.id : undefined)),
      "capabilities",
    ),
  );
  issues.push(
    ...validateFurnitureCoexistence(value.capabilities, value.dataComponents, value.persistentData, "capabilities"),
  );
}

function validateAssetEntry(asset: unknown, index: number, ids: Set<string>, issue: IssueSink): void {
  const path = `assets.${index}`;
  if (!record(asset)) {
    issue(path, "type", "Asset must be an object");
    return;
  }
  if (typeof asset.id !== "string" || !/^[a-z0-9][a-z0-9_.-]{0,63}$/.test(asset.id))
    issue(`${path}.id`, "format", "Asset id is invalid");
  else if (ids.has(asset.id)) issue(`${path}.id`, "duplicate", "Asset id is duplicated");
  else ids.add(asset.id);
  if (!["texture", "model", "equipment", "animation"].includes(String(asset.kind)))
    issue(`${path}.kind`, "enum", "Asset kind is unsupported");
  if (typeof asset.assetId !== "string" || asset.assetId.length < 1 || asset.assetId.length > 512)
    issue(`${path}.assetId`, "length", "Asset location is invalid");
  if (asset.sha256 !== undefined && (typeof asset.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(asset.sha256)))
    issue(`${path}.sha256`, "hash", "Asset SHA-256 is invalid");
  if (
    asset.sourceRef !== undefined &&
    (typeof asset.sourceRef !== "string" || asset.sourceRef.length < 1 || asset.sourceRef.length > 512)
  )
    issue(`${path}.sourceRef`, "length", "Source texture reference is invalid");
  if (
    asset.forModel !== undefined &&
    (typeof asset.forModel !== "string" || !/^[a-z0-9][a-z0-9_.-]{0,63}$/.test(asset.forModel))
  )
    issue(`${path}.forModel`, "format", "Variant model reference is invalid");
}

function validateDefinitionAssets(
  value: Record<string, unknown>,
  issues: ContentV2ValidationIssue[],
  issue: IssueSink,
): void {
  if (!Array.isArray(value.assets)) {
    issue("assets", "type", "Assets must be an array");
    return;
  }
  if (value.assets.length > ITEM_ASSET_BINDING_LIMIT)
    issue("assets", "limit", `At most ${ITEM_ASSET_BINDING_LIMIT} assets are allowed`);
  const ids = new Set<string>();
  value.assets.forEach((asset, index) => {
    validateAssetEntry(asset, index, ids, issue);
  });
  // Presentation Variants (ADR-0138): states gated by carrier, one family per Item, ordered indices, bound models.
  if (record(value.presentation) && record(value.carrier) && typeof value.carrier.material === "string") {
    issues.push(
      ...validateItemPresentationVariants({
        variants: value.presentation.variants,
        carrier: value.carrier.material,
        dataComponents: record(value.dataComponents) ? value.dataComponents : undefined,
        assets: value.assets,
        capabilities: Array.isArray(value.capabilities) ? value.capabilities : undefined,
      }),
    );
  }
}

function validatePersistentEntry(entry: unknown, index: number, keys: Set<string>, issue: IssueSink): void {
  const path = `persistentData.${index}`;
  if (!record(entry)) {
    issue(path, "type", "Persistent value must be an object");
    return;
  }
  if (!namespaced(entry.key)) issue(`${path}.key`, "format", "Persistent key must be namespaced");
  else if (keys.has(entry.key)) issue(`${path}.key`, "duplicate", "Persistent key is duplicated");
  else keys.add(entry.key);
  if (!PERSISTENT_ENTRY_TYPES.includes(String(entry.type)))
    issue(`${path}.type`, "enum", "Persistent type is unsupported by runtime v1");
  else if (entry.key === "theatron:item_instance" && entry.type !== "uuid")
    issue(`${path}.type`, "reserved", "theatron:item_instance is plugin-reserved identity and must use type uuid");
  else if (entry.key === "theatron:item_charges")
    issue(
      `${path}.key`,
      "reserved",
      "theatron:item_charges is plugin-managed and must not be declared in persistentData; use the theatron:charges capability instead",
    );
  if (!("value" in entry)) issue(`${path}.value`, "required", "Persistent value is required");
}

function validateDefinitionPersistentData(value: Record<string, unknown>, issue: IssueSink): void {
  if (value.persistentData === undefined) return;
  if (!Array.isArray(value.persistentData)) {
    issue("persistentData", "type", "Persistent data must be an array");
    return;
  }
  if (value.persistentData.length > 32) issue("persistentData", "limit", "At most 32 persistent values are allowed");
  const keys = new Set<string>();
  value.persistentData.forEach((entry, index) => {
    validatePersistentEntry(entry, index, keys, issue);
  });
}

export function validateContentDefinitionV2(value: unknown): { valid: boolean; issues: ContentV2ValidationIssue[] } {
  const issues: ContentV2ValidationIssue[] = [];
  const issue: IssueSink = (path, code, message) => issues.push({ path, code, message });
  if (!record(value))
    return { valid: false, issues: [{ path: "", code: "type", message: "Definition must be an object" }] };
  validateDefinitionHeader(value, issue);
  validateDefinitionCapabilities(value, issues, issue);
  validateDefinitionAssets(value, issues, issue);
  if (!Array.isArray(value.recipes)) issue("recipes", "type", "Recipes must be an array");
  if (!Array.isArray(value.mechanics)) issue("mechanics", "type", "Mechanics must be an array");
  if (Array.isArray(value.recipes) && Array.isArray(value.mechanics)) {
    issues.push(...validateContentBehavior({ recipes: value.recipes, mechanics: value.mechanics }).issues);
  }
  if (value.interactions !== undefined) {
    issues.push(
      ...validateItemInteractions(
        value.interactions,
        Array.isArray(value.capabilities) ? value.capabilities : undefined,
      ),
    );
  }
  validateDefinitionPersistentData(value, issue);
  return { valid: issues.length === 0, issues };
}

function namespaced(value: unknown): value is NamespacedKey {
  return typeof value === "string" && /^[a-z0-9_.-]+:[a-z0-9_./-]+$/.test(value);
}

function validPropertyValue(value: unknown): value is ContentPropertyValue {
  if (!record(value) || typeof value.type !== "string") return false;
  if (value.type === "flag") return true;
  if (value.type === "boolean") return typeof value.value === "boolean";
  if (value.type === "integer") return Number.isInteger(value.value);
  if (value.type === "decimal") return typeof value.value === "number" && Number.isFinite(value.value);
  if (value.type === "text") return typeof value.value === "string";
  if (value.type === "rich-text")
    return (
      typeof value.value === "string" ||
      (Array.isArray(value.value) && value.value.every((entry) => typeof entry === "string"))
    );
  if (value.type === "namespaced-key") return namespaced(value.value);
  if (value.type === "color")
    return (
      typeof value.value === "number" && Number.isInteger(value.value) && value.value >= 0 && value.value <= 0xffffff
    );
  if (value.type === "list") return Array.isArray(value.value);
  if (value.type === "object") return record(value.value);
  return false;
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

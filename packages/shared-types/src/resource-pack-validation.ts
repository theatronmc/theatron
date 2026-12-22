import { STORY_TEXT_CONTEXT, storyTextIssues } from "./story-text";
import { PRESENTATION_KEY_PATTERN } from "./item-presentation";
import { ITEM_VARIANT_LIMIT, isItemVariantState } from "./item-presentation-variants";
import { validateItemInteractionBindingPolicy } from "./item-interaction-policy";
import type { DeploymentEnvelopeMetadata } from "./deployment-envelope";
import {
  RESOURCE_PACK_EXACT_TARGETS,
  RESOURCE_PACK_LIMITS,
  type RuntimeContentItemResource,
  type RuntimeHudDefinitionResource,
} from "./resource-pack-contract";
import {
  RECIPE_COOKING_STATIONS,
  RECIPE_PERMISSION_PATTERN,
  SHAPELESS_GRID_SLOTS,
  expandedShapelessSlots,
  hasEqualWidthRows,
} from "./recipe-rules";
import { validateVanillaPolicyConfig } from "./vanilla-policy";
import { TOOL_CLASS_CAPABILITY, validateToolClassConfig } from "./tool-class";
import { BLOCK_PROFILE_CAPABILITY, validateBlockProfileCoexistence, validateBlockProfileConfig } from "./block-profile";
import { retiredCapabilityIssue } from "./retired-capabilities";
import { FURNITURE_CAPABILITY, validateFurnitureCapability, validateFurnitureCoexistence } from "./furniture-profile";

export interface ResourcePackContractIssue {
  path: string;
  code: string;
  message: string;
}

export type ResourcePackContractResult<T> =
  { valid: true; value: T; issues: [] } | { valid: false; issues: ResourcePackContractIssue[] };

const NAMESPACED_KEY = /^[a-z0-9][a-z0-9_.-]{0,31}:[a-z0-9][a-z0-9_./-]{0,95}$/;
const SHA256 = /^[a-f0-9]{64}$/;
const SHA1 = /^[a-f0-9]{40}$/;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const EXACT_TARGETS = new Set<string>(RESOURCE_PACK_EXACT_TARGETS);
const RECIPE_TYPES = new Set(["shaped", "shapeless", "cooking", "stonecutting"]);
const INGREDIENT_TYPES = new Set(["material", "content", "tag"]);
const COMPONENT_TYPES = new Map<string, string>([
  ["minecraft:max_stack_size", "integer"],
  ["minecraft:max_damage", "integer"],
  ["minecraft:damage", "integer"],
  ["minecraft:unbreakable", "flag"],
  ["minecraft:lore", "rich-text"],
  ["minecraft:rarity", "namespaced-key"],
  ["minecraft:enchantment_glint_override", "boolean"],
  ["minecraft:food", "object"],
  ["minecraft:consumable", "object"],
  ["minecraft:use_remainder", "namespaced-key"],
  ["minecraft:use_cooldown", "object"],
  ["minecraft:equippable", "object"],
  ["minecraft:tool", "object"],
  ["minecraft:attribute_modifiers", "list"],
  ["minecraft:enchantments", "object"],
  ["minecraft:enchantable", "integer"],
  ["minecraft:repairable", "object"],
  ["minecraft:jukebox_playable", "namespaced-key"],
  ["minecraft:damage_resistant", "namespaced-key"],
]);
const ATTRIBUTE_OPERATIONS = new Set(["add-value", "add-multiplied-base", "add-multiplied-total"]);
const EQUIPMENT_SLOTS = new Set(["any", "main-hand", "off-hand", "head", "chest", "legs", "feet", "body"]);
const CONTENT_BODY_FIELDS = new Set([
  "presentationInputHash",
  "presentation",
  "carrier",
  "dataComponents",
  "capabilities",
  "recipes",
  "mechanics",
  "persistentData",
  "interactions",
  "definitionSha256",
]);
const HUD_BODY_FIELDS = new Set(["presentationInputHash", "presentationKey", "fontKey", "glyphs", "layouts"]);
const DEPLOYMENT_METADATA_FIELDS = new Set([
  "formatVersion",
  "type",
  "tenantId",
  "serverId",
  "installationId",
  "acquiredDeploymentId",
  "runtimeSnapshotContentHash",
  "runtimeSnapshotSizeBytes",
  "exactTarget",
  "presentationInputHash",
  "resourcePack",
]);
const RESOURCE_PACK_MANIFEST_FIELDS = new Set([
  "type",
  "uuid",
  "uri",
  "minecraftSha1",
  "artifactSha256",
  "sizeBytes",
  "required",
  "prompt",
  "packFormat",
  "presentationKeys",
  "bedrock",
]);
const BEDROCK_PACK_MANIFEST_FIELDS = new Set([
  "uri",
  "sha256",
  "sizeBytes",
  "uuid",
  "version",
  "mappingsUri",
  "mappingsSha256",
  "mappingsSizeBytes",
]);

export function validateRuntimeContentItemResource(
  value: unknown,
): ResourcePackContractResult<RuntimeContentItemResource> {
  const issues: ResourcePackContractIssue[] = [];
  const add = collector(issues);
  if (!runtimeResource(value, "theatron:content.item", add)) return invalid(issues);

  const body = value.body;
  rejectUnknown(body, CONTENT_BODY_FIELDS, "body", add);
  boundedRuntimeBody(body, RESOURCE_PACK_LIMITS.contentBodyBytes, "body", add);
  hash(body.presentationInputHash, "body.presentationInputHash", add);
  if (body.definitionSha256 !== undefined) hash(body.definitionSha256, "body.definitionSha256", add);
  if (!record(body.presentation)) add("body.presentation", "type", "Presentation must be an object.");
  else {
    presentationKey(body.presentation.key, "body.presentation.key", add);
    text(body.presentation.name, 1, 512, "body.presentation.name", add);
    optionalStrings(body.presentation.lore, 64, 1_024, "body.presentation.lore", add);
    if (body.presentation.variants !== undefined)
      presentationVariants(body.presentation.variants, "body.presentation.variants", add);
  }
  if (!record(body.carrier)) add("body.carrier", "type", "Carrier must be an object.");
  else key(body.carrier.material, "body.carrier.material", add);

  if (!record(body.dataComponents)) add("body.dataComponents", "type", "Data components must be an object.");
  else {
    if (Object.keys(body.dataComponents).length > 128) add("body.dataComponents", "limit", "Component limit exceeded.");
    for (const [componentKey, component] of Object.entries(body.dataComponents)) {
      key(componentKey, `body.dataComponents.${componentKey}`, add);
      componentValue(componentKey, component, `body.dataComponents.${componentKey}`, add);
    }
    validateStackAndDamage(body, add);
  }

  array(body.capabilities, 16, "body.capabilities", add, (entry, path) => {
    if (!record(entry)) return add(path, "type", "Capability must be an object.");
    key(entry.id, `${path}.id`, add);
    // A retired capability reaches no runtime, refused with the code authoring and projection use.
    const retired = retiredCapabilityIssue(entry.id, `${path}.id`);
    if (retired) add(retired.path, retired.code, retired.message);
    integer(entry.version, 1, 1_024, `${path}.version`, add);
    if (!record(entry.config)) add(`${path}.config`, "type", "Capability config must be an object.");
    // Projection publishes every vanilla-policy field and the plugin requires each, so this does too.
    else if (entry.id === "theatron:vanilla-policy") {
      for (const found of validateVanillaPolicyConfig(entry.config, `${path}.config`, "published")) {
        add(found.path, found.code, found.message);
      }
    }
    // Same shared validator authoring and projection use, in its published form.
    else if (entry.id === TOOL_CLASS_CAPABILITY) {
      for (const found of validateToolClassConfig(entry.config, `${path}.config`, "published")) {
        add(found.path, found.code, found.message);
      }
    } else if (entry.id === BLOCK_PROFILE_CAPABILITY) {
      for (const found of validateBlockProfileConfig(entry.config, `${path}.config`, "published")) {
        add(found.path, found.code, found.message);
      }
    }
    // Version 2 is the published furniture profile; version 1 (display furniture) is retired, anything else refused.
    else if (entry.id === FURNITURE_CAPABILITY) {
      for (const found of validateFurnitureCapability(
        entry.version,
        entry.config,
        `${path}.config`,
        `${path}.version`,
        "published",
      )) {
        add(found.path, found.code, found.message);
      }
    }
  });
  if (Array.isArray(body.capabilities)) {
    const ids = body.capabilities.map((entry) => (record(entry) ? entry.id : undefined));
    for (const found of validateBlockProfileCoexistence(ids, "body.capabilities"))
      add(found.path, found.code, found.message);
    for (const found of validateFurnitureCoexistence(
      body.capabilities,
      body.dataComponents,
      body.persistentData,
      "body.capabilities",
    )) {
      add(found.path, found.code, found.message);
    }
  }
  array(body.recipes, 32, "body.recipes", add, (entry, path) => recipe(entry, path, add));
  // Legacy mechanics are retired: no mechanic of any kind reaches a runtime.
  if (!Array.isArray(body.mechanics)) add("body.mechanics", "type", "Mechanics must be an array.");
  else if (body.mechanics.length > 0)
    add(
      "body.mechanics",
      "legacy-mechanics-unsupported",
      "Legacy mechanics require canonical Item programs and a fresh publication.",
    );
  if (body.interactions !== undefined) {
    const ids = new Set<string>();
    array(body.interactions, 32, "body.interactions", add, (entry, path) => {
      if (!record(entry)) return add(path, "type", "Interaction must be an object.");
      rejectUnknown(entry, new Set(["id", "permission", "cooldownTicks", "consumeOne"]), path, add);
      for (const issue of validateItemInteractionBindingPolicy(entry, ids))
        add(`${path}.${issue.path}`, issue.code, issue.message);
    });
  }
  array(body.persistentData, 128, "body.persistentData", add, (entry, path) => {
    if (!record(entry)) return add(path, "type", "Persistent value must be an object.");
    key(entry.key, `${path}.key`, add);
    if (
      typeof entry.type !== "string" ||
      ![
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
      ].includes(entry.type)
    )
      add(`${path}.type`, "enum", "Persistent value type is unsupported.");
    else if (entry.key === "theatron:item_instance" && entry.type !== "uuid")
      add(`${path}.type`, "reserved", "theatron:item_instance is plugin-reserved identity and must use type uuid.");
    else if (entry.key === "theatron:item_charges")
      add(
        `${path}.key`,
        "reserved",
        "theatron:item_charges is plugin-managed and must not be declared in persistentData; use the theatron:charges capability instead.",
      );
    if (!("value" in entry)) add(`${path}.value`, "required", "Persistent value is required.");
    else if (typeof entry.type === "string" && !persistentValueMatches(entry.type, entry.value)) {
      add(`${path}.value`, "value", `Persistent value does not match type ${entry.type}.`);
    }
  });
  validateGameplayCombinations(body, add);
  maxDepth(value, add);
  return issues.length ? invalid(issues) : valid(value as unknown as RuntimeContentItemResource);
}

/**
 * Cross-field rules the plugin's item contract enforces on capabilities, recipes and instance state. The target
 * catalog reports no carrier stack size, so where the plugin falls back to the carrier's native stack this requires
 * an explicit `minecraft:max_stack_size` instead: stricter than the plugin, never looser.
 */
function validateGameplayCombinations(body: Record<string, unknown>, add: AddIssue): void {
  const components = record(body.dataComponents) ? body.dataComponents : {};
  const maxStackSize = integerComponent(components, "minecraft:max_stack_size");
  const bindings = new Set(
    (Array.isArray(body.interactions) ? body.interactions : []).map((entry) => (record(entry) ? entry.id : undefined)),
  );
  let backpack = false;
  let furniture = false;
  (Array.isArray(body.capabilities) ? body.capabilities : []).forEach((entry, index) => {
    if (!record(entry) || !record(entry.config)) return;
    const path = `body.capabilities.${index}`;
    if (entry.id === "theatron:furniture") furniture = true;
    if (entry.id === "theatron:backpack") {
      backpack = true;
      rejectUnknown(entry.config, new Set(["rows"]), `${path}.config`, add);
      integer(entry.config.rows, 1, 6, `${path}.config.rows`, add);
      // A backpack is one stack: the plugin refuses any other capacity.
      if (maxStackSize !== 1) add(path, "combination", "A backpack Item must declare minecraft:max_stack_size 1.");
    }
    if (entry.id === "theatron:repair-action") {
      rejectUnknown(entry.config, new Set(["bindingId", "materialKey", "restoreAmount"]), `${path}.config`, add);
      if (typeof entry.config.bindingId !== "string" || !bindings.has(entry.config.bindingId)) {
        add(
          `${path}.config.bindingId`,
          "reference",
          "Repair action must reference one of this Item's own interaction bindings.",
        );
      }
      key(entry.config.materialKey, `${path}.config.materialKey`, add);
      integer(entry.config.restoreAmount, 1, 1_000_000, `${path}.config.restoreAmount`, add);
    }
  });
  if (backpack && furniture) add("body.capabilities", "combination", "A backpack cannot be combined with furniture.");
  const persistent = Array.isArray(body.persistentData) ? body.persistentData : [];
  const instance = persistent.findIndex((entry) => record(entry) && entry.key === "theatron:item_instance");
  if (instance >= 0 && maxStackSize === undefined) {
    add(
      `body.persistentData.${instance}`,
      "combination",
      "An Item with individual state must declare minecraft:max_stack_size 1.",
    );
  }
  (Array.isArray(body.recipes) ? body.recipes : []).forEach((entry, index) => {
    // An amount outside 1..64 is already refused as out of range; one bad value gets one issue.
    if (!record(entry) || !Number.isSafeInteger(entry.resultAmount) || (entry.resultAmount as number) > 64) return;
    // The plugin caps a recipe's yield at the result Item's stack size.
    if ((entry.resultAmount as number) > (maxStackSize ?? 1)) {
      add(
        `body.recipes.${index}.resultAmount`,
        "capacity",
        maxStackSize === undefined
          ? "A recipe yielding more than one Item needs an explicit minecraft:max_stack_size."
          : `Result amount exceeds the Item's stack size of ${maxStackSize}.`,
      );
    }
  });
}

export function validateRuntimeHudDefinitionResource(
  value: unknown,
): ResourcePackContractResult<RuntimeHudDefinitionResource> {
  const issues: ResourcePackContractIssue[] = [];
  const add = collector(issues);
  if (!runtimeResource(value, "theatron:hud.definition", add)) return invalid(issues);

  const body = value.body;
  rejectUnknown(body, HUD_BODY_FIELDS, "body", add);
  boundedRuntimeBody(body, RESOURCE_PACK_LIMITS.hudBodyBytes, "body", add);
  hash(body.presentationInputHash, "body.presentationInputHash", add);
  key(body.presentationKey, "body.presentationKey", add);
  key(body.fontKey, "body.fontKey", add);
  array(body.glyphs, 256, "body.glyphs", add, (entry, path) => {
    if (!record(entry)) return add(path, "type", "Glyph must be an object.");
    key(entry.key, `${path}.key`, add);
    integer(entry.codepoint, 0xe000, 0xf8ff, `${path}.codepoint`, add);
  });
  array(body.layouts, 64, "body.layouts", add, (entry, path) => {
    if (!record(entry)) return add(path, "type", "Layout must be an object.");
    key(entry.key, `${path}.key`, add);
    if (entry.display !== "actionbar" && entry.display !== "bossbar") {
      add(`${path}.display`, "enum", "HUD display is unsupported.");
    }
    text(entry.template, 1, 4_096, `${path}.template`, add);
    if (typeof entry.template === "string") {
      for (const found of storyTextIssues(entry.template, STORY_TEXT_CONTEXT.hud))
        add(`${path}.template`, "format", found.message);
    }
    array(entry.glyphKeys, 64, `${path}.glyphKeys`, add, (glyphKey, keyPath) => key(glyphKey, keyPath, add));
  });
  if (Array.isArray(body.layouts) && body.layouts.length === 0) {
    add("body.layouts", "limit", "At least one HUD layout is required.");
  }
  maxDepth(value, add);
  return issues.length ? invalid(issues) : valid(value as unknown as RuntimeHudDefinitionResource);
}

export function validateDeploymentEnvelopeMetadata(
  value: unknown,
  approvedOrigin: string | null,
): ResourcePackContractResult<DeploymentEnvelopeMetadata> {
  const issues: ResourcePackContractIssue[] = [];
  const add = collector(issues);
  if (!record(value)) return invalid([{ path: "", code: "type", message: "Metadata must be an object." }]);

  rejectUnknown(value, DEPLOYMENT_METADATA_FIELDS, "", add);
  if (value.formatVersion !== 2) add("formatVersion", "version", "Envelope metadata version 2 is required.");
  if (value.type !== "runtime-snapshot") add("type", "enum", "A runtime-snapshot envelope is required.");
  boundedIdentifier(value.tenantId, "tenantId", add);
  boundedIdentifier(value.serverId, "serverId", add);
  boundedIdentifier(value.installationId, "installationId", add);
  boundedIdentifier(value.acquiredDeploymentId, "acquiredDeploymentId", add);
  hash(value.runtimeSnapshotContentHash, "runtimeSnapshotContentHash", add);
  integer(value.runtimeSnapshotSizeBytes, 1, RESOURCE_PACK_LIMITS.aggregateInputBytes, "runtimeSnapshotSizeBytes", add);
  if (typeof value.exactTarget !== "string" || !EXACT_TARGETS.has(value.exactTarget)) {
    add("exactTarget", "enum", "Exact target is unsupported.");
  }
  hash(value.presentationInputHash, "presentationInputHash", add);
  projection(value.resourcePack, "resourcePack", add, approvedOrigin);
  maxDepth(value, add);
  return issues.length ? invalid(issues) : valid(value as unknown as DeploymentEnvelopeMetadata);
}

function runtimeResource(
  value: unknown,
  expectedKind: string,
  add: AddIssue,
): value is Record<string, unknown> & { body: Record<string, unknown> } {
  if (!record(value)) {
    add("", "type", "Runtime resource must be an object.");
    return false;
  }
  key(value.key, "key", add);
  if (value.kind !== expectedKind) add("kind", "enum", `Runtime kind must be ${expectedKind}.`);
  if (value.schemaVersion !== 1) add("schemaVersion", "version", "Runtime schema version 1 is required.");
  if (!record(value.body)) {
    add("body", "type", "Runtime body must be an object.");
    return false;
  }
  array(
    value.assetHashes,
    RESOURCE_PACK_LIMITS.files,
    "assetHashes",
    add,
    (assetHash, path) => hash(assetHash, path, add),
    true,
  );
  optionalStrings(value.requiredCapabilities, 128, 128, "requiredCapabilities", add);
  return true;
}

function projection(value: unknown, path: string, add: AddIssue, approvedOrigin: string | null): void {
  if (!record(value)) return add(path, "type", "Resource-pack projection must be an object.");
  if (value.type === "none") {
    if (Object.keys(value).length !== 1) add(path, "shape", "A none projection has no other fields.");
    return;
  }
  if (value.type !== "manifest") return add(`${path}.type`, "enum", "Projection type is unsupported.");
  const manifest = value;
  rejectUnknown(manifest, RESOURCE_PACK_MANIFEST_FIELDS, path, add);
  if (typeof manifest.uuid !== "string" || !UUID.test(manifest.uuid)) add(`${path}.uuid`, "format", "UUID is invalid.");
  resourcePackUri(manifest.uri, `${path}.uri`, add, approvedOrigin);
  if (typeof manifest.minecraftSha1 !== "string" || !SHA1.test(manifest.minecraftSha1)) {
    add(`${path}.minecraftSha1`, "hash", "Minecraft SHA-1 must be lowercase hexadecimal.");
  }
  hash(manifest.artifactSha256, `${path}.artifactSha256`, add);
  integer(manifest.sizeBytes, 1, RESOURCE_PACK_LIMITS.zipOutputBytes, `${path}.sizeBytes`, add);
  if (typeof manifest.required !== "boolean") add(`${path}.required`, "type", "Required must be boolean.");
  text(manifest.prompt, 0, 256, `${path}.prompt`, add);
  integer(manifest.packFormat, 1, 1_024, `${path}.packFormat`, add);
  array(
    manifest.presentationKeys,
    RESOURCE_PACK_LIMITS.definitions,
    `${path}.presentationKeys`,
    add,
    (entry, keyPath) => presentationKey(entry, keyPath, add),
  );
  if (Array.isArray(manifest.presentationKeys)) {
    const keys = manifest.presentationKeys.filter((entry): entry is string => typeof entry === "string");
    if (
      new Set(keys).size !== keys.length ||
      keys.some((entry, index) => index > 0 && (keys[index - 1] ?? "") >= entry)
    ) {
      add(`${path}.presentationKeys`, "canonical", "Presentation keys must be sorted and unique.");
    }
  }
  if (manifest.bedrock !== undefined) bedrockPackManifest(manifest.bedrock, `${path}.bedrock`, add, approvedOrigin);
}

function bedrockPackManifest(value: unknown, path: string, add: AddIssue, approvedOrigin: string | null): void {
  if (!record(value)) return add(path, "type", "Bedrock Pack manifest must be an object.");
  rejectUnknown(value, BEDROCK_PACK_MANIFEST_FIELDS, path, add);
  resourcePackUri(value.uri, `${path}.uri`, add, approvedOrigin);
  hash(value.sha256, `${path}.sha256`, add);
  integer(value.sizeBytes, 1, RESOURCE_PACK_LIMITS.zipOutputBytes, `${path}.sizeBytes`, add);
  if (typeof value.uuid !== "string" || !UUID.test(value.uuid)) add(`${path}.uuid`, "format", "UUID is invalid.");
  if (!Array.isArray(value.version) || value.version.length !== 3)
    add(`${path}.version`, "shape", "A Bedrock version is three integers.");
  else value.version.forEach((part, index) => integer(part, 0, 2_147_483_647, `${path}.version.${index}`, add));
  resourcePackUri(value.mappingsUri, `${path}.mappingsUri`, add, approvedOrigin);
  hash(value.mappingsSha256, `${path}.mappingsSha256`, add);
  integer(value.mappingsSizeBytes, 1, RESOURCE_PACK_LIMITS.zipOutputBytes, `${path}.mappingsSizeBytes`, add);
}

function resourcePackUri(value: unknown, path: string, add: AddIssue, approvedOrigin: string | null): void {
  if (typeof value !== "string" || value.length > 2_048) return add(path, "format", "Resource-pack URI is invalid.");
  try {
    const uri = new URL(value);
    const local = uri.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(uri.hostname);
    if (
      uri.origin !== approvedOrigin ||
      (uri.protocol !== "https:" && !local) ||
      uri.username ||
      uri.password ||
      uri.search ||
      uri.hash
    ) {
      add(path, "origin", "Resource-pack URI is outside the approved HTTPS origin.");
    }
  } catch {
    add(path, "format", "Resource-pack URI is invalid.");
  }
}

function recipe(value: unknown, path: string, add: AddIssue): void {
  if (!record(value)) return add(path, "type", "Recipe must be an object.");
  key(value.key, `${path}.key`, add);
  if (typeof value.type !== "string" || !RECIPE_TYPES.has(value.type)) {
    return add(`${path}.type`, "enum", "Recipe type is unsupported.");
  }
  integer(value.resultAmount, 1, 64, `${path}.resultAmount`, add);
  if (
    value.permission !== undefined &&
    (typeof value.permission !== "string" || !RECIPE_PERMISSION_PATTERN.test(value.permission))
  ) {
    add(`${path}.permission`, "format", "Recipe permission is invalid.");
  }
  if (value.type === "shaped") shapedRecipe(value, path, add);
  else if (value.type === "shapeless") shapelessRecipe(value, path, add);
  else {
    ingredient(value.ingredient, `${path}.ingredient`, add);
    if (value.type === "cooking") {
      if (!RECIPE_COOKING_STATIONS.includes(String(value.station))) {
        add(`${path}.station`, "enum", "Cooking station is unsupported.");
      }
      number(value.experience, 0, 1_000, `${path}.experience`, add);
      integer(value.cookingTime, 1, 72_000, `${path}.cookingTime`, add);
    }
  }
}

function shapedRecipe(value: Record<string, unknown>, path: string, add: AddIssue): void {
  array(value.shape, 3, `${path}.shape`, add, (row, rowPath) => text(row, 1, 3, rowPath, add));
  if (Array.isArray(value.shape) && !hasEqualWidthRows(value.shape)) {
    add(`${path}.shape`, "shape", "Shaped recipe rows must have equal width.");
  }
  if (!record(value.ingredients)) add(`${path}.ingredients`, "type", "Ingredients must be keyed by symbol.");
  else
    for (const [symbol, ingredientValue] of Object.entries(value.ingredients)) {
      if (symbol.length !== 1) add(`${path}.ingredients.${symbol}`, "key", "Ingredient symbol must be one character.");
      ingredient(ingredientValue, `${path}.ingredients.${symbol}`, add);
    }
  if (record(value.ingredients) && Array.isArray(value.shape)) {
    // The plugin requires exactly one ingredient per symbol the shape uses, and no other.
    const used = new Set(
      value.shape.flatMap((row) => (typeof row === "string" ? [...row] : [])).filter((symbol) => symbol !== " "),
    );
    const symbols = Object.keys(value.ingredients);
    if (symbols.length !== used.size || symbols.some((symbol) => !used.has(symbol))) {
      add(`${path}.ingredients`, "shape", "Shape symbols and ingredients must match.");
    }
  }
}

function shapelessRecipe(value: Record<string, unknown>, path: string, add: AddIssue): void {
  array(value.ingredients, SHAPELESS_GRID_SLOTS, `${path}.ingredients`, add, (entry, entryPath) =>
    ingredient(entry, entryPath, add),
  );
  if (Array.isArray(value.ingredients) && expandedShapelessSlots(value.ingredients) > SHAPELESS_GRID_SLOTS) {
    add(`${path}.ingredients`, "limit", "Shapeless ingredient amounts exceed nine grid slots.");
  }
}

function ingredient(value: unknown, path: string, add: AddIssue): void {
  if (!record(value)) return add(path, "type", "Ingredient must be an object.");
  if (typeof value.type !== "string" || !INGREDIENT_TYPES.has(value.type)) {
    return add(`${path}.type`, "enum", "Ingredient type is unsupported.");
  }
  const field = value.type === "material" ? "material" : value.type === "content" ? "contentKey" : "tag";
  key(value[field], `${path}.${field}`, add);
  // The plugin resolves a material only in the minecraft namespace.
  if (value.type === "material" && typeof value.material === "string" && !value.material.startsWith("minecraft:")) {
    add(`${path}.material`, "namespace", "Recipe materials must use the minecraft namespace.");
  }
  if (value.amount !== undefined) integer(value.amount, 1, 9, `${path}.amount`, add);
}

// Half-open Java ranges [min, max + 1): 2 ** 63 is exact in a double, Long.MAX_VALUE is not.
const INT_RANGE = [-(2 ** 31), 2 ** 31] as const;
const LONG_RANGE = [-(2 ** 63), 2 ** 63] as const;
const FLOAT_MAX = 3.4028234663852886e38;

/** The plugin's typed persistent-data check: an integral kind must fit its Java range, a float a Java float. */
function persistentValueMatches(type: string, value: unknown): boolean {
  const integral = (entry: unknown, [min, end]: readonly [number, number]) =>
    typeof entry === "number" && Number.isInteger(entry) && entry >= min && entry < end;
  const integers = (entry: unknown, limit: number, range: readonly [number, number]) =>
    Array.isArray(entry) && entry.length <= limit && entry.every((element) => integral(element, range));
  switch (type) {
    case "byte":
      return integral(value, [-128, 128]);
    case "short":
      return integral(value, [-32_768, 32_768]);
    case "integer":
      return integral(value, INT_RANGE);
    case "long":
      return integral(value, LONG_RANGE);
    case "float":
      return typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= FLOAT_MAX;
    case "double":
      return typeof value === "number" && Number.isFinite(value);
    case "string":
      return typeof value === "string" && value.length <= 4_096;
    case "uuid":
      return typeof value === "string" && UUID.test(value);
    case "byte-array":
      return integers(value, 4_096, [-128, 127]);
    case "integer-array":
      return integers(value, 1_024, INT_RANGE);
    case "long-array":
      return integers(value, 1_024, LONG_RANGE);
    default:
      return false;
  }
}

function componentValue(componentKey: string, value: unknown, path: string, add: AddIssue): void {
  if (!record(value) || typeof value.type !== "string") return add(path, "type", "Component must have a type.");
  for (const field of Object.keys(value)) {
    if (field !== "type" && field !== "value") add(`${path}.${field}`, "field", "Component field is unsupported.");
  }
  const expectedType = COMPONENT_TYPES.get(componentKey);
  if (!expectedType) return add(path, "enum", "Data component is not supported by runtime v1.");
  if (value.type !== expectedType) return add(`${path}.type`, "type", `Component must use ${expectedType}.`);
  if (value.type === "flag") {
    if ("value" in value) add(`${path}.value`, "field", "Flag components do not accept a value.");
    return;
  }
  if (value.type === "boolean" && typeof value.value === "boolean") return;
  if (value.type === "integer" && Number.isSafeInteger(value.value)) {
    const integerValue = value.value as number;
    const bounds = INTEGER_COMPONENT_BOUNDS.get(componentKey);
    if (bounds && (integerValue < bounds[0] || integerValue > bounds[1])) {
      add(`${path}.value`, "range", `Component value must be between ${bounds[0]} and ${bounds[1]}.`);
    }
    return;
  }
  if (
    value.type === "rich-text" &&
    (typeof value.value === "string" ||
      (Array.isArray(value.value) && value.value.every((entry) => typeof entry === "string")))
  )
    return;
  if (value.type === "namespaced-key" && typeof value.value === "string" && NAMESPACED_KEY.test(value.value)) return;
  if (value.type === "object" && record(value.value)) {
    OBJECT_COMPONENT_VALIDATORS.get(componentKey)?.(value.value, path, add);
    return;
  }
  if (value.type === "list" && Array.isArray(value.value)) {
    if (componentKey === "minecraft:attribute_modifiers") validateAttributes(value.value, path, add);
    return;
  }
  add(path, "value", "Component value is invalid or unsupported.");
}

const INTEGER_COMPONENT_BOUNDS = new Map<string, readonly [number, number]>([
  ["minecraft:max_stack_size", [1, 99]],
  ["minecraft:enchantable", [0, 255]],
  ["minecraft:damage", [0, 2_147_483_647]],
  ["minecraft:max_damage", [1, 2_147_483_647]],
]);

const OBJECT_COMPONENT_VALIDATORS = new Map<
  string,
  (value: Record<string, unknown>, path: string, add: AddIssue) => void
>([
  ["minecraft:enchantments", validateEnchantments],
  ["minecraft:equippable", validateEquippable],
  ["minecraft:food", validateFood],
  ["minecraft:consumable", validateConsumable],
  ["minecraft:use_cooldown", validateUseCooldown],
  ["minecraft:tool", validateTool],
  ["minecraft:repairable", validateRepairable],
]);

function validateFood(value: Record<string, unknown>, path: string, add: AddIssue): void {
  rejectUnknown(value, new Set(["nutrition", "saturation", "canAlwaysEat"]), path, add);
  integer(value.nutrition, 0, 20, `${path}.nutrition`, add);
  number(value.saturation, 0, 20, `${path}.saturation`, add);
  if (value.canAlwaysEat !== undefined && typeof value.canAlwaysEat !== "boolean")
    add(`${path}.canAlwaysEat`, "type", "Always-edible must be boolean.");
}

function validateUseCooldown(value: Record<string, unknown>, path: string, add: AddIssue): void {
  rejectUnknown(value, new Set(["seconds", "group"]), path, add);
  number(value.seconds, 0, 3_600, `${path}.seconds`, add);
  if (value.group !== undefined) key(value.group, `${path}.group`, add);
}

function validateConsumable(value: Record<string, unknown>, path: string, add: AddIssue): void {
  rejectUnknown(value, new Set(["consumeSeconds", "animation", "sound", "particles", "effects"]), path, add);
  number(value.consumeSeconds, 0, 3_600, `${path}.consumeSeconds`, add);
  if (
    typeof value.animation !== "string" ||
    !new Set([
      "none",
      "eat",
      "drink",
      "block",
      "bow",
      "spear",
      "crossbow",
      "spyglass",
      "toot-horn",
      "brush",
      "bundle",
    ]).has(value.animation)
  )
    add(`${path}.animation`, "enum", "Consumption animation is unsupported.");
  key(value.sound, `${path}.sound`, add);
  if (typeof value.particles !== "boolean") add(`${path}.particles`, "type", "Consumption particles must be boolean.");
  if (!Array.isArray(value.effects)) return add(`${path}.effects`, "type", "Consumption effects must be a list.");
  if (value.effects.length > 16) add(`${path}.effects`, "limit", "Consumption effect limit exceeded.");
  value.effects.slice(0, 17).forEach((raw, index) => validateConsumeEffect(raw, `${path}.effects.${index}`, add));
}

function validateConsumeEffect(value: unknown, path: string, add: AddIssue): void {
  if (!record(value) || typeof value.type !== "string")
    return add(path, "type", "Consumption effect must be an object.");
  if (value.type === "apply-status-effects") {
    rejectUnknown(value, new Set(["type", "probability", "effects"]), path, add);
    number(value.probability, 0, 1, `${path}.probability`, add);
    if (!Array.isArray(value.effects) || value.effects.length < 1 || value.effects.length > 16)
      return add(`${path}.effects`, "limit", "Apply-status effects require 1 through 16 entries.");
    value.effects.forEach((raw, index) => {
      const effectPath = `${path}.effects.${index}`;
      if (!record(raw)) return add(effectPath, "type", "Status effect must be an object.");
      rejectUnknown(
        raw,
        new Set(["effect", "durationTicks", "amplifier", "ambient", "particles", "icon"]),
        effectPath,
        add,
      );
      key(raw.effect, `${effectPath}.effect`, add);
      integer(raw.durationTicks, 1, 1_000_000, `${effectPath}.durationTicks`, add);
      integer(raw.amplifier, 0, 255, `${effectPath}.amplifier`, add);
      for (const field of ["ambient", "particles", "icon"])
        if (typeof raw[field] !== "boolean") add(`${effectPath}.${field}`, "type", `${field} must be boolean.`);
    });
    return;
  }
  if (value.type === "remove-status-effects") {
    rejectUnknown(value, new Set(["type", "effects"]), path, add);
    if (!Array.isArray(value.effects) || value.effects.length < 1 || value.effects.length > 16)
      return add(`${path}.effects`, "limit", "Remove-status effects require 1 through 16 entries.");
    value.effects.forEach((effect, index) => key(effect, `${path}.effects.${index}`, add));
    return;
  }
  if (value.type === "clear-all-status-effects") {
    rejectUnknown(value, new Set(["type"]), path, add);
    return;
  }
  if (value.type === "teleport-randomly") {
    rejectUnknown(value, new Set(["type", "diameter"]), path, add);
    number(value.diameter, 0, 256, `${path}.diameter`, add);
    return;
  }
  if (value.type === "play-sound") {
    rejectUnknown(value, new Set(["type", "sound"]), path, add);
    key(value.sound, `${path}.sound`, add);
    return;
  }
  add(`${path}.type`, "enum", "Consumption effect type is unsupported.");
}

function validateEnchantments(value: Record<string, unknown>, path: string, add: AddIssue): void {
  if (Object.keys(value).length > 64) add(path, "limit", "Enchantment limit exceeded.");
  for (const [enchantment, level] of Object.entries(value)) {
    key(enchantment, `${path}.${enchantment}`, add);
    integer(level, 1, 255, `${path}.${enchantment}`, add);
  }
}

function validateEquippable(value: Record<string, unknown>, path: string, add: AddIssue): void {
  rejectUnknown(value, new Set(["slot", "model"]), path, add);
  if (typeof value.slot !== "string" || !EQUIPMENT_SLOTS.has(value.slot)) {
    add(`${path}.slot`, "enum", "Equipment slot is unsupported.");
  }
  if (value.model !== undefined) key(value.model, `${path}.model`, add);
}

function validateTool(value: Record<string, unknown>, path: string, add: AddIssue): void {
  rejectUnknown(value, new Set(["defaultMiningSpeed", "damagePerBlock", "rules"]), path, add);
  number(value.defaultMiningSpeed, 0, 1_024, `${path}.defaultMiningSpeed`, add);
  integer(value.damagePerBlock, 0, 64, `${path}.damagePerBlock`, add);
  if (!Array.isArray(value.rules)) return add(`${path}.rules`, "type", "Tool rules must be a list.");
  if (value.rules.length > 64) add(`${path}.rules`, "limit", "Tool rule limit exceeded.");
  value.rules.slice(0, 65).forEach((raw, index) => {
    const rulePath = `${path}.rules.${index}`;
    if (!record(raw)) return add(rulePath, "type", "Tool rule must be an object.");
    rejectUnknown(raw, new Set(["blocks", "tags", "speed", "correctForDrops"]), rulePath, add);
    const blocks = raw.blocks;
    const tags = raw.tags;
    const hasBlocks = Array.isArray(blocks) && blocks.length > 0;
    const hasTags = Array.isArray(tags) && tags.length > 0;
    if (!hasBlocks && !hasTags) {
      add(`${rulePath}.blocks`, "required", "Tool rule needs at least one block or tag.");
    }
    const seenBlocks = new Set<string>();
    if (blocks !== undefined) {
      array(blocks, 128, `${rulePath}.blocks`, add, (entry, entryPath) => {
        key(entry, entryPath, add);
        if (typeof entry === "string" && seenBlocks.has(entry))
          add(entryPath, "duplicate", "Tool block is duplicated.");
        if (typeof entry === "string") seenBlocks.add(entry);
      });
    }
    const seenTags = new Set<string>();
    if (tags !== undefined) {
      array(tags, 128, `${rulePath}.tags`, add, (entry, entryPath) => {
        key(entry, entryPath, add);
        if (typeof entry === "string" && seenTags.has(entry)) add(entryPath, "duplicate", "Tool tag is duplicated.");
        if (typeof entry === "string") seenTags.add(entry);
      });
    }
    if (raw.speed !== undefined) number(raw.speed, 0, 1_024, `${rulePath}.speed`, add);
    if (raw.correctForDrops !== undefined && typeof raw.correctForDrops !== "boolean") {
      add(`${rulePath}.correctForDrops`, "type", "Correct-for-drops must be boolean.");
    }
  });
}

function validateRepairable(value: Record<string, unknown>, path: string, add: AddIssue): void {
  rejectUnknown(value, new Set(["materials"]), path, add);
  const seen = new Set<string>();
  array(value.materials, 32, `${path}.materials`, add, (entry, entryPath) => {
    key(entry, entryPath, add);
    if (typeof entry === "string" && seen.has(entry)) add(entryPath, "duplicate", "Repair material is duplicated.");
    if (typeof entry === "string") seen.add(entry);
  });
  if (Array.isArray(value.materials) && value.materials.length < 1) {
    add(`${path}.materials`, "required", "Repairable requires at least one material.");
  }
}

function validateAttributes(value: unknown[], path: string, add: AddIssue): void {
  if (value.length > 64) add(path, "limit", "Attribute modifier limit exceeded.");
  const keys = new Set<string>();
  value.slice(0, 65).forEach((entry, index) => {
    const entryPath = `${path}.${index}`;
    if (!record(entry)) return add(entryPath, "type", "Attribute modifier must be an object.");
    rejectUnknown(entry, new Set(["key", "attribute", "amount", "operation", "slot"]), entryPath, add);
    key(entry.key, `${entryPath}.key`, add);
    if (typeof entry.key === "string" && entry.key.startsWith("minecraft:")) {
      add(`${entryPath}.key`, "reserved", "Minecraft attribute modifier keys are reserved.");
    }
    if (typeof entry.key === "string" && keys.has(entry.key)) {
      add(`${entryPath}.key`, "duplicate", "Attribute modifier key is duplicated.");
    }
    if (typeof entry.key === "string") keys.add(entry.key);
    key(entry.attribute, `${entryPath}.attribute`, add);
    number(entry.amount, -1_000_000, 1_000_000, `${entryPath}.amount`, add);
    if (typeof entry.operation !== "string" || !ATTRIBUTE_OPERATIONS.has(entry.operation)) {
      add(`${entryPath}.operation`, "enum", "Attribute operation is unsupported.");
    }
    if (typeof entry.slot !== "string" || !EQUIPMENT_SLOTS.has(entry.slot)) {
      add(`${entryPath}.slot`, "enum", "Equipment slot is unsupported.");
    }
  });
}

function validateStackAndDamage(body: Record<string, unknown>, add: AddIssue): void {
  const components = body.dataComponents;
  if (!record(components)) return;
  const maxStackSize = integerComponent(components, "minecraft:max_stack_size");
  const maxDamage = integerComponent(components, "minecraft:max_damage");
  const damage = integerComponent(components, "minecraft:damage");
  const stateful =
    Array.isArray(body.persistentData) &&
    body.persistentData.some((entry) => record(entry) && entry.key === "theatron:item_instance");
  if (maxStackSize !== undefined && maxStackSize > 1 && (maxDamage !== undefined || damage !== undefined || stateful)) {
    add(
      "body.dataComponents.minecraft:max_stack_size",
      "combination",
      "Damageable or stateful items cannot be stackable.",
    );
  }
}

function integerComponent(components: Record<string, unknown>, key: string): number | undefined {
  const component = components[key];
  return record(component) && component.type === "integer" && Number.isSafeInteger(component.value)
    ? (component.value as number)
    : undefined;
}

function rejectUnknown(value: Record<string, unknown>, allowed: Set<string>, path: string, add: AddIssue): void {
  for (const field of Object.keys(value)) {
    if (!allowed.has(field)) add(path ? `${path}.${field}` : field, "field", "Field is not supported.");
  }
}

function boundedRuntimeBody(value: unknown, maxBytes: number, path: string, add: AddIssue): void {
  if (new TextEncoder().encode(JSON.stringify(value)).byteLength > maxBytes) {
    add(path, "size", "Runtime body exceeds its byte limit.");
  }
  let nodes = 0;
  const visit = (node: unknown, depth: number): boolean => {
    nodes++;
    if (nodes > RESOURCE_PACK_LIMITS.runtimeJsonNodes || depth > RESOURCE_PACK_LIMITS.runtimeJsonDepth) return false;
    if (Array.isArray(node)) return node.every((child) => visit(child, depth + 1));
    if (record(node)) return Object.values(node).every((child) => visit(child, depth + 1));
    return true;
  };
  if (!visit(value, 0)) add(path, "complexity", "Runtime body exceeds its depth or node limit.");
}

function maxDepth(value: unknown, add: AddIssue): void {
  const visit = (node: unknown, depth: number): boolean => {
    if (depth > RESOURCE_PACK_LIMITS.nestingDepth) return false;
    if (Array.isArray(node)) return node.every((child) => visit(child, depth + 1));
    if (record(node)) return Object.values(node).every((child) => visit(child, depth + 1));
    return true;
  };
  if (!visit(value, 0)) add("", "depth", "Contract nesting limit exceeded.");
}

type AddIssue = (path: string, code: string, message: string) => void;

function collector(issues: ResourcePackContractIssue[]): AddIssue {
  return (path, code, message) => {
    if (issues.length < RESOURCE_PACK_LIMITS.diagnostics) {
      issues.push({ path, code, message: message.slice(0, RESOURCE_PACK_LIMITS.diagnosticCharacters) });
    }
  };
}

function array(
  value: unknown,
  max: number,
  path: string,
  add: AddIssue,
  visit: (entry: unknown, path: string) => void,
  optional = false,
): void {
  if (optional && value === undefined) return;
  if (!Array.isArray(value)) return add(path, "type", "Value must be an array.");
  if (value.length > max) add(path, "limit", `Array exceeds the ${max} entry limit.`);
  value.slice(0, max + 1).forEach((entry, index) => visit(entry, `${path}.${index}`));
}

function optionalStrings(value: unknown, max: number, maxLength: number, path: string, add: AddIssue): void {
  if (value === undefined) return;
  array(value, max, path, add, (entry, entryPath) => text(entry, 0, maxLength, entryPath, add));
}

function key(value: unknown, path: string, add: AddIssue): void {
  if (typeof value !== "string" || !NAMESPACED_KEY.test(value))
    add(path, "key", "A bounded namespaced key is required.");
}

function hash(value: unknown, path: string, add: AddIssue): void {
  if (typeof value !== "string" || !SHA256.test(value)) add(path, "hash", "SHA-256 must be lowercase hexadecimal.");
}

function boundedIdentifier(value: unknown, path: string, add: AddIssue): void {
  if (typeof value !== "string" || value.length < 1 || value.length > 128)
    add(path, "identifier", "A bounded identifier is required.");
}

function text(value: unknown, min: number, max: number, path: string, add: AddIssue): void {
  if (typeof value !== "string" || value.length < min || value.length > max)
    add(path, "length", `Text must contain ${min} to ${max} characters.`);
}

function integer(value: unknown, min: number, max: number, path: string, add: AddIssue): void {
  if (!Number.isSafeInteger(value) || (value as number) < min || (value as number) > max)
    add(path, "range", `Integer must be between ${min} and ${max}.`);
}

function number(value: unknown, min: number, max: number, path: string, add: AddIssue): void {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max)
    add(path, "range", `Number must be between ${min} and ${max}.`);
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function valid<T>(value: T): ResourcePackContractResult<T> {
  return { valid: true, value, issues: [] };
}

function invalid<T>(issues: ResourcePackContractIssue[]): ResourcePackContractResult<T> {
  return { valid: false, issues };
}

/** The runtime shape of Presentation Variants: the compiler reads state, index and model; the document validator owns the rules. */
function presentationVariants(value: unknown, path: string, add: AddIssue): void {
  if (!Array.isArray(value) || value.length > ITEM_VARIANT_LIMIT) {
    add(path, "limit", `At most ${ITEM_VARIANT_LIMIT} presentation variants are allowed.`);
    return;
  }
  value.forEach((variant, index) => {
    const entryPath = `${path}.${index}`;
    if (!record(variant)) {
      add(entryPath, "type", "Variant must be an object.");
      return;
    }
    rejectUnknown(variant, new Set(["state", "index", "model"]), entryPath, add);
    if (!isItemVariantState(variant.state)) add(`${entryPath}.state`, "enum", "Variant state is unsupported.");
    if (
      variant.index !== undefined &&
      (!Number.isInteger(variant.index) || Number(variant.index) < 0 || Number(variant.index) >= ITEM_VARIANT_LIMIT)
    )
      add(`${entryPath}.index`, "range", "Variant index is out of range.");
    if (typeof variant.model !== "string" || !/^[a-z0-9][a-z0-9_.-]{0,63}$/.test(variant.model))
      add(`${entryPath}.model`, "format", "Variant model binding id is invalid.");
  });
}

function presentationKey(value: unknown, path: string, add: AddIssue): void {
  if (typeof value !== "string" || !new RegExp(PRESENTATION_KEY_PATTERN).test(value))
    add(path, "key", "A bounded presentation key is required.");
}

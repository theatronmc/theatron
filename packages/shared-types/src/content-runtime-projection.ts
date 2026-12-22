import { itemPresentationComponents } from "./item-presentation";
import { itemVariantModelIds } from "./item-presentation-variants";
import { itemDefinitionDigest } from "./item-reference";
import { itemNameMiniMessage } from "./item-name-style";

import type { CapturedAuthoringResource } from "./authoring";
import {
  validateContentDefinitionV2,
  type ContentDefinitionDocument,
  type ContentDefinitionV2,
  type ContentPropertyValue,
  type NamespacedKey,
} from "./content-definition-v2";
import type { RecipeIngredient } from "./content-definition";
import {
  RESOURCE_PACK_EXACT_TARGETS,
  type ResourcePackExactTarget,
  type RuntimeContentItemBody,
  type RuntimeContentItemResource,
  type RuntimeRecipeIngredient,
  type RuntimeContentRecipe,
} from "./resource-pack-contract";
import { canonicalJson } from "./runtime-snapshot";
import { validateVanillaPolicyConfig } from "./vanilla-policy";
import { TOOL_CLASS_CAPABILITY, validateToolClassConfig } from "./tool-class";
import { retiredCapabilityIssue } from "./retired-capabilities";
import {
  BLOCK_PROFILE_CAPABILITY,
  blockProfileItemDrops,
  normalizeBlockProfileConfig,
  validateBlockProfileCoexistence,
  validateBlockProfileConfig,
} from "./block-profile";
import {
  FURNITURE_CAPABILITY,
  FURNITURE_PROFILE_VERSION,
  normalizeFurnitureCapabilityConfig,
  validateFurnitureCapability,
  validateFurnitureCoexistence,
} from "./furniture-profile";

/** Content advertises this only where PacketEvents is present; a resource with at least one bed requires it, so the publish
 * preflight refuses a bed item on a server that cannot show it. Furniture without beds is untouched. */
export const FURNITURE_BEDS_RUNTIME_CAPABILITY = "content:furniture-beds-v1";
import { itemBindingPlacedRoot, type ItemInteractionBinding } from "./item-interactions";
import { validateRuntimeContentItemResource, type ResourcePackContractIssue } from "./resource-pack-validation";
import { validateRecipeTargetReferences } from "./item-recipe-target";
import { canonicalShapedRecipeSignature } from "./guided-item-recipe";
import { compareCodeUnits } from "./code-unit-order";

const SHA256 = /^[a-f0-9]{64}$/;
const NAMESPACED_KEY = /^[a-z0-9][a-z0-9_.-]{0,31}:[a-z0-9][a-z0-9_./-]{0,95}$/;
const COMPILER_OWNED_COMPONENTS = new Set(["minecraft:custom_model_data", "minecraft:item_model"]);
const RUNTIME_COMPONENTS = new Set([
  "minecraft:max_stack_size",
  "minecraft:max_damage",
  "minecraft:damage",
  "minecraft:unbreakable",
  "minecraft:lore",
  "minecraft:rarity",
  "minecraft:enchantment_glint_override",
  "minecraft:food",
  "minecraft:consumable",
  "minecraft:use_remainder",
  "minecraft:use_cooldown",
  "minecraft:equippable",
  "minecraft:tool",
  "minecraft:attribute_modifiers",
  "minecraft:enchantments",
  "minecraft:enchantable",
  "minecraft:repairable",
  "minecraft:jukebox_playable",
  "minecraft:damage_resistant",
]);
// theatron:placeable is retired: it is refused as retired (retired-capabilities.ts), never published.
const RUNTIME_CAPABILITIES = new Set([
  "theatron:furniture",
  "theatron:backpack",
  "theatron:repair-action",
  "theatron:charges",
  "theatron:vanilla-policy",
  "theatron:soulbound",
  "theatron:equipped-effects",
  "theatron:smelting",
  "theatron:bedrock-breaking",
  TOOL_CLASS_CAPABILITY,
  BLOCK_PROFILE_CAPABILITY,
]);
/** Every Item capability the runtime contract accepts, sorted: what a target's catalog advertises for Items. */
export const RUNTIME_ITEM_CAPABILITIES: readonly string[] = Object.freeze(
  [...RUNTIME_CAPABILITIES].sort(compareCodeUnits),
);
/**
 * The configuration version the runtime contract accepts for an Item capability, which a catalog advertises beside its id:
 * furniture is its profile, version 2; every other capability is at version 1.
 */
/**
 * The runtime snapshot's copy of a pack content resource. Presentation Variants are resolved by
 * the client from the resource pack's selector tree (ADR-0138); the plugin's Content contract
 * does not know them and refuses the field, so they stay in the pack input only.
 */
export function runtimeContentItemResource<T extends { body: RuntimeContentItemBody }>(resource: T): T {
  if (resource.body.presentation.variants === undefined) return resource;
  const presentation = { ...resource.body.presentation };
  delete presentation.variants;
  return { ...resource, body: { ...resource.body, presentation } };
}

export function runtimeItemCapabilityVersion(id: string): number {
  return id === FURNITURE_CAPABILITY ? FURNITURE_PROFILE_VERSION : 1;
}

/** The bindings Content admits: those on a held Item, not on a placed block or furniture of it. */
function admissionBindings<T>(bindings: readonly T[] | undefined): T[] {
  return (bindings ?? []).filter((binding) => itemBindingPlacedRoot(binding) === undefined);
}
/** Blocks a bedrock-breaking tool may enable. Every entry is an explicit opt-in; nothing is enabled by default. */
const BEDROCK_BREAKING_MATERIALS = new Set(["minecraft:bedrock"]);
const WORLD_NAME = /^[A-Za-z0-9][A-Za-z0-9_./-]{0,63}$/;
const REGION_KEY = /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,127}$/;
const EQUIPPED_EFFECT_SLOTS = new Set(["main-hand", "off-hand", "head", "chest", "legs", "feet"]);
/** Oraxen's armor_effects read the four armor slots, so an Item naming no slots keeps them. */
const ARMOR_SLOTS = ["chest", "feet", "head", "legs"];
const EQUIPPED_EFFECT_FIELDS = new Set(["effect", "amplifier", "ambient", "particles", "icon"]);
const MAX_EQUIPPED_EFFECTS = 8;

export type ResourcePackRequirement = "none" | "optional" | "required";

export interface ContentPresentationAsset {
  ownerKey: string;
  bindingId: string;
  kind: "texture" | "model" | "equipment" | "animation";
  assetHash: string;
  slot?: string;
  /** The model binding a variant texture belongs to (ADR-0138); absent on base-model textures. */
  forModel?: string;
}

export interface NormalizedContentPublication {
  exactTarget: ResourcePackExactTarget;
  presentationInputHash: string;
  requirement: ResourcePackRequirement;
  resources: RuntimeContentItemResource[];
  assets: ContentPresentationAsset[];
  presentationKeys: string[];
}

export interface ContentTargetRegistries {
  registries: Partial<Record<NamespacedKey, readonly NamespacedKey[]>>;
  registryConstraints?: Partial<
    Record<NamespacedKey, Readonly<Record<NamespacedKey, { maxLevel?: number; maxDurability?: number }>>>
  >;
}

export type ContentPublicationResult =
  | { valid: true; value: NormalizedContentPublication; issues: [] }
  | { valid: false; issues: ResourcePackContractIssue[] };

interface PreparedItem {
  key: NamespacedKey;
  body: Omit<RuntimeContentItemBody, "presentationInputHash">;
  assets: ContentPresentationAsset[];
}

/** Pure producer boundary shared by Engine tests and worker input preparation. */
export async function normalizeContentPublication(
  captured: CapturedAuthoringResource[],
  exactTarget: ResourcePackExactTarget,
  targetRegistries?: ContentTargetRegistries,
): Promise<ContentPublicationResult> {
  const issues: ResourcePackContractIssue[] = [];
  if (!RESOURCE_PACK_EXACT_TARGETS.includes(exactTarget)) {
    return {
      valid: false,
      issues: [issue("exactTarget", "unsupported", "Exact target is unsupported.")],
    };
  }

  const prepared = captured
    .slice()
    .sort((left, right) => left.key.localeCompare(right.key))
    .map((resource, index) => prepareItem(resource, `items.${index}`, issues, targetRegistries))
    .filter((item): item is PreparedItem => item !== null);
  rejectDuplicateKeys(prepared, issues);
  rejectRecipeCycles(prepared, issues);
  rejectMissingRecipeIngredients(prepared, issues);
  rejectStatefulRecipeIngredients(prepared, issues);
  rejectDuplicateRecipes(prepared, issues);
  rejectMissingRemainders(prepared, issues);
  rejectRemainderCycles(prepared, issues);
  rejectMissingBlockDrops(prepared, issues);
  if (prepared.reduce((count, item) => count + (item.body.interactions?.length ?? 0), 0) > 128)
    issues.push(issue("items.interactions", "limit", "At most 128 Item interactions can be active on a server."));
  if (prepared.reduce((count, item) => count + item.body.recipes.length, 0) > 128)
    issues.push(issue("items.recipes", "limit", "At most 128 recipes can be active on a server."));
  if (issues.length > 0) return { valid: false, issues };

  const assets = prepared
    .flatMap((item) => item.assets)
    .sort(
      (left, right) => left.ownerKey.localeCompare(right.ownerKey) || left.bindingId.localeCompare(right.bindingId),
    );
  const presentationKeys = prepared.map((item) => item.body.presentation.key).sort(compareCodeUnits);
  const presentationInputHash = await sha256(
    canonicalJson({
      contractVersion: 1,
      exactTarget,
      items: prepared.map((item) => ({
        key: item.key,
        presentation: item.body.presentation,
        carrier: item.body.carrier,
        ...itemPresentationComponents(item.body.dataComponents),
        assets: item.assets.map((asset) => ({
          bindingId: asset.bindingId,
          kind: asset.kind,
          assetHash: asset.assetHash,
          ...(asset.slot ? { slot: asset.slot } : {}),
          ...(asset.forModel ? { forModel: asset.forModel } : {}),
        })),
      })),
      moduleContributions: [],
    }),
  );
  const resources = prepared.map((item) => ({
    key: item.key,
    kind: "theatron:content.item" as const,
    schemaVersion: 1 as const,
    body: { presentationInputHash, ...item.body },
    requiredCapabilities: [
      "content",
      "content:item-runtime-v1",
      ...(itemHasBeds(item.body.capabilities) ? [FURNITURE_BEDS_RUNTIME_CAPABILITY] : []),
    ],
    assetHashes: [...new Set(item.assets.map((asset) => asset.assetHash))].sort(compareCodeUnits),
  }));
  for (const [index, resource] of resources.entries()) {
    validateTargetRegistryReferences(resource.body.dataComponents, `items.${index}`, targetRegistries, issues);
    validateRecipeTargetReferences(resource.body.recipes, `items.${index}`, exactTarget, targetRegistries, issues);
    const validation = validateRuntimeContentItemResource(resource);
    if (!validation.valid) {
      issues.push(
        ...validation.issues.map((entry) => ({
          ...entry,
          path: `items.${index}.${entry.path}`,
        })),
      );
    }
  }
  if (issues.length > 0) return { valid: false, issues };
  return {
    valid: true,
    issues: [],
    value: {
      exactTarget,
      presentationInputHash,
      requirement: resources.length === 0 ? "none" : "optional",
      resources,
      assets,
      presentationKeys,
    },
  };
}

function validatedDefinition(
  resource: CapturedAuthoringResource,
  path: string,
  issues: ResourcePackContractIssue[],
): ContentDefinitionV2 | null {
  const document = resource.body as unknown as ContentDefinitionDocument;
  if (document.schemaVersion !== 2) {
    issues.push(issue(`${path}.schemaVersion`, "unsupported", "Content schema version is unsupported."));
    return null;
  }
  if (Array.isArray(document.mechanics) && document.mechanics.length > 0) {
    issues.push(
      issue(
        `${path}.mechanics`,
        "legacy-mechanics-unsupported",
        "Legacy mechanics cannot be published. Convert the mutable Item definition to canonical Item Extension programs and create a fresh publication; do not rewrite signed snapshots.",
      ),
    );
    return null;
  }
  const validation = validateContentDefinitionV2(document);
  if (!validation.valid) {
    issues.push(...validation.issues.map((entry) => issue(`${path}.${entry.path}`, entry.code, entry.message)));
    return null;
  }
  const normalized: ContentDefinitionV2 = document;
  if (!NAMESPACED_KEY.test(normalized.id) || normalized.id !== resource.key) {
    issues.push(issue(`${path}.id`, "identity", "Captured key and Content definition id must match."));
    return null;
  }
  return normalized;
}

type AssetScan = {
  path: string;
  textureCount: number;
  textureSlots: Set<string>;
  variantModels: Set<string>;
  modelSeen: boolean;
  issues: ResourcePackContractIssue[];
};
type SlotResolution = { slot: string | undefined } | null;

function resolveTextureSlot(
  asset: ContentDefinitionV2["assets"][number],
  index: number,
  scan: AssetScan,
): SlotResolution {
  const slot = asset.slot ?? (scan.textureCount === 1 ? "layer0" : undefined);
  if (!slot || !/^layer(?:\d|[12]\d|3[0-1])$/.test(slot)) {
    scan.issues.push(
      issue(
        `${scan.path}.assets.${index}.slot`,
        "target-capability-unsupported",
        "Texture slots must be unique layer0 through layer31; a lone texture defaults to layer0.",
      ),
    );
    return null;
  }
  const slotOwner = `${asset.forModel ?? ""}/${slot}`;
  if (scan.textureSlots.has(slotOwner)) {
    scan.issues.push(issue(`${scan.path}.assets.${index}.slot`, "duplicate", `Texture slot "${slot}" is duplicated.`));
    return null;
  }
  scan.textureSlots.add(slotOwner);
  return { slot };
}

function resolveModelSlot(
  asset: ContentDefinitionV2["assets"][number],
  index: number,
  scan: AssetScan,
): SlotResolution {
  const slot = asset.slot;
  if (slot) {
    scan.issues.push(
      issue(
        `${scan.path}.assets.${index}.slot`,
        "target-capability-unsupported",
        "Model assets do not accept a texture layer slot.",
      ),
    );
    return null;
  }
  // A variant model is one more model beside the base; the shared validator already bounds their number.
  if (!scan.variantModels.has(asset.id)) {
    if (scan.modelSeen) {
      scan.issues.push(
        issue(`${scan.path}.assets.${index}.kind`, "duplicate", "Only one model asset can be bound to an item."),
      );
      return null;
    }
    scan.modelSeen = true;
  }
  return { slot };
}

function presentationAssets(
  normalized: ContentDefinitionV2,
  path: string,
  issues: ResourcePackContractIssue[],
): ContentPresentationAsset[] {
  const assets: ContentPresentationAsset[] = [];
  const textureCount = normalized.assets.filter((asset) => asset.kind === "texture").length;
  // 32 textures is a per-model ceiling (ADR-0138 §4): the base model's and each variant model's own set.
  const texturesPerModel = new Map<string, number>();
  for (const asset of normalized.assets) {
    if (asset.kind !== "texture") continue;
    const owner = asset.forModel ?? "";
    texturesPerModel.set(owner, (texturesPerModel.get(owner) ?? 0) + 1);
  }
  if ([...texturesPerModel.values()].some((count) => count > 32)) {
    issues.push(issue(`${path}.assets`, "limit", "At most 32 item textures can be active on one model."));
  }
  // Slots are unique per model: the base model's textures and each variant model's own (ADR-0138).
  const scan: AssetScan = {
    path,
    textureCount,
    textureSlots: new Set<string>(),
    variantModels: itemVariantModelIds(normalized.presentation.variants),
    modelSeen: false,
    issues,
  };
  for (const [index, asset] of normalized.assets.entries()) {
    if (asset.kind !== "texture" && asset.kind !== "model") {
      issues.push(
        issue(
          `${path}.assets.${index}.kind`,
          "target-capability-unsupported",
          `Asset kind "${asset.kind}" is not supported by the selected resource-pack compiler.`,
        ),
      );
      continue;
    }
    const resolved =
      asset.kind === "texture" ? resolveTextureSlot(asset, index, scan) : resolveModelSlot(asset, index, scan);
    if (!resolved) continue;
    const { slot } = resolved;
    if (!asset.sha256 || !SHA256.test(asset.sha256)) {
      issues.push(
        issue(
          `${path}.assets.${index}.sha256`,
          "asset-hash-required",
          "Presentation assets must carry their immutable SHA-256 identity.",
        ),
      );
      continue;
    }
    assets.push({
      ownerKey: normalized.id,
      bindingId: asset.id,
      kind: asset.kind,
      assetHash: asset.sha256,
      ...(slot ? { slot } : {}),
      ...(asset.forModel ? { forModel: asset.forModel } : {}),
    });
  }
  return assets;
}

function validateDataComponentKeys(
  normalized: ContentDefinitionV2,
  resourceKey: string,
  path: string,
  issues: ResourcePackContractIssue[],
): void {
  for (const componentKey of Object.keys(normalized.dataComponents)) {
    if (!RUNTIME_COMPONENTS.has(componentKey) && !COMPILER_OWNED_COMPONENTS.has(componentKey)) {
      issues.push(
        issue(
          `${path}.dataComponents.${componentKey}`,
          "target-capability-unsupported",
          `Data component "${componentKey}" is not supported by ${resourceKey}'s runtime contract.`,
        ),
      );
    }
  }
}

type CapabilityCheckContext = {
  capability: ContentDefinitionV2["capabilities"][number];
  index: number;
  path: string;
  normalized: ContentDefinitionV2;
  targetRegistries: ContentTargetRegistries | undefined;
  issues: ResourcePackContractIssue[];
};

function checkRepairAction({ capability, index, path, normalized, targetRegistries, issues }: CapabilityCheckContext) {
  const bindingId = capability.config?.bindingId;
  // Only a held-Item binding is admitted, which is where a repair action is charged.
  const bound =
    typeof bindingId === "string" &&
    admissionBindings(normalized.interactions).some((binding) => binding.id === bindingId);
  if (!bound) {
    issues.push(
      issue(
        `${path}.capabilities.${index}.config.bindingId`,
        "reference",
        "Repair action must reference one of this item's own interaction bindings.",
      ),
    );
  }
  const materialKey = capability.config?.materialKey;
  if (typeof materialKey === "string") {
    const items = targetRegistry("minecraft:item", path, targetRegistries, issues);
    if (items && !items.has(materialKey)) {
      issues.push(
        issue(
          `${path}.capabilities.${index}.config.materialKey`,
          "target-registry-reference",
          `Repair material "${materialKey}" is absent from the selected target registry.`,
        ),
      );
    }
  }
}

function checkCharges({ capability, index, path, issues }: CapabilityCheckContext) {
  // Bounded here as well as in the plugin contract, for the same reason as backpack rows.
  const maximum = capability.config?.maximum;
  if (typeof maximum !== "number" || !Number.isInteger(maximum) || maximum < 1 || maximum > 1_000_000) {
    issues.push(
      issue(
        `${path}.capabilities.${index}.config.maximum`,
        "range",
        "Item charge maximum must be an integer between 1 and 1,000,000.",
      ),
    );
  }
  const exhaustion = capability.config?.exhaustion;
  if (exhaustion !== undefined && exhaustion !== "inert" && exhaustion !== "consume") {
    issues.push(
      issue(
        `${path}.capabilities.${index}.config.exhaustion`,
        "enum",
        "Item charge exhaustion must be inert or consume.",
      ),
    );
  }
}

function checkSoulbound({ capability, index, path, issues }: CapabilityCheckContext) {
  // Bounded where Oraxen is not: its factory advertises 0-100 while its runtime compares a
  // fraction, so an author writing 50 loses the item on every death.
  const loseChance = capability.config?.loseChance;
  if (
    loseChance !== undefined &&
    (typeof loseChance !== "number" || !Number.isFinite(loseChance) || loseChance < 0 || loseChance > 1)
  ) {
    issues.push(
      issue(
        `${path}.capabilities.${index}.config.loseChance`,
        "range",
        "Soulbound loss chance must be a probability between 0 and 1.",
      ),
    );
  }
}

function checkSmelting({ capability, index, path, issues }: CapabilityCheckContext) {
  // v1 has no configuration; the reference's play_sound is presentation, which is not required.
  for (const field of Object.keys(capability.config ?? {})) {
    issues.push(
      issue(
        `${path}.capabilities.${index}.config.${field}`,
        "unsupported",
        `Automatic smelting has no "${field}" field.`,
      ),
    );
  }
}

function checkEquippedEffects({ capability, index, path, targetRegistries, issues }: CapabilityCheckContext) {
  validateEquippedEffects(
    capability.config ?? {},
    `${path}.capabilities.${index}.config`,
    path,
    targetRegistries,
    issues,
  );
}

function checkBedrockBreaking({ capability, index, path, issues }: CapabilityCheckContext) {
  validateBedrockBreaking(capability.config ?? {}, `${path}.capabilities.${index}.config`, issues);
}

function checkBackpack({ capability, index, path, issues }: CapabilityCheckContext) {
  // Bounded here as well as in the plugin contract: validated in only one layer, an
  // out-of-range row count passes publication and fails every real activation.
  const rows = capability.config?.rows;
  if (typeof rows !== "number" || !Number.isInteger(rows) || rows < 1 || rows > 6) {
    issues.push(
      issue(
        `${path}.capabilities.${index}.config.rows`,
        "range",
        "Backpack capacity must be between 1 and 6 rows of nine slots.",
      ),
    );
  }
}

function checkVanillaPolicy({ capability, index, path, issues }: CapabilityCheckContext) {
  // The one validator authoring and the runtime contract also use, in its authored form.
  issues.push(
    ...validateVanillaPolicyConfig(capability.config ?? {}, `${path}.capabilities.${index}.config`, "authored"),
  );
}

function checkToolClass({ capability, index, path, issues }: CapabilityCheckContext) {
  // The one validator authoring and the runtime contract also use, in its authored form.
  issues.push(...validateToolClassConfig(capability.config ?? {}, `${path}.capabilities.${index}.config`, "authored"));
}

function checkBlockProfile({ capability, index, path, targetRegistries, issues }: CapabilityCheckContext) {
  // The shared validator, here with the exact target's block and item registries.
  const blocks = targetRegistries?.registries["minecraft:block"];
  const blockTags = targetRegistries?.registries["minecraft:block_tag"];
  const items = targetRegistries?.registries["minecraft:item"];
  const itemTags = targetRegistries?.registries["minecraft:item_tag"];
  issues.push(
    ...validateBlockProfileConfig(capability.config ?? {}, `${path}.capabilities.${index}.config`, "authored", {
      ...(blocks ? { blocks: new Set(blocks) } : {}),
      ...(blockTags ? { blockTags: new Set(blockTags) } : {}),
      ...(items ? { items: new Set(items) } : {}),
      ...(itemTags ? { itemTags: new Set(itemTags) } : {}),
    }),
  );
}

function checkFurniture({ capability, index, path, targetRegistries, issues }: CapabilityCheckContext) {
  // The shared validator, here with the exact target's block registries for the support filters.
  const blocks = targetRegistries?.registries["minecraft:block"];
  const blockTags = targetRegistries?.registries["minecraft:block_tag"];
  issues.push(
    ...validateFurnitureCapability(
      capability.version,
      capability.config ?? {},
      `${path}.capabilities.${index}.config`,
      `${path}.capabilities.${index}.version`,
      "authored",
      {
        ...(blocks ? { blocks: new Set(blocks) } : {}),
        ...(blockTags ? { blockTags: new Set(blockTags) } : {}),
      },
    ),
  );
}

const CAPABILITY_CHECKS = new Map<string, (context: CapabilityCheckContext) => void>([
  ["theatron:repair-action", checkRepairAction],
  ["theatron:charges", checkCharges],
  ["theatron:soulbound", checkSoulbound],
  ["theatron:smelting", checkSmelting],
  ["theatron:equipped-effects", checkEquippedEffects],
  ["theatron:bedrock-breaking", checkBedrockBreaking],
  ["theatron:backpack", checkBackpack],
  ["theatron:vanilla-policy", checkVanillaPolicy],
  [TOOL_CLASS_CAPABILITY, checkToolClass],
  [BLOCK_PROFILE_CAPABILITY, checkBlockProfile],
  [FURNITURE_CAPABILITY, checkFurniture],
]);

function validateCapabilities(
  normalized: ContentDefinitionV2,
  path: string,
  targetRegistries: ContentTargetRegistries | undefined,
  issues: ResourcePackContractIssue[],
): void {
  for (const [index, capability] of normalized.capabilities.entries()) {
    const retired = retiredCapabilityIssue(capability.id, `${path}.capabilities.${index}.id`);
    if (retired) {
      issues.push(issue(retired.path, retired.code, retired.message));
      continue;
    }
    if (!RUNTIME_CAPABILITIES.has(capability.id)) {
      issues.push(
        issue(
          `${path}.capabilities.${index}.id`,
          "target-capability-unsupported",
          `Capability "${capability.id}" is not supported by the selected plugin target.`,
        ),
      );
      continue;
    }
    CAPABILITY_CHECKS.get(capability.id)?.({ capability, index, path, normalized, targetRegistries, issues });
  }
}

function runtimeInteractions(admitted: ItemInteractionBinding[]) {
  return admitted.length
    ? {
        interactions: admitted.map((binding) => ({
          id: binding.id,
          ...(binding.permission !== undefined ? { permission: binding.permission } : {}),
          cooldownTicks: binding.cooldownTicks,
          consumeOne: binding.consumeOne,
        })),
      }
    : {};
}

function runtimePresentation(normalized: ContentDefinitionV2): RuntimeContentItemBody["presentation"] {
  return {
    key: presentationKey(normalized.id),
    name: itemNameMiniMessage(normalized.presentation.name, normalized.presentation.nameStyle),
    ...(normalized.presentation.lore ? { lore: normalized.presentation.lore } : {}),
    ...(normalized.presentation.variants?.length
      ? {
          variants: normalized.presentation.variants.map((variant) => ({
            state: variant.state,
            ...(variant.index !== undefined ? { index: variant.index } : {}),
            model: variant.model,
          })),
        }
      : {}),
  };
}

function runtimeItemBody(normalized: ContentDefinitionV2): Omit<RuntimeContentItemBody, "presentationInputHash"> {
  const [namespace = ""] = normalized.id.split(":", 1);
  const dataComponents = normalizeComponents(normalized.dataComponents, normalized.id);
  // Content admits held-Item bindings only; a binding on a placed block or furniture is a subscribed graph with no admission.
  const admitted = admissionBindings(normalized.interactions);
  return {
    definitionSha256: itemDefinitionDigest(normalized.id, normalized),
    ...runtimeInteractions(admitted),
    presentation: runtimePresentation(normalized),
    carrier: { material: normalizeMinecraftKey(normalized.carrier.material) },
    dataComponents,
    capabilities: normalized.capabilities.map((capability) => ({
      id: capability.id,
      version: capability.version,
      config: normalizeCapabilityConfig(capability.id, capability.config, capability.version),
    })),
    recipes: normalized.recipes.map((recipe) => normalizeRecipe(recipe, namespace)),
    mechanics: [],
    persistentData: (normalized.persistentData ?? []).map((entry) => ({
      key: entry.key,
      type: entry.type === "container" ? "string" : entry.type,
      value: entry.value,
    })),
  };
}

function prepareItem(
  resource: CapturedAuthoringResource,
  path: string,
  issues: ResourcePackContractIssue[],
  targetRegistries?: ContentTargetRegistries,
): PreparedItem | null {
  const issueCount = issues.length;
  const normalized = validatedDefinition(resource, path, issues);
  if (!normalized) return null;

  const assets = presentationAssets(normalized, path, issues);
  validateDataComponentKeys(normalized, resource.key, path, issues);
  validateToolCarrier(normalized, path, targetRegistries, issues);
  validateRepairableCarrier(normalized, path, targetRegistries, issues);
  validateCapabilities(normalized, path, targetRegistries, issues);
  issues.push(
    ...validateBlockProfileCoexistence(
      normalized.capabilities.map((capability) => capability.id),
      `${path}.capabilities`,
    ),
  );
  issues.push(
    ...validateFurnitureCoexistence(
      normalized.capabilities,
      normalized.dataComponents,
      normalized.persistentData,
      `${path}.capabilities`,
    ),
  );
  if (issues.length > issueCount) return null;

  return { key: normalized.id, body: runtimeItemBody(normalized), assets };
}

type RegistryScan = {
  path: string;
  registries: ContentTargetRegistries | undefined;
  issues: ResourcePackContractIssue[];
};
type RuntimeDataComponents = RuntimeContentItemBody["dataComponents"];

function registryReferenceIssue(path: string, message: string): ResourcePackContractIssue {
  return issue(path, "target-registry-reference", message);
}

function validateAttributeModifierReferences(components: RuntimeDataComponents, scan: RegistryScan): void {
  const { path, registries, issues } = scan;
  const attributes = components["minecraft:attribute_modifiers"];
  if (attributes?.type !== "list") return;
  const available = targetRegistry("minecraft:attribute", path, registries, issues);
  if (!available) return;
  attributes.value.forEach((raw, index) => {
    const attribute = asRecord(raw)?.attribute;
    if (typeof attribute === "string" && !available.has(attribute)) {
      issues.push(
        issue(
          `${path}.dataComponents.minecraft:attribute_modifiers.value.${index}.attribute`,
          "target-registry-reference",
          `Attribute "${attribute}" is absent from the selected target registry.`,
        ),
      );
    }
  });
}

function validateEnchantmentReferences(components: RuntimeDataComponents, scan: RegistryScan): void {
  const { path, registries, issues } = scan;
  const enchantments = components["minecraft:enchantments"];
  if (enchantments?.type !== "object") return;
  const available = targetRegistry("minecraft:enchantment", path, registries, issues);
  if (!available) return;
  for (const [enchantment, level] of Object.entries(enchantments.value)) {
    if (!available.has(enchantment)) {
      issues.push(
        issue(
          `${path}.dataComponents.minecraft:enchantments.value.${enchantment}`,
          "target-registry-reference",
          `Enchantment "${enchantment}" is absent from the selected target registry.`,
        ),
      );
      continue;
    }
    const maximum =
      registries?.registryConstraints?.["minecraft:enchantment"]?.[enchantment as NamespacedKey]?.maxLevel;
    if (maximum === undefined) {
      issues.push(
        issue(
          `${path}.dataComponents.minecraft:enchantments.value.${enchantment}`,
          "target-registry-constraint-unavailable",
          `Selected target did not report the maximum level for "${enchantment}".`,
        ),
      );
    } else if (typeof level === "number" && level > maximum) {
      issues.push(
        issue(
          `${path}.dataComponents.minecraft:enchantments.value.${enchantment}`,
          "target-registry-level",
          `Enchantment level exceeds the selected target maximum of ${maximum}.`,
        ),
      );
    }
  }
}

function validateConsumableEffectReferences(
  effect: Record<string, unknown>,
  effectIndex: number,
  registries: { mobEffects: Set<string> | null; sounds: Set<string> | null },
  scan: RegistryScan,
): void {
  const { path, issues } = scan;
  const { mobEffects, sounds } = registries;
  if (effect.type === "apply-status-effects" && Array.isArray(effect.effects) && mobEffects) {
    effect.effects.forEach((entry, index) => {
      const key = asRecord(entry)?.effect;
      if (typeof key === "string" && !mobEffects.has(key))
        issues.push(
          registryReferenceIssue(
            `${path}.dataComponents.minecraft:consumable.value.effects.${effectIndex}.effects.${index}.effect`,
            `Mob effect "${key}" is absent from the selected target registry.`,
          ),
        );
    });
  }
  if (effect.type === "remove-status-effects" && Array.isArray(effect.effects) && mobEffects) {
    effect.effects.forEach((key, index) => {
      if (typeof key === "string" && !mobEffects.has(key))
        issues.push(
          registryReferenceIssue(
            `${path}.dataComponents.minecraft:consumable.value.effects.${effectIndex}.effects.${index}`,
            `Mob effect "${key}" is absent from the selected target registry.`,
          ),
        );
    });
  }
  if (effect.type === "play-sound" && sounds && typeof effect.sound === "string" && !sounds.has(effect.sound)) {
    issues.push(
      registryReferenceIssue(
        `${path}.dataComponents.minecraft:consumable.value.effects.${effectIndex}.sound`,
        `Sound "${effect.sound}" is absent from the selected target registry.`,
      ),
    );
  }
}

function validateConsumableReferences(components: RuntimeDataComponents, scan: RegistryScan): void {
  const { path, registries, issues } = scan;
  const consumable = components["minecraft:consumable"];
  if (consumable?.type !== "object") return;
  const value = consumable.value;
  const effects = Array.isArray(value.effects) ? value.effects : [];
  const mobEffects = effects.some((raw) => {
    const type = asRecord(raw)?.type;
    return type === "apply-status-effects" || type === "remove-status-effects";
  })
    ? targetRegistry("minecraft:mob_effect", path, registries, issues)
    : null;
  const sounds =
    typeof value.sound === "string" || effects.some((raw) => asRecord(raw)?.type === "play-sound")
      ? targetRegistry("minecraft:sound_event", path, registries, issues)
      : null;
  if (sounds && typeof value.sound === "string" && !sounds.has(value.sound)) {
    issues.push(
      issue(
        `${path}.dataComponents.minecraft:consumable.value.sound`,
        "target-registry-reference",
        `Sound "${value.sound}" is absent from the selected target registry.`,
      ),
    );
  }
  effects.forEach((raw, effectIndex) => {
    const effect = asRecord(raw);
    if (!effect) return;
    validateConsumableEffectReferences(effect, effectIndex, { mobEffects, sounds }, scan);
  });
}

function toolRuleHasEntries(raw: unknown, key: string): boolean {
  const rule = asRecord(raw);
  const entries = rule?.[key];
  return Array.isArray(entries) && entries.length > 0;
}

function validateToolRuleReferences(
  rule: Record<string, unknown>,
  ruleIndex: number,
  registries: { blocks: Set<string> | null; tags: Set<string> | null },
  issues: ResourcePackContractIssue[],
  path: string,
): void {
  const { blocks, tags } = registries;
  if (Array.isArray(rule.blocks) && blocks)
    rule.blocks.forEach((block, blockIndex) => {
      if (typeof block === "string" && !blocks.has(block))
        issues.push(
          issue(
            `${path}.dataComponents.minecraft:tool.value.rules.${ruleIndex}.blocks.${blockIndex}`,
            "target-registry-reference",
            `Block "${block}" is absent from the selected target registry.`,
          ),
        );
    });
  if (Array.isArray(rule.tags) && tags)
    rule.tags.forEach((tag, tagIndex) => {
      if (typeof tag === "string" && !tags.has(tag))
        issues.push(
          issue(
            `${path}.dataComponents.minecraft:tool.value.rules.${ruleIndex}.tags.${tagIndex}`,
            "target-registry-reference",
            `Block tag "${tag}" is absent from the selected target registry.`,
          ),
        );
    });
}

function validateToolReferences(components: RuntimeDataComponents, scan: RegistryScan): void {
  const { path, registries, issues } = scan;
  const tool = components["minecraft:tool"];
  if (tool?.type !== "object" || !Array.isArray(tool.value.rules)) return;
  const hasBlocks = tool.value.rules.some((raw) => toolRuleHasEntries(raw, "blocks"));
  const hasTags = tool.value.rules.some((raw) => toolRuleHasEntries(raw, "tags"));
  const blocks = hasBlocks ? targetRegistry("minecraft:block", path, registries, issues) : null;
  const tags = hasTags ? targetRegistry("minecraft:block_tag", path, registries, issues) : null;
  tool.value.rules.forEach((raw, ruleIndex) => {
    const rule = asRecord(raw);
    if (!rule) return;
    validateToolRuleReferences(rule, ruleIndex, { blocks, tags }, issues, path);
  });
}

function validateRepairableReferences(components: RuntimeDataComponents, scan: RegistryScan): void {
  const { path, registries, issues } = scan;
  const repairable = components["minecraft:repairable"];
  if (repairable?.type !== "object" || !Array.isArray(repairable.value.materials)) return;
  const items = targetRegistry("minecraft:item", path, registries, issues);
  if (!items) return;
  repairable.value.materials.forEach((material, index) => {
    if (typeof material === "string" && !items.has(material))
      issues.push(
        issue(
          `${path}.dataComponents.minecraft:repairable.value.materials.${index}`,
          "target-registry-reference",
          `Repair material "${material}" is absent from the selected target registry.`,
        ),
      );
  });
}

function validateNamespacedKeyReferences(components: RuntimeDataComponents, scan: RegistryScan): void {
  const { path, registries, issues } = scan;
  const jukebox = components["minecraft:jukebox_playable"];
  if (jukebox?.type === "namespaced-key" && typeof jukebox.value === "string") {
    const songs = targetRegistry("minecraft:jukebox_song", path, registries, issues);
    if (songs && !songs.has(jukebox.value))
      issues.push(
        issue(
          `${path}.dataComponents.minecraft:jukebox_playable`,
          "target-registry-reference",
          `Jukebox song "${jukebox.value}" is absent from the selected target registry.`,
        ),
      );
  }
  const resistant = components["minecraft:damage_resistant"];
  if (resistant?.type === "namespaced-key" && typeof resistant.value === "string") {
    const tags = targetRegistry("minecraft:damage_type_tag", path, registries, issues);
    if (tags && !tags.has(resistant.value))
      issues.push(
        issue(
          `${path}.dataComponents.minecraft:damage_resistant`,
          "target-registry-reference",
          `Damage type tag "${resistant.value}" is absent from the selected target registry.`,
        ),
      );
  }
}

function validateTargetRegistryReferences(
  components: RuntimeContentItemBody["dataComponents"],
  path: string,
  registries: ContentTargetRegistries | undefined,
  issues: ResourcePackContractIssue[],
): void {
  const scan: RegistryScan = { path, registries, issues };
  validateAttributeModifierReferences(components, scan);
  validateEnchantmentReferences(components, scan);
  validateConsumableReferences(components, scan);
  validateToolReferences(components, scan);
  validateRepairableReferences(components, scan);
  validateNamespacedKeyReferences(components, scan);
}

function validateToolCarrier(
  definition: ContentDefinitionV2,
  path: string,
  registries: ContentTargetRegistries | undefined,
  issues: ResourcePackContractIssue[],
): void {
  const tool = definition.dataComponents["minecraft:tool"];
  if (tool?.type !== "object") return;
  const carrierPath = `${path}.carrier.material`;
  const materials = registries?.registries["minecraft:material"];
  if (!materials) {
    issues.push(
      issue(
        carrierPath,
        "target-registry-unavailable",
        "Selected target did not report minecraft:material registry values.",
      ),
    );
    return;
  }
  if (!materials.includes(definition.carrier.material)) {
    issues.push(
      issue(
        carrierPath,
        "target-registry-reference",
        `Carrier material "${definition.carrier.material}" is absent from the selected target registry.`,
      ),
    );
    return;
  }
  const material = registries?.registryConstraints?.["minecraft:material"]?.[definition.carrier.material];
  if (!material) {
    issues.push(
      issue(
        carrierPath,
        "target-registry-constraint-unavailable",
        `Selected target did not prove that carrier "${definition.carrier.material}" is an item material.`,
      ),
    );
    return;
  }
  const maxDamage = definition.dataComponents["minecraft:max_damage"];
  if (maxDamage?.type === "integer") return;
  if (material?.maxDurability === undefined) {
    issues.push(
      issue(
        carrierPath,
        "target-registry-constraint-unavailable",
        `Selected target did not report max durability for carrier "${definition.carrier.material}".`,
      ),
    );
  } else if (material.maxDurability <= 0) {
    issues.push(
      issue(
        `${path}.dataComponents.minecraft:tool`,
        "combination",
        "Tool requires a damageable carrier material or explicit max damage.",
      ),
    );
  }
}

function validateRepairableCarrier(
  definition: ContentDefinitionV2,
  path: string,
  registries: ContentTargetRegistries | undefined,
  issues: ResourcePackContractIssue[],
): void {
  const repairable = definition.dataComponents["minecraft:repairable"];
  if (repairable?.type !== "object") return;
  const carrierPath = `${path}.carrier.material`;
  const materials = registries?.registries["minecraft:material"];
  if (!materials) {
    issues.push(
      issue(
        carrierPath,
        "target-registry-unavailable",
        "Selected target did not report minecraft:material registry values.",
      ),
    );
    return;
  }
  if (!materials.includes(definition.carrier.material)) {
    issues.push(
      issue(
        carrierPath,
        "target-registry-reference",
        `Carrier material "${definition.carrier.material}" is absent from the selected target registry.`,
      ),
    );
    return;
  }
  const material = registries?.registryConstraints?.["minecraft:material"]?.[definition.carrier.material];
  if (!material) {
    issues.push(
      issue(
        carrierPath,
        "target-registry-constraint-unavailable",
        `Selected target did not prove that carrier "${definition.carrier.material}" is an item material.`,
      ),
    );
    return;
  }
  const maxDamage = definition.dataComponents["minecraft:max_damage"];
  if (maxDamage?.type === "integer") return;
  if (material?.maxDurability === undefined) {
    issues.push(
      issue(
        carrierPath,
        "target-registry-constraint-unavailable",
        `Selected target did not report max durability for carrier "${definition.carrier.material}".`,
      ),
    );
  } else if (material.maxDurability <= 0) {
    issues.push(
      issue(
        `${path}.dataComponents.minecraft:repairable`,
        "combination",
        "Repairable requires a damageable carrier material or explicit max damage.",
      ),
    );
  }
}

function rejectMissingRemainders(items: PreparedItem[], issues: ResourcePackContractIssue[]): void {
  const keys = new Set(items.map((item) => item.key));
  items.forEach((item, index) => {
    const remainder = item.body.dataComponents["minecraft:use_remainder"];
    if (remainder?.type === "namespaced-key" && !keys.has(remainder.value)) {
      issues.push(
        issue(
          `items.${index}.dataComponents.minecraft:use_remainder.value`,
          "dependency",
          `Use remainder "${remainder.value}" is not in the captured publication.`,
        ),
      );
    }
  });
}

/** A custom block drops only Items of its own publication: an Item outside it would have no Definition to create. */
function rejectMissingBlockDrops(items: PreparedItem[], issues: ResourcePackContractIssue[]): void {
  const keys = new Set<string>(items.map((item) => item.key));
  items.forEach((item, index) =>
    item.body.capabilities.forEach((capability, capabilityIndex) => {
      if (capability.id !== BLOCK_PROFILE_CAPABILITY) return;
      for (const drop of blockProfileItemDrops(capability.config)) {
        if (!keys.has(drop.item)) {
          issues.push(
            issue(
              `items.${index}.capabilities.${capabilityIndex}.config.${drop.path}`,
              "dependency",
              `Dropped Item "${drop.item}" is not in the captured publication.`,
            ),
          );
        }
      }
    }),
  );
}

function rejectRemainderCycles(items: PreparedItem[], issues: ResourcePackContractIssue[]): void {
  const graph = new Map(
    items.map((item) => {
      const remainder = item.body.dataComponents["minecraft:use_remainder"];
      return [item.key, remainder?.type === "namespaced-key" ? remainder.value : null] as const;
    }),
  );
  for (const start of graph.keys()) {
    const seen = new Set<string>();
    let current: NamespacedKey | null | undefined = start;
    while (current && graph.has(current)) {
      if (seen.has(current)) {
        issues.push(
          issue(
            `items.${start}.dataComponents.minecraft:use_remainder`,
            "cycle",
            "Use-remainder dependencies contain a cycle.",
          ),
        );
        return;
      }
      seen.add(current);
      current = graph.get(current);
    }
  }
}

/**
 * Refuses what normalization would otherwise drop or the plugin would refuse at activation: an unknown
 * field, a missing or foreign mob effect, one effect granted twice, an amplifier outside vanilla's
 * range, and a full set declared on a held slot.
 */
function validateEquippedEffects(
  config: Record<string, unknown>,
  configPath: string,
  itemPath: string,
  registries: ContentTargetRegistries | undefined,
  issues: ResourcePackContractIssue[],
): void {
  for (const field of Object.keys(config)) {
    if (field !== "effects" && field !== "slots" && field !== "fullSet") {
      issues.push(issue(`${configPath}.${field}`, "unsupported", `Equipped effects have no "${field}" field.`));
    }
  }
  const effects = config.effects;
  if (!Array.isArray(effects) || effects.length < 1 || effects.length > MAX_EQUIPPED_EFFECTS) {
    issues.push(issue(`${configPath}.effects`, "limit", "Equipped effects need between one and eight effects."));
  } else {
    const mobEffects = targetRegistry("minecraft:mob_effect", itemPath, registries, issues);
    const granted = new Set<string>();
    effects.forEach((raw, effectIndex) => {
      const effectPath = `${configPath}.effects.${effectIndex}`;
      const effect = asRecord(raw);
      if (!effect) {
        issues.push(issue(effectPath, "type", "An equipped effect must be an object."));
        return;
      }
      for (const field of Object.keys(effect)) {
        if (!EQUIPPED_EFFECT_FIELDS.has(field)) {
          issues.push(issue(`${effectPath}.${field}`, "unsupported", `An equipped effect has no "${field}" field.`));
        }
      }
      const key = effect.effect;
      if (typeof key !== "string" || !NAMESPACED_KEY.test(key)) {
        issues.push(issue(`${effectPath}.effect`, "type", "An equipped effect must name a namespaced mob effect."));
      } else {
        if (mobEffects && !mobEffects.has(key)) {
          issues.push(
            issue(
              `${effectPath}.effect`,
              "target-registry-reference",
              `Mob effect "${key}" is absent from the selected target registry.`,
            ),
          );
        }
        // Two grants of one type from one Item would have no defined winner.
        if (granted.has(key)) {
          issues.push(issue(`${effectPath}.effect`, "duplicate", `Mob effect "${key}" is granted twice.`));
        }
        granted.add(key);
      }
      const amplifier = effect.amplifier;
      if (
        amplifier !== undefined &&
        (typeof amplifier !== "number" || !Number.isInteger(amplifier) || amplifier < 0 || amplifier > 255)
      ) {
        issues.push(
          issue(`${effectPath}.amplifier`, "range", "Effect amplifier must be an integer between 0 and 255."),
        );
      }
      for (const flag of ["ambient", "particles", "icon"]) {
        if (effect[flag] !== undefined && typeof effect[flag] !== "boolean") {
          issues.push(issue(`${effectPath}.${flag}`, "type", `Effect "${flag}" must be an explicit boolean.`));
        }
      }
    });
  }
  const slots = config.slots;
  if (slots !== undefined) {
    if (!Array.isArray(slots) || slots.length === 0) {
      issues.push(issue(`${configPath}.slots`, "type", "Slots must be a non-empty array."));
    } else {
      for (const slot of slots) {
        if (typeof slot !== "string" || !EQUIPPED_EFFECT_SLOTS.has(slot)) {
          issues.push(issue(`${configPath}.slots`, "enum", `Unsupported slot "${String(slot)}".`));
        }
      }
    }
  }
  const fullSet = config.fullSet;
  if (fullSet !== undefined) {
    if (typeof fullSet !== "string" || !NAMESPACED_KEY.test(fullSet)) {
      issues.push(issue(`${configPath}.fullSet`, "type", "A full set must be a namespaced key."));
    } else if (Array.isArray(slots) && slots.some((slot) => !ARMOR_SLOTS.includes(slot as string))) {
      issues.push(issue(`${configPath}.slots`, "enum", "A full set is worn, so its slots must be armor slots."));
    }
  }
}

const BEDROCK_BREAKING_FIELDS = new Set([
  "materials",
  "breakTicks",
  "worlds",
  "regions",
  "floorLayers",
  "ceilingLayers",
  "dropChance",
  "toolDamage",
]);

/** The plugin's bounds for theatron:bedrock-breaking, so publication refuses what activation would. */
function validateBedrockBreaking(
  config: Record<string, unknown>,
  configPath: string,
  issues: ResourcePackContractIssue[],
): void {
  for (const field of Object.keys(config)) {
    if (!BEDROCK_BREAKING_FIELDS.has(field)) {
      issues.push(issue(`${configPath}.${field}`, "unsupported", `Bedrock breaking has no "${field}" field.`));
    }
  }
  // Nothing is enabled by default: the Item names every block it may break.
  const materials = config.materials;
  if (!Array.isArray(materials) || materials.length === 0) {
    issues.push(issue(`${configPath}.materials`, "type", "Bedrock breaking must name the blocks it enables."));
  } else {
    for (const material of materials) {
      if (typeof material !== "string" || !BEDROCK_BREAKING_MATERIALS.has(material)) {
        issues.push(
          issue(`${configPath}.materials`, "enum", `Unsupported bedrock-breaking block "${String(material)}".`),
        );
      }
    }
  }
  const integer = (field: string, min: number, max: number, required: boolean, message: string) => {
    const value = config[field];
    if (value === undefined && !required) return;
    if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
      issues.push(issue(`${configPath}.${field}`, "range", message));
    }
  };
  integer("breakTicks", 1, 1_200, true, "Bedrock break time must be an integer between 1 and 1,200 ticks.");
  integer("floorLayers", 0, 16, false, "Protected floor layers must be an integer between 0 and 16.");
  integer("ceilingLayers", 0, 16, false, "Protected ceiling layers must be an integer between 0 and 16.");
  integer("toolDamage", 0, 10_000, true, "Bedrock tool damage must be an integer between 0 and 10,000.");
  const names = (field: string, pattern: RegExp, required: boolean, label: string) => {
    const value = config[field];
    if (value === undefined && !required) return;
    if (!Array.isArray(value) || (required && value.length === 0) || new Set(value).size > 16) {
      issues.push(
        issue(
          `${configPath}.${field}`,
          "limit",
          `Bedrock breaking needs ${required ? "one to" : "at most"} sixteen ${label}s.`,
        ),
      );
      return;
    }
    value.forEach((entry, entryIndex) => {
      if (typeof entry !== "string" || !pattern.test(entry)) {
        issues.push(issue(`${configPath}.${field}.${entryIndex}`, "type", `Invalid ${label} "${String(entry)}".`));
      }
    });
  };
  names("worlds", WORLD_NAME, true, "world name");
  names("regions", REGION_KEY, false, "region key");
  const dropChance = config.dropChance;
  if (
    dropChance !== undefined &&
    (typeof dropChance !== "number" || !Number.isFinite(dropChance) || dropChance < 0 || dropChance > 1)
  ) {
    issues.push(
      issue(`${configPath}.dropChance`, "range", "Bedrock drop chance must be a probability between 0 and 1."),
    );
  }
}

function targetRegistry(
  key: NamespacedKey,
  path: string,
  registries: ContentTargetRegistries | undefined,
  issues: ResourcePackContractIssue[],
): Set<string> | null {
  const values = registries?.registries[key];
  if (!values) {
    issues.push(
      issue(
        `${path}.dataComponents`,
        "target-registry-unavailable",
        `Selected target did not report ${key} registry values.`,
      ),
    );
    return null;
  }
  return new Set(values);
}

function normalizeComponents(
  components: Record<NamespacedKey, ContentPropertyValue>,
  itemKey: string,
): RuntimeContentItemBody["dataComponents"] {
  const normalized: RuntimeContentItemBody["dataComponents"] = {};
  for (const [key, component] of Object.entries(components).sort(([left], [right]) => left.localeCompare(right))) {
    if (COMPILER_OWNED_COMPONENTS.has(key)) continue;
    if (key === "minecraft:attribute_modifiers" && component.type === "list") {
      normalized[key as NamespacedKey] = {
        type: "list",
        value: component.value.map((raw, index) => {
          const value = raw as Record<string, unknown>;
          const attribute = typeof value.attribute === "string" ? value.attribute : "";
          return {
            key: String(value.key ?? `${itemKey}/attribute_${index}`),
            attribute,
            amount: value.amount,
            operation: typeof value.operation === "string" ? value.operation.replaceAll("_", "-") : "",
            slot: typeof value.slot === "string" ? normalizeEquipmentSlot(value.slot) : "",
          };
        }),
      };
    } else if (key === "minecraft:equippable" && component.type === "object") {
      normalized[key as NamespacedKey] = {
        type: "object",
        value: {
          ...component.value,
          slot: typeof component.value.slot === "string" ? normalizeEquipmentSlot(component.value.slot) : "",
        },
      };
    } else if (component.type !== "decimal" && component.type !== "text" && component.type !== "color") {
      normalized[key as NamespacedKey] = component;
    }
  }
  return normalized;
}

function normalizeCapabilityConfig(
  id: string,
  config: Record<string, unknown>,
  version?: number,
): Record<string, unknown> {
  // Version 2 is the furniture profile, the only version validation lets through.
  if (id === FURNITURE_CAPABILITY) return normalizeFurnitureCapabilityConfig(version, config);
  if (id === "theatron:soulbound") {
    // Oraxen's lose_chance defaults to 0: a soulbound item survives every death unless its author
    // opts into a risk.
    return { loseChance: config.loseChance ?? 0 };
  }
  if (id === "theatron:smelting") return {};
  if (id === "theatron:charges") {
    // Inert keeps an exhausted item; consume removes it on its last charge, as the reference does.
    return { maximum: config.maximum, exhaustion: config.exhaustion ?? "inert" };
  }
  if (id === "theatron:equipped-effects") {
    // Every default is published so the plugin never invents one: Oraxen's amplifier 0, ambient off,
    // particles and icon on, and its four armor slots. Effects and slots are sets, so both are sorted.
    const effects = (config.effects as Array<Record<string, unknown>>)
      .map((effect) => ({
        effect: effect.effect as string,
        amplifier: effect.amplifier ?? 0,
        ambient: effect.ambient ?? false,
        particles: effect.particles ?? true,
        icon: effect.icon ?? true,
      }))
      .sort((left, right) => (left.effect < right.effect ? -1 : left.effect > right.effect ? 1 : 0));
    return {
      effects,
      slots: Array.isArray(config.slots)
        ? [...new Set(config.slots as string[])].sort(compareCodeUnits)
        : [...ARMOR_SLOTS],
      ...(config.fullSet !== undefined ? { fullSet: config.fullSet } : {}),
    };
  }
  if (id === "theatron:bedrock-breaking") {
    // Every default is published so the plugin never invents one. The blocks, the break time, the worlds and
    // the tool cost have no default: nothing breaks bedrock unless its Item says so. No regions means anywhere
    // in those worlds; the world's lowest layer stays protected and the nether roof breakable, as the
    // reference does with its first-layer protection on; nothing drops. The lists are sets, so sorted.
    const set = (value: unknown) =>
      Array.isArray(value) ? [...new Set(value as string[])].sort(compareCodeUnits) : [];
    return {
      materials: set(config.materials),
      breakTicks: config.breakTicks,
      worlds: set(config.worlds),
      regions: set(config.regions),
      floorLayers: config.floorLayers ?? 1,
      ceilingLayers: config.ceilingLayers ?? 0,
      dropChance: config.dropChance ?? 0,
      toolDamage: config.toolDamage,
    };
  }
  if (id === "theatron:vanilla-policy") {
    // Defaults reproduce Oraxen's M.misc exactly, and every default is the behaviour the item
    // already had: substitution and every denial (the world and equipment trio included)
    // are off, breaking from cactus stays on. Every field must be listed here — this returns a
    // fresh object, so an omitted field is silently dropped from the projection rather than defaulted.
    return {
      allowInVanillaRecipes: config.allowInVanillaRecipes ?? false,
      preventRenaming: config.preventRenaming ?? false,
      disableVanillaInteractions: config.disableVanillaInteractions ?? false,
      breaksFromCactus: config.breaksFromCactus ?? true,
      canStripLogs: config.canStripLogs ?? false,
      compostable: config.compostable ?? false,
      piglinsIgnoreWhenEquipped: config.piglinsIgnoreWhenEquipped ?? false,
      deniedTransformations: Array.isArray(config.deniedTransformations)
        ? [...new Set(config.deniedTransformations as string[])].sort(compareCodeUnits)
        : [],
    };
  }
  if (id === TOOL_CLASS_CAPABILITY) {
    // No default: a class the Creator did not name is a capability that publishes nothing.
    return { classKey: config.classKey };
  }
  if (id === BLOCK_PROFILE_CAPABILITY) return normalizeBlockProfileConfig(config);
  return config;
}

function normalizeRecipe(recipe: ContentDefinitionV2["recipes"][number], namespace: string): RuntimeContentRecipe {
  const common = {
    key: normalizeKey(recipe.id, namespace),
    resultAmount: recipe.resultAmount ?? 1,
    ...(recipe.permission !== undefined ? { permission: recipe.permission } : {}),
  };
  if (recipe.type === "shaped") {
    const shape = trimShapeBorders(recipe.shape);
    const used = new Set(
      shape
        .join("")
        .split("")
        .filter((symbol) => symbol !== " "),
    );
    return {
      ...common,
      type: "shaped",
      shape,
      ingredients: Object.fromEntries(
        Object.entries(recipe.ingredients)
          .filter(([symbol]) => used.has(symbol))
          .sort(([left], [right]) => left.localeCompare(right))
          .map(([symbol, ingredient]) => [symbol, normalizeIngredient(ingredient, namespace)]),
      ),
    };
  }
  if (recipe.type === "shapeless")
    return {
      ...common,
      type: "shapeless",
      ingredients: mergeShapelessIngredients(recipe.ingredients, namespace),
    };
  if (recipe.type === "stonecutting")
    return {
      ...common,
      type: "stonecutting",
      ingredient: normalizeIngredient(recipe.ingredient, namespace),
    };
  return {
    ...common,
    type: "cooking",
    station: recipe.station,
    ingredient: normalizeIngredient(recipe.ingredient, namespace),
    experience: recipe.experience ?? 0,
    cookingTime: recipe.cookingTime ?? 200,
  };
}

/**
 * Drops fully blank outer rows and columns so two spellings of one grid — a 1x1 recipe
 * authored inside a padded 3x3 and the same recipe authored bare — produce one pattern.
 */
function trimShapeBorders(shape: string[]): string[] {
  let firstRow = 0;
  let lastRow = shape.length - 1;
  while (firstRow <= lastRow && (shape[firstRow] ?? "").trim().length === 0) firstRow += 1;
  while (lastRow >= firstRow && (shape[lastRow] ?? "").trim().length === 0) lastRow -= 1;
  const rows = shape.slice(firstRow, lastRow + 1);
  if (rows.length === 0) return shape;
  const width = Math.max(...rows.map((row) => row.length));
  const padded = rows.map((row) => row.padEnd(width, " "));
  let first = 0;
  let last = width - 1;
  while (first <= last && padded.every((row) => row[first] === " ")) first += 1;
  while (last >= first && padded.every((row) => row[last] === " ")) last -= 1;
  return padded.map((row) => row.slice(first, last + 1));
}

/**
 * A shapeless recipe is a multiset over one 3x3 grid, so equal ingredients collapse into a
 * single counted entry and entries are ordered canonically. Authoring order carries no meaning.
 */
function mergeShapelessIngredients(
  ingredients: Array<RecipeIngredient & { amount?: number }>,
  namespace: string,
): RuntimeRecipeIngredient[] {
  const merged = new Map<string, { ingredient: RuntimeRecipeIngredient; amount: number }>();
  for (const entry of ingredients) {
    const ingredient = normalizeIngredient(entry, namespace);
    const signature = ingredientSignature(ingredient);
    const existing = merged.get(signature);
    const amount = entry.amount ?? 1;
    if (existing) existing.amount += amount;
    else merged.set(signature, { ingredient, amount });
  }
  return [...merged.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([, { ingredient, amount }]) => ({
      ...ingredient,
      ...(amount > 1 ? { amount } : {}),
    }));
}

function normalizeIngredient(ingredient: RecipeIngredient, namespace: string): RuntimeRecipeIngredient {
  if (ingredient.type === "content")
    return {
      type: "content",
      contentKey: normalizeKey(String(ingredient.contentId), namespace),
    };
  if (ingredient.type === "tag") return { type: "tag", tag: normalizeMinecraftKey(String(ingredient.tag)) };
  return {
    type: "material",
    material: normalizeMinecraftKey(String(ingredient.material)),
  };
}

/** What the server will actually match on, once a content ingredient widens to its carrier. */
function effectiveSignature(ingredient: RuntimeRecipeIngredient, carriers: Map<string, string>): string {
  if (ingredient.type === "content") {
    const carrier = carriers.get(ingredient.contentKey);
    return carrier === undefined ? `content:${ingredient.contentKey}` : `material:${carrier}`;
  }
  return ingredientSignature(ingredient);
}

function ingredientSignature(ingredient: RuntimeRecipeIngredient): string {
  if (ingredient.type === "content") return `content:${ingredient.contentKey}`;
  if (ingredient.type === "tag") return `tag:${ingredient.tag}`;
  return `material:${ingredient.material}`;
}

function rejectDuplicateKeys(items: PreparedItem[], issues: ResourcePackContractIssue[]): void {
  const seen = new Set<string>();
  for (const item of items) {
    if (seen.has(item.key)) issues.push(issue(`items.${item.key}`, "duplicate", "Content item key is duplicated."));
    seen.add(item.key);
  }
}

/** Every content ingredient must resolve inside the same publication, mirroring use remainders. */
function rejectMissingRecipeIngredients(items: PreparedItem[], issues: ResourcePackContractIssue[]): void {
  const keys = new Set(items.map((item) => item.key));
  for (const item of items) {
    for (const recipe of item.body.recipes) {
      for (const ingredient of recipeIngredients(recipe)) {
        if (ingredient.type === "content" && !keys.has(ingredient.contentKey)) {
          issues.push(
            issue(
              `items.${item.key}.recipes.${recipe.key}`,
              "dependency",
              `Recipe ingredient "${ingredient.contentKey}" is not in the captured publication.`,
            ),
          );
        }
      }
    }
  }
}

/**
 * An item carrying per-instance state cannot be an ingredient in this release: consuming one
 * would silently destroy the state, and its grant-time identity defeats exact-stack matching.
 */
function rejectStatefulRecipeIngredients(items: PreparedItem[], issues: ResourcePackContractIssue[]): void {
  const stateful = statefulKeys(items);
  if (stateful.size === 0) return;
  for (const item of items) {
    for (const recipe of item.body.recipes) {
      for (const ingredient of recipeIngredients(recipe)) {
        if (ingredient.type === "content" && stateful.has(ingredient.contentKey)) {
          issues.push(
            issue(
              `items.${item.key}.recipes.${recipe.key}`,
              "stateful-ingredient",
              `Recipe ingredient "${ingredient.contentKey}" carries individual state and cannot be consumed by a recipe.`,
            ),
          );
        }
      }
    }
  }
}

/** Whether the Item's own furniture profile (if any) has at least one bed. */
function itemHasBeds(capabilities: Array<{ id: string; config: Record<string, unknown> }>): boolean {
  const furniture = capabilities.find((capability) => capability.id === FURNITURE_CAPABILITY);
  const beds = furniture?.config.beds;
  return Array.isArray(beds) && beds.length > 0;
}

function isStatefulItem(item: PreparedItem): boolean {
  const components = item.body.dataComponents;
  return (
    item.body.persistentData.some((entry) => entry.key === "theatron:item_instance") ||
    item.body.capabilities.some((capability) => capability.id === "theatron:charges") ||
    components["minecraft:max_damage"] !== undefined ||
    components["minecraft:damage"] !== undefined
  );
}

/**
 * State is inherited through a use remainder. The remainder stack is built into the parent's own
 * component, so a parent whose remainder allocates per-instance identity is itself non-deterministic
 * even though it declares nothing — which would defeat ingredient matching just as directly.
 */
function statefulKeys(items: PreparedItem[]): Set<string> {
  const byKey = new Map(items.map((item) => [item.key as string, item]));
  const stateful = new Set(items.filter(isStatefulItem).map((item) => item.key as string));
  let growing = true;
  while (growing) {
    growing = false;
    for (const item of items) {
      if (stateful.has(item.key)) continue;
      const remainder = item.body.dataComponents["minecraft:use_remainder"];
      if (remainder?.type !== "namespaced-key") continue;
      if (!byKey.has(remainder.value) || !stateful.has(remainder.value)) continue;
      stateful.add(item.key);
      growing = true;
    }
  }
  return stateful;
}

/**
 * Two owned recipes may not share a key, nor an equivalent pattern: a duplicate pattern makes
 * which output a player receives depend on registration order rather than on what they built.
 */
function rejectDuplicateRecipes(items: PreparedItem[], issues: ResourcePackContractIssue[]): void {
  const keys = new Set<string>();
  const patterns = new Map<string, string>();
  // A content ingredient is registered to the server as its carrier material, so two recipes that
  // differ only by which custom item sits in a cell collapse into one grid the server can offer.
  // Comparing declared identities alone would let the second recipe publish and never be craftable.
  const carriers = new Map(items.map((item) => [item.key as string, item.body.carrier.material as string]));
  for (const item of items) {
    for (const recipe of item.body.recipes) {
      if (keys.has(recipe.key)) {
        issues.push(issue(`items.${item.key}.recipes.${recipe.key}`, "duplicate", "Recipe key is duplicated."));
      }
      keys.add(recipe.key);
      const pattern = recipePattern(recipe, carriers);
      const owner = patterns.get(pattern);
      if (owner !== undefined) {
        issues.push(
          issue(
            `items.${item.key}.recipes.${recipe.key}`,
            "duplicate-pattern",
            `Recipe pattern is already claimed by "${owner}".`,
          ),
        );
      } else patterns.set(pattern, recipe.key);
    }
  }
}

/** Symbol-independent: the grid is compared by the ingredient in each cell, not by its letter. */
function recipePattern(recipe: RuntimeContentRecipe, carriers: Map<string, string>): string {
  if (recipe.type === "shaped") {
    return canonicalShapedRecipeSignature(recipe.shape, (symbol) => {
      const ingredient = recipe.ingredients[symbol];
      return ingredient ? effectiveSignature(ingredient, carriers) : undefined;
    });
  }
  if (recipe.type === "shapeless") {
    const entries = recipe.ingredients
      .map((ingredient) => `${effectiveSignature(ingredient, carriers)}x${ingredient.amount ?? 1}`)
      .sort(compareCodeUnits);
    return `shapeless|${entries.join(",")}`;
  }
  if (recipe.type === "stonecutting") {
    return `stonecutting|${effectiveSignature(recipe.ingredient, carriers)}`;
  }
  return `cooking|${recipe.station}|${effectiveSignature(recipe.ingredient, carriers)}`;
}

function recipeIngredients(recipe: RuntimeContentRecipe): RuntimeRecipeIngredient[] {
  if (recipe.type === "shaped") return Object.values(recipe.ingredients);
  if (recipe.type === "shapeless") return recipe.ingredients;
  return [recipe.ingredient];
}

function rejectRecipeCycles(items: PreparedItem[], issues: ResourcePackContractIssue[]): void {
  const graph = new Map<string, Set<string>>(
    items.map((item) => [
      item.key,
      new Set(
        item.body.recipes.flatMap((recipe) =>
          recipeIngredients(recipe)
            .filter((ingredient) => ingredient.type === "content")
            .map((ingredient) => ingredient.contentKey),
        ),
      ),
    ]),
  );
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const visit = (key: string): boolean => {
    if (visiting.has(key)) return true;
    if (visited.has(key)) return false;
    visiting.add(key);
    for (const dependency of graph.get(key) ?? []) if (graph.has(dependency) && visit(dependency)) return true;
    visiting.delete(key);
    visited.add(key);
    return false;
  };
  for (const key of graph.keys()) {
    if (visit(key)) {
      issues.push(issue(`items.${key}.recipes`, "cycle", "Content recipe dependencies contain a cycle."));
      return;
    }
  }
}

function presentationKey(itemKey: NamespacedKey): NamespacedKey {
  const [namespace, path] = itemKey.split(":", 2);
  return `${namespace}:item/${path}` as NamespacedKey;
}

function normalizeMinecraftKey(value: string): NamespacedKey {
  return (value.includes(":") ? value.toLowerCase() : `minecraft:${value.toLowerCase()}`) as NamespacedKey;
}

function normalizeKey(value: string, namespace: string): NamespacedKey {
  return (value.includes(":") ? value : `${namespace}:${value}`) as NamespacedKey;
}

function normalizeEquipmentSlot(value: string): string {
  return (
    (
      {
        mainhand: "main-hand",
        main_hand: "main-hand",
        offhand: "off-hand",
        off_hand: "off-hand",
        helmet: "head",
        torso: "chest",
        boots: "feet",
      } as Record<string, string>
    )[value] ?? value
  );
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function issue(path: string, code: string, message: string): ResourcePackContractIssue {
  return { path, code, message };
}

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

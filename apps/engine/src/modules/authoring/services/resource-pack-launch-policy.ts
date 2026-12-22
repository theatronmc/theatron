import {
  ITEM_PRESENTATION_LIMITS,
  ITEM_VARIANT_LIMIT,
  targetItemMaterial,
  type ContentTargetRegistries,
  type ResourcePackExactTarget,
  itemVariantModelIds,
  RESOURCE_PACK_LIMITS,
  type CapturedHudDefinition,
  type ModulePackContributionIdentity,
  type PublishCaptureCandidate,
  type ResourcePackContractIssue,
} from "@apeyron-engineering/shared-types";

const BODY_FIELDS = new Set([
  "schemaVersion",
  "id",
  "preset",
  "presentation",
  "carrier",
  "dataComponents",
  "assets",
  "capabilities",
  "recipes",
  "mechanics",
  "persistentData",
  "tags",
  "extensions",
  "interactions",
]);

export function validateResourcePackLaunchShape(input: {
  candidate: PublishCaptureCandidate;
  exactTarget: ResourcePackExactTarget;
  targetRegistries?: ContentTargetRegistries;
  hudDefinitions?: CapturedHudDefinition[];
  moduleContributions?: ModulePackContributionIdentity[];
}): ResourcePackContractIssue[] {
  const issues: ResourcePackContractIssue[] = [];
  const add = (path: string, code: string, message: string) => {
    if (issues.length < RESOURCE_PACK_LIMITS.diagnostics)
      issues.push({ path: path.slice(0, RESOURCE_PACK_LIMITS.diagnosticCharacters), code, message });
  };
  // HUD packs and module pack contributions are not gameplay Items: their MVP sequencing stands.
  if (input.hudDefinitions?.length) add("hudDefinitions", "mvp-hud-deferred", "HUD packs remain deferred.");
  if (input.moduleContributions?.length)
    add("moduleContributions", "mvp-contributions-deferred", "Module pack contributions remain deferred.");
  const items = input.candidate.composition.items ?? [];
  const isItem = targetItemMaterial(input.exactTarget, input.targetRegistries);
  if (items.length > ITEM_PRESENTATION_LIMITS.items) {
    add("items", "item-count", `At most ${ITEM_PRESENTATION_LIMITS.items} custom items can be assigned to one pack.`);
    return issues;
  }
  for (const [index, item] of items.entries()) {
    validateItemShape(item, `items.${index}`, input.exactTarget, isItem, add);
  }
  return issues;
}

type AddIssue = (path: string, code: string, message: string) => void;
type LaunchItem = NonNullable<PublishCaptureCandidate["composition"]["items"]>[number];

function validateItemShape(
  item: LaunchItem,
  path: string,
  exactTarget: ResourcePackExactTarget,
  isItem: (material: string) => boolean,
  add: AddIssue,
): void {
  const body = item.body;
  validateItemHeader(item, path, add);
  for (const key of Object.keys(body))
    if (!BODY_FIELDS.has(key)) add(`${path}.body.${key}`, "item-field", "Unknown item field.");
  validateUnsupportedItemFields(body, path, add);
  const components = record(body.dataComponents) ? body.dataComponents : {};
  validateDataComponents(components, path, add);
  const presentation = record(body.presentation) ? body.presentation : {};
  validatePresentation(presentation, components, path, add);
  validateCarrier(body, path, exactTarget, isItem, add);
  validateItemAssets(body, presentation, path, add);
}

function validateItemHeader(item: LaunchItem, path: string, add: AddIssue): void {
  const body = item.body;
  if (item.kind !== "item") add(`${path}.kind`, "mvp-item-only", "Only custom item resources are supported.");
  if (item.schemaVersion !== 2 || body.schemaVersion !== 2)
    add(`${path}.schemaVersion`, "mvp-schema", "Current authoring schema 2 is required.");
  if (body.preset !== "item") add(`${path}.body.preset`, "mvp-preset", "Only the basic item preset is supported.");
  if (item.key.split(/[:/]/).some((part) => !part || part === "." || part === ".."))
    add(`${path}.key`, "item-path", "Resource Key paths must contain no empty or relative segments.");
}

// Capabilities, recipes and persistent data publish through the shared Item validators, which also refuse
// legacy mechanics with their own code. Tags and extensions reach no runtime contract, so publishing them
// would drop authored data silently: they stay refused.
function validateUnsupportedItemFields(body: LaunchItem["body"], path: string, add: AddIssue): void {
  if (Array.isArray(body.tags) && body.tags.length)
    add(`${path}.body.tags`, "item-tags-unsupported", "No runtime contract carries Item tags; remove them to publish.");
  if (record(body.extensions) && Object.keys(body.extensions).length)
    add(
      `${path}.body.extensions`,
      "item-extensions-unsupported",
      "No runtime contract carries Item extensions; remove them to publish.",
    );
}

function validateDataComponents(components: Record<string, unknown>, path: string, add: AddIssue): void {
  for (const [key, value] of Object.entries(components)) {
    const componentPath = `${path}.body.dataComponents.${key}`;
    if (!record(value) || Object.keys(value).some((field) => field !== "type" && field !== "value")) {
      add(componentPath, "item-component", "Unsupported component fields.");
      continue;
    }
    if (
      key === "minecraft:rarity" &&
      (value.type !== "namespaced-key" ||
        !["minecraft:common", "minecraft:uncommon", "minecraft:rare", "minecraft:epic"].includes(String(value.value)))
    )
      add(componentPath, "item-rarity", "Rarity must be common, uncommon, rare or epic.");
    if (
      key === "minecraft:enchantment_glint_override" &&
      (value.type !== "boolean" || typeof value.value !== "boolean")
    )
      add(componentPath, "item-glint", "Glint must be a boolean.");
    if (key === "minecraft:lore" && (value.type !== "rich-text" || !validLore(value.value)))
      add(componentPath, "item-lore-limit", "Lore accepts at most eight lines of 256 characters.");
  }
}

function validatePresentation(
  presentation: Record<string, unknown>,
  components: Record<string, unknown>,
  path: string,
  add: AddIssue,
): void {
  for (const key of Object.keys(presentation))
    if (!["name", "nameStyle", "description", "lore", "textureAssetId", "modelAssetId", "variants"].includes(key))
      add(`${path}.body.presentation.${key}`, "item-field", "Unknown presentation field.");
  if (presentation.lore !== undefined && !validLore(presentation.lore))
    add(`${path}.body.presentation.lore`, "item-lore-limit", "Lore accepts at most eight lines of 256 characters.");
  if (presentation.lore !== undefined && components["minecraft:lore"] !== undefined)
    add(
      `${path}.body.presentation.lore`,
      "item-lore-authority",
      "Use presentation lore or the lore component, never both.",
    );
}

function validateCarrier(
  body: LaunchItem["body"],
  path: string,
  exactTarget: ResourcePackExactTarget,
  isItem: (material: string) => boolean,
  add: AddIssue,
): void {
  if (record(body.carrier) && Object.keys(body.carrier).some((key) => key !== "material"))
    add(`${path}.body.carrier`, "item-field", "Only carrier material is supported.");
  if (!record(body.carrier) || typeof body.carrier.material !== "string" || !isItem(body.carrier.material))
    add(`${path}.body.carrier.material`, "item-material", `Base material must be an inventory item on ${exactTarget}.`);
}

function validateItemAssets(
  body: LaunchItem["body"],
  presentation: Record<string, unknown>,
  path: string,
  add: AddIssue,
): void {
  // Presentation Variants (ADR-0138): the list is bounded here; its rules are the shared validator's.
  if (
    presentation.variants !== undefined &&
    (!Array.isArray(presentation.variants) || presentation.variants.length > ITEM_VARIANT_LIMIT)
  )
    add(
      `${path}.body.presentation.variants`,
      "item-variant-limit",
      `An item declares at most ${ITEM_VARIANT_LIMIT} presentation variants.`,
    );
  const variantModels = itemVariantModelIds(Array.isArray(presentation.variants) ? presentation.variants : undefined);
  const assets = Array.isArray(body.assets) ? body.assets : [];
  const textures = assets.filter((asset) => record(asset) && asset.kind === "texture");
  const models = assets.filter((asset) => record(asset) && asset.kind === "model");
  const slotsByModel = textureSlotsByModel(textures);
  const baseModels = models.filter((asset) => record(asset) && !variantModels.has(String(asset.id)));
  if (
    !sequential(slotsByModel.get("") ?? []) ||
    [...slotsByModel.entries()].some(
      ([owner, slots]) => owner !== "" && (!variantModels.has(owner) || !sequential(slots)),
    ) ||
    baseModels.length > 1 ||
    models.length !== baseModels.length + variantModels.size ||
    assets.length !== textures.length + models.length
  )
    add(
      `${path}.body.assets`,
      "item-texture-mapping",
      "Each item requires one to 32 sequential texture slots and at most one supported model, per variant model as well.",
    );
  for (const [assetIndex, asset] of assets.entries())
    if (
      record(asset) &&
      Object.keys(asset).some(
        (key) => !["id", "kind", "assetId", "sha256", "slot", "sourceRef", "forModel"].includes(key),
      )
    )
      add(`${path}.body.assets.${assetIndex}`, "item-field", "Unknown asset binding field.");
}

// Slots run layer0… per model: the base model's textures and each variant model's own set.
function textureSlotsByModel(textures: unknown[]): Map<string, unknown[]> {
  const slotsByModel = new Map<string, unknown[]>();
  for (const asset of textures) {
    const owner = record(asset) && typeof asset.forModel === "string" ? asset.forModel : "";
    slotsByModel.set(owner, [...(slotsByModel.get(owner) ?? []), record(asset) ? asset.slot : undefined]);
  }
  return slotsByModel;
}

function sequential(slots: unknown[]): boolean {
  return slots.length >= 1 && slots.length <= 32 && slots.every((slot, index) => slot === `layer${index}`);
}

function validLore(value: unknown): boolean {
  return (
    Array.isArray(value) && value.length <= 8 && value.every((line) => typeof line === "string" && line.length <= 256)
  );
}
function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

import type {
  ContentAssetBindingV2,
  ContentCapabilityV2,
  ContentDefinitionV2,
  ContentPersistentEntry,
  ContentPropertyValue,
  NamespacedKey,
} from "../content-definition-v2";
import type { ContentRecipe, RecipeIngredient } from "../content-definition";
import { isItemMaterial } from "../item-materials";
import { ITEM_PRESENTATION_LIMITS, inspectItemModelTextures, normalizeItemModel } from "../item-presentation";
import { materializeItemMechanicPresets, type ItemMechanicPreset } from "../item-mechanic-presets";
import { itemBindingPlacedRoot, type ItemInteractionBinding } from "../item-interactions";
import { resolveBundleAsset, sha256Hex, type BundleIndex } from "./bundle";
import { detectExternalItemDialect } from "./detect";
import { isRecord, type ExternalItemDialect, type ExternalItemSource } from "./external-item-source";
import {
  summarizeFidelity,
  type FidelityItemReport,
  type FidelityLine,
  type FidelityReport,
  type FidelityStatus,
} from "./fidelity-report";
import { parseNexoItems } from "./dialects/nexo";
import { parseOraxenItems } from "./dialects/oraxen";
import { DROP_ROOT, FURNITURE_INTERACT_ROOT, ItemGraphBuilder, PICKUP_ROOT, unknownCommandPlaceholders } from "./graph";
import { DOOR_OPEN, convertFurniture } from "./furniture";
import {
  FURNITURE_CAPABILITY,
  furnitureHasStorage,
  furnitureProfileOf,
  validateFurnitureCoexistence,
} from "../furniture-profile";
import { hasLegacyCodes, legacyToMiniMessage, splitLeadingStyle } from "./text";

import {
  FURNITURE_STORAGE_OPEN_VARIANT,
  ITEM_VARIANT_LIMIT,
  ITEM_VARIANT_STATES,
  damagedCarrierAllowed,
  itemVariantBindingId,
  itemVariantCarriers,
  type ItemPresentationVariant,
  type ItemVariantState,
} from "../item-presentation-variants";
import { CUSTOM_ITEM_NAMESPACE } from "../quest-rewards";
import { itemNameMiniMessage } from "../item-name-style";

/** `presentation.variants[]` names a model binding per carrier state; a texture binding with `forModel` belongs to that variant model. */
type VariantBinding = ContentAssetBindingV2 & { forModel?: string };
type VariantCarrier = {
  presentation: ContentDefinitionV2["presentation"] & { variants?: ItemPresentationVariant[] };
  assets: VariantBinding[];
};

/** A Platform Item's draft body: the tenant document without its Resource Key (allocated in each buyer's tenant). */
export type ItemDraftBody = Omit<ContentDefinitionV2, "id" | "presentation" | "assets"> & VariantCarrier;

export interface AssetPlanEntry {
  hash: string;
  contentType: "image/png" | "application/json";
  sizeBytes: number;
  filename: string;
  role: "texture" | "model";
  /** The variant model binding this texture belongs to; absent for the base model's. */
  forModel?: string;
  /** Where the bytes are in the bundle, or absent for a model the converter generated (`bytes`). */
  bundlePath?: string;
  bytes?: Uint8Array;
}

export interface ConvertedItem {
  sourceId: string;
  document: ItemDraftBody;
  assetPlan: AssetPlanEntry[];
  report: FidelityReport;
}

export interface ConvertOptions {
  /** The Platform Item's slug: the item key inside its own graphs is `theatron:<slug>`. */
  slug: string;
  bundle: BundleIndex;
  /** The draft as it is: fields the file sets replace it, the rest is kept. */
  current?: ItemDraftBody;
  /** Parsed `recipes/*.yml` files of the bundle, by path. */
  recipeFiles?: Array<{ path: string; parsed: unknown }>;
  dialect?: ExternalItemDialect;
}

export type ConvertFileResult =
  | { kind: "empty" }
  | { kind: "multi"; dialect: ExternalItemDialect; items: Array<{ sourceId: string; name: string }> }
  | { kind: "item"; item: ConvertedItem };

/** The whole file: one item converts; several without `itemId` are listed and nothing is applied. */
export function convertExternalItemFile(
  parsed: unknown,
  options: ConvertOptions & { itemId?: string },
): ConvertFileResult {
  const dialect = options.dialect ?? detectExternalItemDialect(parsed, options.bundle.keys());
  if (!dialect) return { kind: "empty" };
  const items = dialect === "nexo" ? parseNexoItems(parsed) : parseOraxenItems(parsed);
  const [first] = items;
  if (!first) return { kind: "empty" };
  if (options.itemId !== undefined) {
    const chosen = items.find((item) => item.sourceId === options.itemId);
    if (!chosen) throw new ExternalItemNotFound(items.map((item) => item.sourceId));
    return { kind: "item", item: convertExternalItem(chosen, { ...options, dialect }) };
  }
  if (items.length > 1)
    return {
      kind: "multi",
      dialect,
      items: items.map((item) => ({ sourceId: item.sourceId, name: displayNameOf(item.fields) ?? item.sourceId })),
    };
  return { kind: "item", item: convertExternalItem(first, { ...options, dialect }) };
}

export class ExternalItemNotFound extends Error {
  constructor(readonly present: string[]) {
    super(`Item not in file; present: ${present.join(", ")}`);
  }
}

const REFUSED_COMPONENTS = new Set([
  "tooltip_display",
  "hide_tooltip",
  "tooltip_style",
  "potion_contents",
  "can_place_on",
  "can_break",
  "dyed_color",
  "trim",
  "profile",
  "container",
  "bundle_contents",
  "written_book_content",
  "custom_name",
  "item_name",
]);
const DROPPED_TOP_KEYS = new Set([
  "template",
  "injectId",
  "injectable",
  "excludeFromInventory",
  "excludeFromCommands",
  "disable_enchanting",
  "exclude_from_inventory",
  "exclude_from_commands",
  "type",
]);
const REFUSED_TOP_KEYS = new Set(["color", "ItemFlags", "PotionEffects", "Glyph", "glyph"]);
const REFUSED_MECHANICS = new Set([
  "skin",
  "skinnable",
  "aura",
  "fireworks",
  "farmblock",
  "glyph",
  "sounds",
  "energyblast_visuals",
  "custom_block_sounds",
  "block_sounds",
  "evolution",
  "harvesting_scythe",
]);
/** The client-side states a vendor `Pack.<state>_model(s)` names; the storage-open model comes from `Pack.open_model`. */
const VARIANT_STATES = ITEM_VARIANT_STATES.filter(
  (state): state is Exclude<ItemVariantState, typeof FURNITURE_STORAGE_OPEN_VARIANT> =>
    state !== FURNITURE_STORAGE_OPEN_VARIANT,
);

class Report {
  readonly lines: FidelityLine[] = [];
  readonly commands: FidelityItemReport["commands"] = [];
  blocking = false;
  add(key: string, status: FidelityStatus, code: string, detail: string) {
    this.lines.push({ key, status, code, detail });
  }
  mapped(key: string, detail: string) {
    this.add(key, "mapped", "mapped", detail);
  }
  approximated(key: string, code: string, detail: string) {
    this.add(key, "approximated", `approximated:${code}`, detail);
  }
  dropped(key: string, code: string, detail: string) {
    this.add(key, "dropped", `dropped:${code}`, detail);
  }
  refused(key: string, code: string, detail: string) {
    this.add(key, "refused", `refused:${code}`, detail);
  }
  /** Withdraws what a section claimed to map once the section as a whole is refused; its dropped and refused lines stay. */
  retract(prefix: string) {
    for (let index = this.lines.length - 1; index >= 0; index -= 1) {
      const line = this.lines[index];
      if (
        line &&
        (line.key === prefix || line.key.startsWith(`${prefix}.`)) &&
        (line.status === "mapped" || line.status === "approximated")
      )
        this.lines.splice(index, 1);
    }
  }
}

/** One item, deterministically: the same bytes and options give the same document, plan and report. */
export function convertExternalItem(source: ExternalItemSource, options: ConvertOptions): ConvertedItem {
  const dialect = options.dialect ?? source.dialect;
  const itemKey = `${CUSTOM_ITEM_NAMESPACE}:${options.slug}`;
  const report = new Report();
  const fields = source.fields;
  const current = options.current;
  const document: ItemDraftBody = current ? structuredClone(current) : emptyDraft();
  const plan: AssetPlanEntry[] = [];
  // The YAML-owned sections start from the file, not from the draft: a second import replaces them
  // wholesale, while the form's own fields (name, lore, rarity, glint, description) survive unless set.
  delete document.interactions;
  delete document.persistentData;
  document.capabilities = [];
  document.recipes = [];

  convertIdentity(source, document, report);
  convertTypedSections(fields, document, report);

  // Behaviour: mechanics become Extension graphs and capabilities.
  if (isRecord(fields.Mechanics)) convertMechanics(fields.Mechanics, document, report, itemKey);

  // Assets: model, textures, variants — after the components, since `damaged` reads the carrier's durability.
  if (isRecord(fields.Pack)) convertPack(fields.Pack, document, plan, report, options, dialect, source.sourceId);

  document.recipes = convertItemRecipes(source, options.recipeFiles ?? [], report);
  reportUnconvertedKeys(source, report);

  document.mechanics = [];
  const item: FidelityItemReport = {
    sourceId: source.sourceId,
    targetPath: itemKey,
    lines: report.lines,
    commands: report.commands,
  };
  return {
    sourceId: source.sourceId,
    document,
    assetPlan: dedupePlan(plan),
    report: { dialect, items: [item], summary: summarizeFidelity(report.lines), blocking: report.blocking },
  };
}

function convertIdentity(source: ExternalItemSource, document: ItemDraftBody, report: Report): void {
  const fields = source.fields;
  convertName(source, document, report);
  if (Array.isArray(fields.lore)) convertLore(fields.lore, document, report);
  if (typeof fields.material === "string") convertMaterial(fields.material, document, report);
  if (fields.unbreakable === true) {
    document.dataComponents["minecraft:unbreakable"] = { type: "flag" };
    report.mapped("unbreakable", "minecraft:unbreakable.");
  } else if ("unbreakable" in fields) report.mapped("unbreakable", "Not unbreakable.");
}

function convertName(source: ExternalItemSource, document: ItemDraftBody, report: Report): void {
  const fields = source.fields;
  const rawName = displayNameOf(fields);
  if (rawName === null) {
    if (!document.presentation.name) document.presentation.name = source.sourceId;
    return;
  }
  const split = splitLeadingStyle(rawName);
  document.presentation.name = split.name.trim().slice(0, 120) || source.sourceId;
  if (split.nameStyle) document.presentation.nameStyle = split.nameStyle;
  else delete document.presentation.nameStyle;
  const key = "itemname" in fields ? "itemname" : "displayname";
  if (split.approximated)
    report.approximated(
      key,
      "style-simplified",
      "Name style reduced to one color and the decorations; unsupported tags are ignored.",
    );
  else report.mapped(key, split.nameStyle ? "Name and name style." : "Name.");
}

function convertLore(rawLore: unknown[], document: ItemDraftBody, report: Report): void {
  // Each line is what the Studio edits: text plus one style, written back as canonical MiniMessage.
  const lines = rawLore
    .filter((line): line is string => typeof line === "string")
    .slice(0, 8)
    .map(splitLeadingStyle);
  const lore = lines.map((line) => itemNameMiniMessage(line.name, line.nameStyle)).filter(Boolean);
  // Omitted when empty, as the tenant editor writes it: a copy's first PATCH must round-trip byte for byte.
  if (lore.length) document.presentation.lore = lore;
  else delete document.presentation.lore;
  if (lines.some((line) => line.approximated))
    report.approximated(
      "lore",
      "style-simplified",
      "Lore style reduced to one color and the decorations per line; unsupported tags are ignored.",
    );
  else report.mapped("lore", `${lore.length} lines in presentation.lore.`);
}

function convertMaterial(rawMaterial: string, document: ItemDraftBody, report: Report): void {
  const material = materialKey(rawMaterial);
  if (isItemMaterial(material)) {
    document.carrier.material = material;
    report.mapped("material", material);
    return;
  }
  report.refused(
    "material",
    "unknown-material",
    `${rawMaterial} is not a material in any supported Minecraft version.`,
  );
  report.blocking = true;
}

function convertTypedSections(fields: Record<string, unknown>, document: ItemDraftBody, report: Report): void {
  if (isRecord(fields.Components)) convertComponents(fields.Components, document, report);
  if (Array.isArray(fields.AttributeModifiers)) convertAttributeModifiers(fields.AttributeModifiers, document, report);
  if (isRecord(fields.Enchantments)) convertEnchantments(fields.Enchantments, document, report);
  if (Array.isArray(fields.PersistentDataContainer))
    convertPersistentData(fields.PersistentDataContainer, document, report);
}

function convertEnchantments(enchantments: Record<string, unknown>, document: ItemDraftBody, report: Report): void {
  const value: Record<string, number> = {};
  for (const [name, level] of Object.entries(enchantments))
    if (typeof level === "number" && Number.isInteger(level)) value[namespaced(name)] = level;
  document.dataComponents["minecraft:enchantments"] = { type: "object", value };
  report.mapped("Enchantments", `${Object.keys(value).length} incantesimi.`);
}

/** Recipes: inline, then the bundle's recipe files naming this item. */
function convertItemRecipes(
  source: ExternalItemSource,
  recipeFiles: NonNullable<ConvertOptions["recipeFiles"]>,
  report: Report,
): ContentRecipe[] {
  const recipes: ContentRecipe[] = [];
  const inline = source.fields.Recipes;
  if (isRecord(inline))
    for (const [kind, entries] of Object.entries(inline))
      if (isRecord(entries))
        for (const [name, recipe] of Object.entries(entries))
          recipes.push(...convertRecipe(`Recipes.${kind}.${name}`, kind, name, recipe, report));
  for (const file of recipeFiles) {
    if (!isRecord(file.parsed)) continue;
    const kind = file.path
      .split("/")
      .pop()!
      .replace(/\.ya?ml$/i, "");
    for (const [name, recipe] of Object.entries(file.parsed)) {
      if (!isRecord(recipe) || !resultNames(recipe.result, source.sourceId)) continue;
      recipes.push(...convertRecipe(`${file.path}#${name}`, kind, name, recipe, report));
    }
  }
  return recipes;
}

const CONVERTED_TOP_KEYS = new Set([
  "itemname",
  "displayname",
  "lore",
  "material",
  "unbreakable",
  "Pack",
  "Components",
  "AttributeModifiers",
  "Enchantments",
  "PersistentDataContainer",
  "Mechanics",
  "Recipes",
]);

/** Everything else the file carries. */
function reportUnconvertedKeys(source: ExternalItemSource, report: Report): void {
  for (const key of Object.keys(source.fields)) {
    if (CONVERTED_TOP_KEYS.has(key)) continue;
    if (DROPPED_TOP_KEYS.has(key))
      report.dropped(
        key,
        "no-runtime-meaning",
        key === "template" || key === "injectId" ? "Merged into the file." : "No meaning in Theatron.",
      );
    else if (REFUSED_TOP_KEYS.has(key))
      report.refused(
        key,
        "unsupported",
        key === "color" ? "dyed_color is not in runtime v1." : `${key} is not supported.`,
      );
    else report.dropped(key, "unknown-key", "Unknown key, ignored.");
  }
  for (const key of source.inherited)
    if (!report.lines.some((line) => line.key === key || line.key.startsWith(`${key}.`)))
      report.dropped(key, "template", "Inherited from the template.");
}

export function emptyDraft(): ItemDraftBody {
  return {
    schemaVersion: 2,
    preset: "item",
    presentation: { name: "" },
    carrier: { material: "minecraft:paper" },
    dataComponents: {},
    capabilities: [],
    assets: [],
    recipes: [],
    mechanics: [],
  };
}

function displayNameOf(fields: Record<string, unknown>): string | null {
  const raw =
    typeof fields.itemname === "string"
      ? fields.itemname
      : typeof fields.displayname === "string"
        ? fields.displayname
        : null;
  return raw;
}

export function materialKey(raw: string): string {
  const lower = raw.trim().toLowerCase();
  return lower.includes(":") ? lower : `minecraft:${lower}`;
}

function namespaced(raw: string): NamespacedKey {
  const lower = raw.trim().toLowerCase();
  return (lower.includes(":") ? lower : `minecraft:${lower}`) as NamespacedKey;
}

// ---------------------------------------------------------------------------------------------
// Pack: model, textures, variants

interface PackContext {
  document: ItemDraftBody;
  assets: VariantBinding[];
  variants: ItemPresentationVariant[];
  plan: AssetPlanEntry[];
  report: Report;
  options: ConvertOptions;
  dialect: ExternalItemDialect;
  sourceId: string;
}

function convertPack(
  pack: Record<string, unknown>,
  document: ItemDraftBody,
  plan: AssetPlanEntry[],
  report: Report,
  options: ConvertOptions,
  dialect: ExternalItemDialect,
  sourceId: string,
): void {
  const ctx: PackContext = { document, assets: [], variants: [], plan, report, options, dialect, sourceId };
  convertBaseModel(pack, ctx);
  convertStateVariants(pack, ctx);
  convertOpenModel(pack, ctx);
  if ("custom_model_data" in pack)
    report.dropped("Pack.custom_model_data", "compiler-owned", "item_model is decided by the pack compiler.");
  reportUnconvertedPackKeys(pack, report);
  if (ctx.variants.length > ITEM_VARIANT_LIMIT) discardOverflowingVariants(ctx);
  applyPresentationAssets(ctx);
}

function isGeneratedPack(pack: Record<string, unknown>): boolean {
  return (
    pack.generate_model === true ||
    (Array.isArray(pack.textures) && typeof pack.model !== "string") ||
    (typeof pack.texture === "string" && typeof pack.model !== "string")
  );
}

function convertBaseModel(pack: Record<string, unknown>, ctx: PackContext): void {
  const generated = isGeneratedPack(pack);
  let baseModel: { bindingId: string; json: Record<string, unknown>; key: string } | null = null;
  if (typeof pack.model === "string" && pack.model.trim() && !generated) {
    baseModel = { bindingId: "model", json: {}, key: "Pack.model" };
  } else if (generated) {
    baseModel = { bindingId: "model", json: generatedModelJson(pack, ctx.report), key: "Pack.textures" };
  }
  if (!baseModel) return;
  const bound = bindModel(
    ctx,
    baseModel.key,
    baseModel.bindingId,
    typeof pack.model === "string" && !generated ? pack.model : null,
    baseModel.json,
    undefined,
    `${ctx.sourceId}.json`,
  );
  if (!bound) ctx.report.blocking = true;
}

const GENERATED_MODEL_PARENTS = [
  "item/generated",
  "item/handheld",
  "minecraft:item/generated",
  "minecraft:item/handheld",
];

function generatedModelJson(pack: Record<string, unknown>, report: Report): Record<string, unknown> {
  const textures = Array.isArray(pack.textures)
    ? pack.textures.filter((t): t is string => typeof t === "string")
    : typeof pack.texture === "string"
      ? [pack.texture]
      : [];
  const parent = typeof pack.parent_model === "string" ? pack.parent_model : "item/generated";
  const supported = GENERATED_MODEL_PARENTS.includes(parent);
  const json = {
    parent: `minecraft:${parent.replace(/^minecraft:/, "")}`,
    textures: Object.fromEntries(textures.map((texture, index) => [`layer${index}`, texture])),
  };
  if (!supported) {
    json.parent = "minecraft:item/generated";
    report.approximated("Pack.parent_model", "parent", `Parent ${parent} not supported: generated as item/generated.`);
  } else if ("parent_model" in pack) report.mapped("Pack.parent_model", json.parent);
  if (!textures.length) report.refused("Pack.textures", "no-texture", "No texture declared for the generated model.");
  else
    report.mapped(
      Array.isArray(pack.textures) ? "Pack.textures" : "Pack.texture",
      `${textures.length} textures → generated model.`,
    );
  if ("generate_model" in pack) report.mapped("Pack.generate_model", "Model generated by the converter.");
  if (typeof pack.model === "string" && pack.model.trim())
    report.dropped("Pack.model", "generated-wins", `${pack.model} ignored: the model is generated from Pack.textures.`);
  return json;
}

type StateVariant = (typeof VARIANT_STATES)[number];
type VariantEntry = { key: string; ref: string; role: "texture" | "model" };

function variantModelJson(entry: VariantEntry): Record<string, unknown> {
  return entry.role === "texture" ? { parent: "minecraft:item/generated", textures: { layer0: entry.ref } } : {};
}

/** Why a carrier cannot show a state: a using-state needs its own carriers, `damaged` a damageable carrier or one with durability. */
function variantCarrierProblem(state: StateVariant, document: ItemDraftBody): string | null {
  const material = document.carrier.material;
  const allowed =
    state === "damaged"
      ? damagedCarrierAllowed(material, document.dataComponents)
      : itemVariantCarriers(state).includes(material);
  if (allowed) return null;
  return state === "damaged"
    ? `${material.slice(10)} has no durability: it needs a damageable carrier or minecraft:max_damage`
    : `the ${state} state only applies to ${itemVariantCarriers(state)
        .map((c) => c.slice(10))
        .join("/")}, not to ${material.slice(10)}`;
}

function convertStateVariants(pack: Record<string, unknown>, ctx: PackContext): void {
  for (const state of VARIANT_STATES) {
    const entries = variantEntries(pack, state);
    if (!entries.length) continue;
    const problem = variantCarrierProblem(state, ctx.document);
    if (problem !== null) {
      for (const entry of entries) ctx.report.refused(entry.key, "variant-carrier", `${problem}.`);
      continue;
    }
    const indexed = state === "pulling" || state === "damaged";
    const chosen = indexed ? entries : entries.slice(0, 1);
    chosen.forEach((entry, index) => bindStateVariant(ctx, state, entry, index, indexed));
  }
}

function bindStateVariant(
  ctx: PackContext,
  state: StateVariant,
  entry: VariantEntry,
  index: number,
  indexed: boolean,
): void {
  // The binding scheme is fixed so a copy's first PATCH regenerates the same ids byte for byte.
  const bindingId = itemVariantBindingId({ state, ...(indexed ? { index } : {}) });
  const indexSuffix = indexed ? `_${index}` : "";
  const bound = bindModel(
    ctx,
    entry.key,
    bindingId,
    entry.role === "model" ? entry.ref : null,
    variantModelJson(entry),
    bindingId,
    `${ctx.sourceId}_${state}${indexSuffix}.json`,
  );
  if (bound) ctx.variants.push({ state, ...(indexed ? { index } : {}), model: bindingId });
}

const OPEN_KEYS = ["open_models", "open_model", "open_textures", "open_texture"];
const KNOWN_PACK_KEYS = ["model", "textures", "texture", "generate_model", "parent_model", "custom_model_data"];

function reportUnconvertedPackKeys(pack: Record<string, unknown>, report: Report): void {
  for (const key of Object.keys(pack)) {
    if (KNOWN_PACK_KEYS.includes(key)) continue;
    if (VARIANT_STATES.some((state) => key.startsWith(`${state}_`))) continue;
    if (OPEN_KEYS.includes(key)) continue;
    if (key === "emissive" || key.endsWith("_emissive"))
      report.dropped(`Pack.${key}`, "emissive", "Emissive textures are not rendered by vanilla.");
    else report.dropped(`Pack.${key}`, "unknown-key", "Unknown key, ignored.");
  }
}

/** The truncated states leave nothing behind: their model bindings and the textures bound to them go too. */
function discardOverflowingVariants(ctx: PackContext): void {
  const { variants, assets, plan, report } = ctx;
  const dropped = variants.splice(ITEM_VARIANT_LIMIT);
  const droppedModels = new Set(dropped.map((variant) => variant.model));
  for (let index = assets.length - 1; index >= 0; index -= 1) {
    const asset = assets[index];
    if (asset && (droppedModels.has(asset.id) || (asset.forModel !== undefined && droppedModels.has(asset.forModel))))
      assets.splice(index, 1);
  }
  for (let index = plan.length - 1; index >= 0; index -= 1) {
    const entry = plan[index];
    if (
      entry &&
      ((entry.forModel !== undefined && droppedModels.has(entry.forModel)) ||
        (entry.role === "model" && !assets.some((asset) => asset.kind === "model" && asset.sha256 === entry.hash)))
    )
      plan.splice(index, 1);
  }
  const names = dropped
    .map((variant) => (variant.index === undefined ? variant.state : `${variant.state} ${variant.index}`))
    .join(", ");
  report.approximated("Pack", "variant-limit", `At most ${ITEM_VARIANT_LIMIT} variants: ${names} discarded.`);
}

function applyPresentationAssets(ctx: PackContext): void {
  const { document, assets, variants } = ctx;
  document.assets = assets;
  const first = assets.find((asset) => asset.kind === "texture" && !asset.forModel);
  if (first) document.presentation.textureAssetId = first.sha256!;
  else delete document.presentation.textureAssetId;
  const model = assets.find((asset) => asset.kind === "model" && asset.id === "model");
  if (model) document.presentation.modelAssetId = model.sha256!;
  else delete document.presentation.modelAssetId;
  if (variants.length) document.presentation.variants = variants;
  else delete document.presentation.variants;
}

/**
 * Storage-open models (ADR-0142). Nexo names no model for a furniture's open container, so the importer reads a Theatron key
 * beside the vendor ones: `Pack.open_model` (or `open_texture`, a generated model) is what furniture with `storage` shows
 * while a player has that storage open, like a vanilla chest's lid. A `door` keeps its own meaning (two click states, one
 * model), so beside one the key is reported and ignored, as it is on furniture without storage; beside another variant family
 * it is refused, since one Item has one family.
 */
function convertOpenModel(pack: Record<string, unknown>, ctx: PackContext): void {
  const { document, variants, report } = ctx;
  const entries = variantEntries(pack, "open");
  if (!entries.length) return;
  const profile = furnitureProfileOf(document.capabilities);
  const door =
    Array.isArray(profile?.states) && profile.states.some((state) => isRecord(state) && state.key === DOOR_OPEN);
  const skip: [string, string] | null = door
    ? ["door", "A door changes state on click and does not change model: open model ignored."]
    : !furnitureHasStorage(document.capabilities)
      ? ["no-storage", "Open model without furniture storage (Mechanics.furniture.storage): ignored."]
      : null;
  if (skip) {
    for (const entry of entries) report.dropped(entry.key, skip[0], skip[1]);
    return;
  }
  if (variants.length) {
    for (const entry of entries)
      report.refused(entry.key, "variant-family", "The open model cannot sit beside other presentation variants.");
    return;
  }
  const [entry, ...rest] = entries;
  if (!entry) return;
  for (const extra of rest)
    report.dropped(extra.key, "one-model", "The open storage shows a single model: the first one.");
  const bindingId = itemVariantBindingId({ state: FURNITURE_STORAGE_OPEN_VARIANT });
  if (
    !bindModel(
      ctx,
      entry.key,
      bindingId,
      entry.role === "model" ? entry.ref : null,
      variantModelJson(entry),
      bindingId,
      `${ctx.sourceId}_open.json`,
    )
  )
    return;
  variants.push({ state: FURNITURE_STORAGE_OPEN_VARIANT, model: bindingId });
  const line = report.lines.find((candidate) => candidate.key === entry.key && candidate.status === "mapped");
  if (line)
    line.detail = `${entry.ref}: the lid opens while the storage is in use and closes again when the last player closes it.`;
}

function variantEntries(pack: Record<string, unknown>, state: string): VariantEntry[] {
  const out: VariantEntry[] = [];
  for (const suffix of ["models", "model", "textures", "texture"]) {
    const key = `${state}_${suffix}`;
    const value = pack[key];
    const role = suffix.startsWith("model") ? "model" : "texture";
    if (typeof value === "string" && value.trim()) out.push({ key: `Pack.${key}`, ref: value.trim(), role });
    else if (Array.isArray(value))
      value.forEach((entry, index) => {
        if (typeof entry === "string" && entry.trim())
          out.push({ key: `Pack.${key}.${index}`, ref: entry.trim(), role });
      });
    if (out.length) return out;
  }
  return out;
}

/**
 * Binds one model (from the bundle or generated) and every texture its map resolves to. Returns
 * false when the model is missing, unsupported or over its limit, or when no texture resolved.
 */
function bindModel(
  ctx: PackContext,
  key: string,
  bindingId: string,
  modelRef: string | null,
  generatedJson: Record<string, unknown>,
  forModel: string | undefined,
  generatedName: string,
): boolean {
  const { report, plan, assets } = ctx;
  const loaded = modelRef ? loadBundleModel(ctx, key, modelRef) : generatedModel(generatedJson, generatedName);
  if (!loaded) return false;
  const label = modelRef ?? generatedName;
  const references = modelTextureReferences(ctx, key, loaded.json, label);
  if (!references) return false;
  const textures = bindTextures(ctx, key, references, forModel);
  if (!textures.length) {
    report.refused(key, "no-texture", `No texture of model ${label} resolved.`);
    return false;
  }
  const { entry } = loaded;
  const modelBinding: VariantBinding = { id: bindingId, kind: "model", assetId: entry.hash, sha256: entry.hash };
  // The tenant editor writes base textures before the base model and each variant as model then textures.
  if (forModel) assets.push(modelBinding, ...textures);
  else assets.push(...textures, modelBinding);
  plan.push(entry);
  const variantNote = forModel ? ` (variant ${forModel.slice("variant_".length)})` : "";
  report.mapped(key, `${modelRef ?? "generated model"} with ${textures.length} textures${variantNote}.`);
  return true;
}

type LoadedModel = { json: Record<string, unknown>; entry: AssetPlanEntry };

function generatedModel(json: Record<string, unknown>, filename: string): LoadedModel {
  const bytes = new TextEncoder().encode(JSON.stringify(json));
  return {
    json,
    entry: {
      hash: sha256Hex(bytes),
      contentType: "application/json",
      sizeBytes: bytes.byteLength,
      filename,
      role: "model",
      bytes,
    },
  };
}

function loadBundleModel(ctx: PackContext, key: string, modelRef: string): LoadedModel | null {
  const { report, options, dialect } = ctx;
  const found = resolveBundleAsset(options.bundle, modelRef, "model", dialect);
  if (!found) {
    report.add(
      key,
      "refused",
      "unresolved-asset",
      `Model ${modelRef} not found in the bundle or among the uploaded files.`,
    );
    return null;
  }
  if (found.file.sizeBytes > ITEM_PRESENTATION_LIMITS.modelBytes) {
    report.dropped(
      key,
      "asset-too-large",
      `Model ${modelRef} over ${ITEM_PRESENTATION_LIMITS.modelBytes / 1024} KiB: skipped.`,
    );
    return null;
  }
  if (!found.file.bytes) {
    report.add(key, "refused", "unresolved-asset", `Model ${modelRef}: bytes not available.`);
    return null;
  }
  let json: Record<string, unknown>;
  try {
    json = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(found.file.bytes)) as Record<string, unknown>;
  } catch {
    report.refused(key, "unsupported-model", `Model ${modelRef}: invalid JSON.`);
    return null;
  }
  return {
    json,
    entry: {
      hash: found.file.sha256,
      contentType: "application/json",
      sizeBytes: found.file.sizeBytes,
      filename: found.path.split("/").pop()!,
      role: "model",
      bundlePath: found.path,
      bytes: found.file.bytes,
    },
  };
}

/** The textures a supported model names, or null (with the refusal reported) when the model cannot be used. */
function modelTextureReferences(
  ctx: PackContext,
  key: string,
  json: Record<string, unknown>,
  label: string,
): string[] | null {
  const { report, options } = ctx;
  const inspection = isRecord(json)
    ? inspectItemModelTextures(json)
    : { valid: false as const, code: "texture-map" as const };
  if (!inspection.valid) {
    report.refused(key, "unsupported-model", `Model ${label}: invalid texture references (${inspection.code}).`);
    return null;
  }
  // The texture cap is per model (base and each variant on its own); the 32 MiB item ceiling is the engine's.
  if (inspection.references.length > ITEM_PRESENTATION_LIMITS.textures) {
    report.refused(
      key,
      "texture-limit",
      `Model ${label}: ${inspection.references.length} textures, the maximum per model is ${ITEM_PRESENTATION_LIMITS.textures}.`,
    );
    return null;
  }
  if (!normalizeItemModel(json, `theatron:item/${options.slug}`)) {
    report.refused(key, "unsupported-model", `Model ${label}: unsupported geometry, UVs, rotations or parent.`);
    return null;
  }
  if (inspection.inactiveOverrideReferences.length)
    report.dropped(
      `${key}.overrides`,
      "overrides",
      `${inspection.inactiveOverrideReferences.length} model overrides ignored: the states come from the variants.`,
    );
  return inspection.references;
}

function textureBindingId(forModel: string | undefined, slot: number): string {
  const base = forModel ? `${forModel}_texture` : "texture";
  return slot === 0 ? base : `${base}_${slot}`;
}

function bindTextures(
  ctx: PackContext,
  key: string,
  references: string[],
  forModel: string | undefined,
): VariantBinding[] {
  const { report, plan, options, dialect } = ctx;
  const textures: VariantBinding[] = [];
  let slot = 0;
  for (const reference of references) {
    const found = resolveBundleAsset(options.bundle, reference, "texture", dialect);
    if (!found) {
      report.add(
        `${key}.textures.${reference}`,
        "refused",
        "unresolved-asset",
        `Texture ${reference} not found in the bundle or among the uploaded files.`,
      );
      continue;
    }
    if (found.file.sizeBytes > ITEM_PRESENTATION_LIMITS.textureBytes) {
      report.dropped(`${key}.textures.${reference}`, "asset-too-large", `Texture ${reference} over 2 MiB: skipped.`);
      continue;
    }
    textures.push({
      id: textureBindingId(forModel, slot),
      kind: "texture",
      assetId: found.file.sha256,
      sha256: found.file.sha256,
      slot: `layer${slot}`,
      sourceRef: reference,
      ...(forModel ? { forModel } : {}),
    });
    plan.push({
      hash: found.file.sha256,
      contentType: "image/png",
      sizeBytes: found.file.sizeBytes,
      filename: found.path.split("/").pop()!,
      role: "texture",
      bundlePath: found.path,
      ...(forModel ? { forModel } : {}),
      ...(found.file.bytes ? { bytes: found.file.bytes } : {}),
    });
    const twin = found.path.replace(/\.png$/i, "_e.png");
    if (options.bundle.has(twin))
      report.dropped(
        `${key}.textures.${reference}_e`,
        "emissive",
        `Emissive texture ${twin.split("/").pop()} ignored (Optifine convention).`,
      );
    slot += 1;
  }
  return textures;
}

function dedupePlan(plan: AssetPlanEntry[]): AssetPlanEntry[] {
  const seen = new Set<string>();
  return plan.filter((entry) => {
    const key = `${entry.hash}:${entry.forModel ?? ""}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// ---------------------------------------------------------------------------------------------
// Components

interface FoodCarry {
  effects: Record<string, unknown>[];
  seconds: number | undefined;
}

interface ComponentCall {
  key: string;
  value: unknown;
  report: Report;
  food: FoodCarry;
  set(key: string, value: ContentPropertyValue): void;
}

type ComponentHandler = (call: ComponentCall) => void;

function integerComponent(component: string, adjust: (value: number) => number = (value) => value): ComponentHandler {
  return ({ key, value, report, set }) => {
    if (int(value)) {
      set(component, { type: "integer", value: adjust(value) });
      report.mapped(key, `minecraft:${component}.`);
    } else report.refused(key, "invalid-value", "Not an integer value.");
  };
}

function convertFoodComponent({ key, value, report, food, set }: ComponentCall): void {
  if (!isRecord(value)) return;
  set("food", {
    type: "object",
    value: compact({
      nutrition: value.nutrition,
      saturation: value.saturation,
      canAlwaysEat: value.can_always_eat ?? value.canAlwaysEat,
    }),
  });
  // Nexo's food still takes `effects` and `eat_seconds`; since 1.21.2 the game applies them through minecraft:consumable.
  if (value.effects !== undefined)
    food.effects = convertConsumeEffects(
      Array.isArray(value.effects) ? value.effects : { APPLY_EFFECTS: value.effects },
      `${key}.effects`,
      report,
    );
  if (value.eat_seconds !== undefined) food.seconds = durationSeconds(value.eat_seconds);
  report.mapped(key, "minecraft:food.");
}

function convertConsumableComponent({ key, value, report, set }: ComponentCall): void {
  if (!isRecord(value)) return;
  const effects = convertConsumeEffects(value.effects, `${key}.effects`, report);
  set("consumable", { type: "object", value: consumableValue(value, effects) });
  report.mapped(key, effects.length ? `minecraft:consumable with ${effects.length} effects.` : "minecraft:consumable.");
}

function convertUseRemainder({ key, value, report }: ComponentCall): void {
  // The runtime accepts only a remainder published with the item (`rejectMissingRemainders`): a vanilla
  // material has no Definition there, and another vendor item cannot be carried by a copy.
  const remainder =
    typeof value === "string" ? value : isRecord(value) ? (value.item ?? value.minecraft_type ?? value.id) : undefined;
  if (typeof remainder !== "string" || !remainder.trim())
    report.refused(key, "invalid-remainder", "The use remainder does not name a readable item.");
  else if (isItemMaterial(materialKey(remainder)))
    report.refused(
      key,
      "vanilla-remainder",
      `The use remainder ${materialKey(remainder)} is a vanilla material: runtime v1 only accepts an item from the same publication.`,
    );
  else report.refused(key, "cross-item-reference", "The use remainder names another item in the deployment.");
}

function convertEquippableComponent({ key, value, report, set }: ComponentCall): void {
  if (!isRecord(value)) return;
  const slot = slotKey(value.slot);
  set("equippable", { type: "object", value: { slot } });
  if (value.model) report.approximated(key, "equipment-model", `Slot ${slot}; the equipment model is not converted.`);
  else report.mapped(key, `minecraft:equippable (${slot}).`);
}

function convertRepairableComponent({ key, value, report, set }: ComponentCall): void {
  const items = isRecord(value) ? (value.items ?? value.materials) : value;
  if (!Array.isArray(items)) return;
  set("repairable", {
    type: "object",
    value: { materials: items.filter((m): m is string => typeof m === "string").map(materialKey) },
  });
  report.mapped(key, "minecraft:repairable.");
}

const COMPONENT_HANDLERS = new Map<string, ComponentHandler>([
  ["durability", integerComponent("max_damage")],
  ["max_damage", integerComponent("max_damage")],
  ["damage", integerComponent("damage")],
  ["max_stack_size", integerComponent("max_stack_size", (value) => Math.min(99, Math.max(1, value)))],
  ["enchantable", integerComponent("enchantable")],
  [
    "rarity",
    ({ key, value, report, set }) => {
      if (typeof value !== "string") return;
      set("rarity", { type: "namespaced-key", value: namespaced(value) });
      report.mapped(key, "minecraft:rarity.");
    },
  ],
  [
    "enchantment_glint_override",
    ({ key, value, report, set }) => {
      if (typeof value !== "boolean") return;
      set("enchantment_glint_override", { type: "boolean", value });
      report.mapped(key, "minecraft:enchantment_glint_override.");
    },
  ],
  [
    "unbreakable",
    ({ key, value, report, set }) => {
      if (value !== true && !isRecord(value)) return;
      set("unbreakable", { type: "flag" });
      report.mapped(key, "minecraft:unbreakable.");
    },
  ],
  ["food", convertFoodComponent],
  ["consumable", convertConsumableComponent],
  [
    "use_cooldown",
    ({ key, value, report, set }) => {
      if (!isRecord(value)) return;
      set("use_cooldown", {
        type: "object",
        value: compact({
          seconds: value.seconds,
          group: typeof value.group === "string" ? namespaced(value.group) : undefined,
        }),
      });
      report.mapped(key, "minecraft:use_cooldown.");
    },
  ],
  ["use_remainder", convertUseRemainder],
  ["equippable", convertEquippableComponent],
  [
    "tool",
    ({ key, value, report, set }) => {
      if (!isRecord(value)) return;
      set("tool", { type: "object", value: toolComponent(value) });
      report.mapped(key, "minecraft:tool.");
    },
  ],
  ["repairable", convertRepairableComponent],
  [
    "jukebox_playable",
    ({ key, value, report, set }) => {
      const song = isRecord(value) ? (value.song_key ?? value.song) : value;
      if (typeof song !== "string") return;
      set("jukebox_playable", { type: "namespaced-key", value: namespaced(song) });
      report.mapped(key, "minecraft:jukebox_playable.");
    },
  ],
  [
    "damage_resistant",
    ({ key, value, report, set }) => {
      const tag = isRecord(value) ? (value.types ?? value.tag) : value;
      if (typeof tag !== "string") return;
      set("damage_resistant", { type: "namespaced-key", value: namespaced(tag.replace(/^#/, "")) });
      report.mapped(key, "minecraft:damage_resistant.");
    },
  ],
  ["item_model", compilerOwnedComponent],
  ["custom_model_data", compilerOwnedComponent],
]);

function compilerOwnedComponent({ key, report }: ComponentCall): void {
  report.dropped(key, "compiler-owned", "Decided by the pack compiler.");
}

function convertComponents(components: Record<string, unknown>, document: ItemDraftBody, report: Report): void {
  const set = (key: string, value: ContentPropertyValue) => {
    document.dataComponents[`minecraft:${key}` as NamespacedKey] = value;
  };
  const food: FoodCarry = { effects: [], seconds: undefined };
  for (const [name, raw] of Object.entries(components)) {
    const key = `Components.${name}`;
    const value = isRecord(raw) && "value" in raw && Object.keys(raw).length === 1 ? raw.value : raw;
    const handler = COMPONENT_HANDLERS.get(name);
    if (handler) handler({ key, value, report, food, set });
    else if (REFUSED_COMPONENTS.has(name))
      report.refused(key, "unsupported-component", `${name} is not in runtime v1.`);
    else report.dropped(key, "unknown-key", "Unknown component, ignored.");
  }
  attachFoodConsumable(document, food, set);
}

/** A food without its own consumable still has to be eaten: its effects and eat time land on a default one. */
function attachFoodConsumable(
  document: ItemDraftBody,
  food: FoodCarry,
  set: (key: string, value: ContentPropertyValue) => void,
): void {
  if (!document.dataComponents["minecraft:food"]) return;
  const consumable = document.dataComponents["minecraft:consumable"];
  if (consumable?.type === "object") {
    if (food.effects.length)
      (consumable.value as { effects: unknown[] }).effects.push(
        ...food.effects.slice(0, 16 - (consumable.value as { effects: unknown[] }).effects.length),
      );
  } else if (food.effects.length || food.seconds !== undefined) {
    set("consumable", {
      type: "object",
      value: consumableValue(food.seconds === undefined ? {} : { consume_seconds: food.seconds }, food.effects),
    });
  }
}

const CONSUME_ANIMATIONS = new Set([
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
]);

/** A complete minecraft:consumable: the runtime requires every field, so the vendor's gaps take the game's defaults. */
function consumableValue(value: Record<string, unknown>, effects: Record<string, unknown>[]): Record<string, unknown> {
  const rawAnimation = typeof value.animation === "string" ? value.animation.toLowerCase().replaceAll("_", "-") : "eat";
  const animation = CONSUME_ANIMATIONS.has(rawAnimation) ? rawAnimation : "eat";
  const sound =
    typeof value.sound === "string"
      ? namespaced(value.sound.toLowerCase())
      : animation === "drink"
        ? "minecraft:entity.generic.drink"
        : "minecraft:entity.generic.eat";
  const particles =
    [value.consume_particles, value.has_consume_particles, value.particles].find((v) => typeof v === "boolean") ?? true;
  const seconds = durationSeconds(value.consume_duration ?? value.consume_seconds ?? value.consumeSeconds) ?? 1.6;
  return {
    consumeSeconds: Math.min(3600, Math.max(0, seconds)),
    animation,
    sound,
    particles,
    effects: effects.slice(0, 16),
  };
}

/** Nexo durations: `1.6s`, `20t`, `2m`; a bare number is seconds. */
function durationSeconds(raw: unknown): number | undefined {
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  const match = typeof raw === "string" ? /^(\d+(?:\.\d+)?)\s*([tsm]?)$/i.exec(raw.trim()) : null;
  if (!match) return undefined;
  const amount = Number(match[1]);
  const unit = (match[2] ?? "").toLowerCase();
  return unit === "t" ? amount / 20 : unit === "m" ? amount * 60 : amount;
}

/** Potion durations: `10t`, `5s`, `2m`; a bare number is ticks, as in the vanilla potion format. */
function durationTicks(raw: unknown): number | undefined {
  if (typeof raw === "number" && Number.isFinite(raw)) return Math.round(raw);
  if (typeof raw === "string" && /^\s*\d+\s*$/.test(raw)) return Number(raw);
  const seconds = durationSeconds(raw);
  return seconds === undefined ? undefined : Math.round(seconds * 20);
}

/**
 * Nexo writes consume effects as a map keyed by type (`APPLY_EFFECTS: {speed: {duration, amplifier, probability}}`),
 * Oraxen and the vanilla format as a list of `{type, …}`. Both become the runtime's tagged list; an apply entry
 * per distinct probability, since the game rolls once per entry.
 */
function convertConsumeEffects(raw: unknown, key: string, report: Report): Record<string, unknown>[] {
  const entries: [string, unknown][] = Array.isArray(raw)
    ? raw.filter(isRecord).map((entry) => [String(entry.type ?? ""), entry])
    : isRecord(raw)
      ? Object.entries(raw)
      : [];
  const out: Record<string, unknown>[] = [];
  entries.forEach(([rawType, config], index) => {
    const at = `${key}.${Array.isArray(raw) ? index : rawType}`;
    out.push(...convertConsumeEffect(rawType, config, at, report));
  });
  return out.slice(0, 16);
}

function convertConsumeEffect(rawType: string, config: unknown, at: string, report: Report): Record<string, unknown>[] {
  const type = rawType
    .toLowerCase()
    .replace(/^minecraft:/, "")
    .replaceAll("-", "_");
  const body = isRecord(config) ? config : {};
  if (type === "apply_effects" || type === "apply_status_effects") return applyStatusEffects(body, at, report);
  if (type === "remove_effects" || type === "remove_status_effects")
    return removeStatusEffects(config, body, at, report);
  if (type === "clear_all_effects" || type === "clear_all_status_effects")
    return [{ type: "clear-all-status-effects" }];
  if (type === "teleport_randomly")
    return [{ type: "teleport-randomly", diameter: Math.min(256, Math.max(0, num(body.diameter, 16))) }];
  if (type === "play_sound") {
    if (typeof body.sound === "string") return [{ type: "play-sound", sound: namespaced(body.sound.toLowerCase()) }];
    report.dropped(at, "invalid-value", "Missing sound.");
    return [];
  }
  report.dropped(at, "unknown-key", `Unknown consumable effect ${rawType}, ignored.`);
  return [];
}

function applyStatusEffects(body: Record<string, unknown>, at: string, report: Report): Record<string, unknown>[] {
  const statuses: [string, Record<string, unknown>][] = Array.isArray(body.effects)
    ? body.effects.filter(isRecord).map((e) => [String(e.effect ?? e.type ?? e.id ?? ""), e])
    : (Object.entries(isRecord(body.effects) ? body.effects : body).filter(
        ([name, v]) => isRecord(v) && name !== "probability",
      ) as [string, Record<string, unknown>][]);
  const byProbability = new Map<number, Record<string, unknown>[]>();
  for (const [name, effect] of statuses) {
    const ticks = durationTicks(effect.duration);
    if (!name || ticks === undefined) {
      report.dropped(`${at}.${name || "?"}`, "invalid-value", "Effect without a readable name or duration.");
      continue;
    }
    const probability = Math.min(1, Math.max(0, num(effect.probability ?? body.probability, 1)));
    const list = byProbability.get(probability) ?? [];
    if (list.length < 16)
      list.push({
        effect: namespaced(name.toLowerCase()),
        durationTicks: Math.min(1_000_000, Math.max(1, ticks)),
        amplifier: Math.min(255, Math.max(0, Math.round(num(effect.amplifier, 0)))),
        ambient: effect.ambient === true,
        particles: (effect.show_particles ?? effect.particles) !== false,
        icon: (effect.show_icon ?? effect.icon) !== false,
      });
    byProbability.set(probability, list);
  }
  return [...byProbability].map(([probability, effects]) => ({ type: "apply-status-effects", probability, effects }));
}

function removeStatusEffects(
  config: unknown,
  body: Record<string, unknown>,
  at: string,
  report: Report,
): Record<string, unknown>[] {
  const names = Array.isArray(body.effects)
    ? body.effects
    : Array.isArray(config)
      ? config
      : isRecord(body.effects)
        ? Object.keys(body.effects)
        : Object.keys(body);
  const effects = names
    .filter((n): n is string => typeof n === "string" && n.length > 0)
    .slice(0, 16)
    .map((n) => namespaced(n.toLowerCase()));
  if (effects.length) return [{ type: "remove-status-effects", effects }];
  report.dropped(at, "invalid-value", "No effect to remove.");
  return [];
}

function num(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function toolComponent(value: Record<string, unknown>): Record<string, unknown> {
  const rules = Array.isArray(value.rules)
    ? value.rules.filter(isRecord).map((rule) => {
        const entries = Array.isArray(rule.blocks)
          ? rule.blocks.filter((b): b is string => typeof b === "string")
          : typeof rule.blocks === "string"
            ? [rule.blocks]
            : [];
        const tags = [
          ...(Array.isArray(rule.tags) ? rule.tags.filter((t): t is string => typeof t === "string") : []),
          ...entries.filter((b) => b.startsWith("#")).map((b) => b.slice(1)),
        ];
        const blocks = entries.filter((b) => !b.startsWith("#")).map(materialKey);
        return compact({
          blocks: blocks.length ? blocks : undefined,
          tags: tags.length ? tags.map((t) => namespaced(t)) : undefined,
          speed: rule.speed,
          correctForDrops: rule.correct_for_drops ?? rule.correctForDrops,
        });
      })
    : [];
  return compact({
    defaultMiningSpeed: value.default_mining_speed ?? value.defaultMiningSpeed,
    damagePerBlock: value.damage_per_block ?? value.damagePerBlock,
    rules: rules.length ? rules : undefined,
  });
}

const SLOTS: Record<string, string> = {
  hand: "main-hand",
  mainhand: "main-hand",
  main_hand: "main-hand",
  "main-hand": "main-hand",
  offhand: "off-hand",
  off_hand: "off-hand",
  "off-hand": "off-hand",
  head: "head",
  helmet: "head",
  chest: "chest",
  chestplate: "chest",
  legs: "legs",
  leggings: "legs",
  feet: "feet",
  boots: "feet",
  body: "body",
  any: "any",
};
function slotKey(raw: unknown): string {
  return (typeof raw === "string" && SLOTS[raw.toLowerCase()]) || "head";
}
function attributeSlot(raw: unknown): string {
  return (typeof raw === "string" && SLOTS[raw.toLowerCase()]) || "any";
}

const OPERATIONS: Record<string, string> = {
  add_number: "add-value",
  "add-value": "add-value",
  add: "add-value",
  "0": "add-value",
  add_scalar: "add-multiplied-base",
  "add-multiplied-base": "add-multiplied-base",
  "1": "add-multiplied-base",
  multiply_scalar_1: "add-multiplied-total",
  "add-multiplied-total": "add-multiplied-total",
  "2": "add-multiplied-total",
};

function convertAttributeModifiers(list: unknown[], document: ItemDraftBody, report: Report): void {
  const value: Array<Record<string, unknown>> = [];
  list
    .filter(isRecord)
    .slice(0, 64)
    .forEach((modifier, index) => {
      const rawAttribute = typeof modifier.attribute === "string" ? modifier.attribute : "";
      const attribute = namespaced(
        rawAttribute
          .toLowerCase()
          .replace(/^minecraft:/, "")
          .replace(/^(generic|player)[._]/, "")
          .replaceAll(".", "_"),
      );
      const amount = typeof modifier.amount === "number" ? modifier.amount : Number(modifier.amount);
      if (!rawAttribute || !Number.isFinite(amount)) {
        report.refused(`AttributeModifiers.${index}`, "invalid-value", "Missing attribute or amount.");
        return;
      }
      value.push({
        key: `theatron:import_${index + 1}`,
        attribute,
        amount,
        operation: OPERATIONS[String(modifier.operation ?? "add_number").toLowerCase()] ?? "add-value",
        slot: attributeSlot(modifier.slot),
      });
    });
  document.dataComponents["minecraft:attribute_modifiers"] = { type: "list", value };
  report.approximated(
    "AttributeModifiers",
    "rekeyed",
    `${value.length} modifiers, ids reassigned as theatron:import_<n>.`,
  );
}

const PERSISTENT_TYPES: Record<string, ContentPersistentEntry["type"]> = {
  byte: "byte",
  short: "short",
  integer: "integer",
  int: "integer",
  long: "long",
  float: "float",
  double: "double",
  string: "string",
  byte_array: "byte-array",
  integer_array: "integer-array",
  int_array: "integer-array",
  long_array: "long-array",
  uuid: "uuid",
};

function convertPersistentData(list: unknown[], document: ItemDraftBody, report: Report): void {
  const entries: ContentPersistentEntry[] = [];
  list.filter(isRecord).forEach((entry, index) => {
    const key = typeof entry.key === "string" ? namespaced(entry.key) : null;
    const type = typeof entry.type === "string" ? PERSISTENT_TYPES[entry.type.toLowerCase()] : undefined;
    if (!key || !type || !("value" in entry)) {
      report.refused(`PersistentDataContainer.${index}`, "invalid-value", "Missing key, type or value.");
      return;
    }
    if (key.startsWith("theatron:")) {
      report.refused(`PersistentDataContainer.${index}`, "reserved-key", `${key} is reserved for the plugin.`);
      return;
    }
    if (entries.length >= 32) {
      report.dropped(`PersistentDataContainer.${index}`, "limit", "More than 32 persistent values.");
      return;
    }
    entries.push({ key, type, value: entry.value });
  });
  if (entries.length) document.persistentData = entries;
  else delete document.persistentData;
  report.mapped("PersistentDataContainer", `${entries.length} persistent values.`);
}

// ---------------------------------------------------------------------------------------------
// Mechanics

interface MechanicsState {
  document: ItemDraftBody;
  report: Report;
  itemKey: string;
  bindings: ItemInteractionBinding[];
  capabilities: ContentCapabilityV2[];
  presets: ItemMechanicPreset[];
}

interface MechanicCall extends MechanicsState {
  key: string;
  name: string;
  raw: unknown;
  config: Record<string, unknown>;
}

type MechanicHandler = (call: MechanicCall) => void;

function addCapability(call: MechanicCall, id: string, config: Record<string, unknown>): void {
  if (!call.capabilities.some((c) => c.id === id))
    call.capabilities.push({ id: id as NamespacedKey, version: 1, config });
}

function secondsOf(config: Record<string, unknown>, ...keys: string[]): number {
  for (const key of keys) {
    const value = config[key];
    if (typeof value === "number") return value;
  }
  return 0;
}

function roundedWithin(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(value)));
}

function interactBuilder(itemKey: string, bindingId: string, target: "any" | "block"): ItemGraphBuilder {
  return new ItemGraphBuilder(itemKey, bindingId).root("theatron:item.interact", {
    hand: "main",
    button: "right",
    target,
  });
}

function convertDurabilityMechanic({ key, raw, config, document, report }: MechanicCall): void {
  const value = config.value ?? raw;
  if (int(value)) {
    document.dataComponents["minecraft:max_damage"] = { type: "integer", value };
    report.mapped(key, "minecraft:max_damage.");
  } else report.refused(key, "invalid-value", "Not an integer value.");
}

function convertFoodMechanic({ key, config, document, report }: MechanicCall): void {
  document.dataComponents["minecraft:food"] = {
    type: "object",
    value: compact({ nutrition: config.hunger ?? config.nutrition, saturation: config.saturation }),
  };
  if (!document.dataComponents["minecraft:consumable"])
    document.dataComponents["minecraft:consumable"] = { type: "object", value: consumableValue({}, []) };
  report.mapped(key, "minecraft:food + minecraft:consumable.");
}

function convertBottledExp({ key, config, itemKey, bindings, report }: MechanicCall): void {
  const builder = interactBuilder(itemKey, "import:bottledexp", "any");
  builder.action("theatron:item.bottle-experience", {
    item: { kind: "theatron:item", key: itemKey },
    bottles: 1,
    pointsPerBottle: roundedWithin(num(config.ratio, 1) * 7, 7, 1000),
  });
  bindings.push(builder.build({ cooldownTicks: Math.round(secondsOf(config, "cooldown") / 50) }));
  report.approximated(key, "bottle-experience", "One bottling per use; the ratio is expressed in points per bottle.");
}

function convertBleeding({ key, config, presets, report }: MechanicCall): void {
  presets.push({
    version: 1,
    type: "bleeding",
    cooldownSeconds: 0,
    chancePercent: Math.round(num(config.probability, 0.25) * 100),
    damageHearts: num(config.damage, 1) / 2,
    intervalSeconds: num(config.interval, 20) / 20,
    durationSeconds: num(config.duration, 100) / 20,
  });
  report.mapped(key, "theatron:combat.bleed.");
}

function convertKnockbackStrike({ key, config, presets, report }: MechanicCall): void {
  presets.push({
    version: 1,
    type: "combo",
    cooldownSeconds: secondsOf(config, "cooldown") / 1000,
    hits: Math.max(1, Math.round(num(config.hits, 3))),
    windowSeconds: num(config.delay, 2000) / 1000,
    horizontal: num(config.horizontal, 1),
    vertical: num(config.vertical, 0.3),
  });
  report.mapped(key, "theatron:combat.combo.");
}

function convertSpearLunge({ key, config, presets, report }: MechanicCall): void {
  presets.push({
    version: 1,
    type: "charged-thrust",
    cooldownSeconds: secondsOf(config, "cooldown") / 1000,
    dashSpeed: num(config.dash_speed, 1),
    chargeSeconds: 1,
    minimumChargePercent: 50,
    maxHoldSeconds: 3,
    range: num(config.range, 4),
    radius: 0.5,
    maxTargets: 2,
    minimumDamageHearts: 1,
    damageHearts: num(config.damage, 6) / 2,
    minimumKnockback: 0,
    knockback: 1,
  });
  report.mapped(key, "theatron:combat.thrust-charge + thrust-release.");
}

function convertSpellMechanic({ key, config, presets, report }: MechanicCall): void {
  for (const [spell, spellRaw] of Object.entries(config)) {
    const spellConfig = isRecord(spellRaw) ? spellRaw : {};
    const spellKey = `${key}.${spell}`;
    if (spell === "thor") {
      presets.push({
        version: 1,
        type: "lightning",
        cooldownSeconds: secondsOf(spellConfig, "delay", "cooldown") / 1000,
        range: Math.max(1, Math.round(num(spellConfig.radius ?? spellConfig.range, 12))),
        strikes: Math.max(1, Math.round(num(spellConfig.strikes ?? spellConfig.amount, 1))),
        spread: num(spellConfig.spread, 0),
        mode: "damaging",
      });
      report.mapped(spellKey, "theatron:combat.lightning.");
    } else if (spell === "fireball" || spell === "witherskull") {
      presets.push({
        version: 1,
        type: "explosive-projectile",
        cooldownSeconds: secondsOf(spellConfig, "delay", "cooldown") / 1000,
        explosive: true,
        kind: spell === "fireball" ? "fireball" : "wither-skull",
        speed: num(spellConfig.speed, 1),
        power: num(spellConfig.yield ?? spellConfig.power, 1),
        terrain: "none",
      });
      report.mapped(spellKey, "theatron:combat.projectile.");
    } else if (spell === "energyblast") {
      presets.push({
        version: 1,
        type: "cone",
        cooldownSeconds: secondsOf(spellConfig, "delay", "cooldown") / 1000,
        range: Math.max(1, num(spellConfig.length ?? spellConfig.range, 3)),
        angle: 90,
        maxTargets: 3,
        damageHearts: num(spellConfig.damage, 4) / 2,
      });
      report.approximated(spellKey, "cone", "A filtered cone instead of the beam; the visuals are not converted.");
    } else report.refused(spellKey, "unsupported-spell", `Spell ${spell} not supported.`);
  }
}

function convertBigMining({ key, config, presets, report }: MechanicCall): void {
  const radius = roundedWithin(num(config.radius, 1), 0, 4);
  const depth = roundedWithin(num(config.depth, 1), 1, 3);
  presets.push({ version: 1, type: "area-mining", cooldownSeconds: 0, radius, depth, family: "any" });
  if (radius !== config.radius || depth !== config.depth)
    report.approximated(key, "clamped", `Radius ${radius}, depth ${depth} (limits 4/3).`);
  else report.mapped(key, "theatron:farming.area-mining.");
}

function convertHarvesting({ key, config, presets, report }: MechanicCall): void {
  presets.push({
    version: 1,
    type: "harvest-replant",
    cooldownSeconds: 0,
    radius: roundedWithin(num(config.radius, 1), 0, 4),
    height: roundedWithin(num(config.height, 0), 0, 4),
    crops: ["wheat", "carrots", "potatoes", "beetroots", "netherWart"],
    replant: "inventory",
  });
  report.mapped(key, "theatron:farming.harvest.");
}

function convertWatering({ key, config, itemKey, bindings, report }: MechanicCall): void {
  const builder = interactBuilder(itemKey, "import:watering", "block");
  builder.action("theatron:farming.water", { radius: roundedWithin(num(config.radius, 1), 0, 4), moisture: 7 });
  bindings.push(builder.build());
  report.mapped(key, "theatron:farming.water.");
}

function convertBedrockBreak(call: MechanicCall): void {
  const { key, config, report } = call;
  addCapability(
    call,
    "theatron:bedrock-breaking",
    compact({
      materials: ["minecraft:bedrock"],
      breakTicks: roundedWithin(num(config.hardness, 5) * 20, 1, 1200),
      dropChance: typeof config.probability === "number" ? config.probability : undefined,
    }),
  );
  report.mapped(key, "capability theatron:bedrock-breaking.");
}

function convertArmorEffects(call: MechanicCall): void {
  const { key, config, report } = call;
  const effects = Object.entries(config)
    .filter(([, v]) => isRecord(v))
    .slice(0, 8)
    .map(([effect, v]) => compact({ effect: namespaced(effect), amplifier: (v as Record<string, unknown>).amplifier }));
  if (effects.length) {
    addCapability(call, "theatron:equipped-effects", { effects });
    report.mapped(key, "capability theatron:equipped-effects.");
  } else report.refused(key, "invalid-value", "No valid effect.");
}

function convertSoulbound(call: MechanicCall): void {
  const { key, config, report } = call;
  addCapability(
    call,
    "theatron:soulbound",
    compact({
      loseChance:
        typeof config.lose_chance === "number"
          ? Math.min(1, Math.max(0, config.lose_chance > 1 ? config.lose_chance / 100 : config.lose_chance))
          : undefined,
    }),
  );
  report.mapped(key, "capability theatron:soulbound.");
}

function convertRepair(call: MechanicCall): void {
  const { key, itemKey, bindings, report } = call;
  bindings.push(interactBuilder(itemKey, "import:repair", "any").build());
  addCapability(call, "theatron:repair-action", { bindingId: "import:repair" });
  report.approximated(key, "repair-action", "Repair on use; ratio and material not converted.");
}

function convertItemType(call: MechanicCall): void {
  const { key, raw, config, report } = call;
  const type = typeof config.value === "string" ? config.value : typeof raw === "string" ? raw : "";
  if (type) {
    addCapability(call, "theatron:tool-class", {
      classKey: `theatron:${type.toLowerCase().replace(/[^a-z0-9_.-]/g, "_")}`,
    });
    report.approximated(key, "tool-class", `Class theatron:${type.toLowerCase()}.`);
  } else report.refused(key, "invalid-value", "Missing type.");
}

const MISC_POLICIES: Record<string, (value: unknown) => [string, unknown] | null> = {
  disable_vanilla_interactions: (v) => ["disableVanillaInteractions", v],
  allow_in_vanilla_recipes: (v) => ["allowInVanillaRecipes", v],
  can_compost: (v) => ["compostable", v],
  can_strip_logs: (v) => ["canStripLogs", v],
  piglin_ignore: (v) => ["piglinsIgnoreWhenEquipped", v],
  prevent_renaming: (v) => ["preventRenaming", v],
  immune_to_cactus: (v) => (typeof v === "boolean" ? ["breaksFromCactus", !v] : null),
};

function convertMisc(call: MechanicCall): void {
  const { key, config, document, report } = call;
  const policy: Record<string, unknown> = {};
  for (const [sub, value] of Object.entries(config)) {
    const subKey = `${key}.${sub}`;
    if (sub === "burns_in_fire" || sub === "burns_in_lava") {
      if (value === false) {
        document.dataComponents["minecraft:damage_resistant"] = {
          type: "namespaced-key",
          value: "minecraft:is_fire",
        };
        report.approximated(subKey, "damage-resistant", "minecraft:damage_resistant #is_fire.");
      } else report.dropped(subKey, "no-runtime-meaning", "Burns like the vanilla item.");
      continue;
    }
    const mapped = MISC_POLICIES[sub]?.(value);
    if (mapped && typeof mapped[1] === "boolean") {
      policy[mapped[0]] = mapped[1];
      report.mapped(subKey, `vanilla-policy.${mapped[0]}.`);
    } else if (mapped) report.refused(subKey, "invalid-value", "Not a boolean value.");
    else report.dropped(subKey, "unknown-key", "Unknown rule, ignored.");
  }
  if (Object.keys(policy).length) addCapability(call, "theatron:vanilla-policy", policy);
}

function convertBlockProfile(call: MechanicCall): void {
  const { key, name, report } = call;
  const shape = name === "stringblock" ? "string" : name === "chorusblock" ? "chorus" : "full";
  addCapability(call, "theatron:block", { shape });
  report.approximated(
    key,
    "block-profile",
    `Block ${shape}; custom sounds, hardness and drops not converted (Sprint 134).`,
  );
}

function convertFurnitureMechanic({ key, config, itemKey, capabilities, bindings, report }: MechanicCall): void {
  const furniture = convertFurniture(key, config, itemKey, report);
  if (!furniture) return;
  capabilities.push(furniture.capability);
  bindings.push(...furniture.bindings);
  furniture.clickActions.forEach(({ key: at, entry }, index) =>
    convertActions(at, entry, bindings, report, itemKey, `import:furniture-click-${index + 1}`, true),
  );
}

function convertMusicDisc({ key, config, document, report }: MechanicCall): void {
  const song = config.song ?? config.song_key;
  if (typeof song === "string") {
    document.dataComponents["minecraft:jukebox_playable"] = { type: "namespaced-key", value: namespaced(song) };
    report.mapped(key, "minecraft:jukebox_playable.");
  } else report.refused(key, "invalid-value", "Missing song.");
}

function convertCommandsMechanic({ key, config, itemKey, bindings, report }: MechanicCall): void {
  const entry = {
    event: "CLICK",
    actions: [
      ...toList(config.console).map((line) => `[console] ${line}`),
      ...toList(config.player).map((line) => `[player] ${line}`),
    ],
    one_usage: config.one_usage,
    permission: config.permission,
  };
  convertActions(key, entry, bindings, report, itemKey, "import:commands");
}

function convertCustomMechanic({ key, config, itemKey, bindings, report }: MechanicCall): void {
  for (const [entryName, entryRaw] of Object.entries(config))
    convertActions(
      `${key}.${entryName}`,
      isRecord(entryRaw) ? entryRaw : {},
      bindings,
      report,
      itemKey,
      `import:${entryName.toLowerCase().replace(/[^a-z0-9_.-]/g, "_")}`,
    );
}

const MECHANIC_HANDLERS = new Map<string, MechanicHandler>([
  ["durability", convertDurabilityMechanic],
  ["food", convertFoodMechanic],
  ["bottledexp", convertBottledExp],
  [
    "lifeleech",
    ({ key, config, presets, report }) => {
      presets.push({ version: 1, type: "lifeleech", cooldownSeconds: 0, hearts: num(config.amount, 1) / 2 });
      report.approximated(key, "lifeleech", "Limited by the actual damage and the missing health (Sprint 133).");
    },
  ],
  ["bleeding", convertBleeding],
  ["knockback_strike", convertKnockbackStrike],
  ["spear_lunge", convertSpearLunge],
  ["spell", convertSpellMechanic],
  ["bigmining", convertBigMining],
  ["harvesting", convertHarvesting],
  ["watering", convertWatering],
  [
    "smelting",
    (call) => {
      addCapability(call, "theatron:smelting", {});
      call.report.mapped(call.key, "capability theatron:smelting.");
    },
  ],
  ["bedrockbreak", convertBedrockBreak],
  ["armor_effects", convertArmorEffects],
  [
    "backpack",
    (call) => {
      addCapability(call, "theatron:backpack", { rows: roundedWithin(num(call.config.rows, 3), 1, 6) });
      call.report.mapped(call.key, "capability theatron:backpack.");
    },
  ],
  ["soulbound", convertSoulbound],
  ["repair", convertRepair],
  [
    "efficiency",
    ({ key, config, document, report }) => {
      document.dataComponents["minecraft:tool"] = {
        type: "object",
        value: { defaultMiningSpeed: num(config.amount ?? config.value, 1) },
      };
      report.approximated(key, "tool", "Mining speed as minecraft:tool.");
    },
  ],
  ["itemtype", convertItemType],
  ["misc", convertMisc],
  ["block", convertBlockProfile],
  ["noteblock", convertBlockProfile],
  ["stringblock", convertBlockProfile],
  ["chorusblock", convertBlockProfile],
  ["furniture", convertFurnitureMechanic],
  [
    "hat",
    ({ key, document, report }) => {
      document.dataComponents["minecraft:equippable"] = { type: "object", value: { slot: "head" } };
      report.approximated(key, "equippable", "Wearable on the head; the hat renders as vanilla.");
    },
  ],
  ["musicdisc", convertMusicDisc],
  [
    "clickaction",
    ({ key, config, itemKey, bindings, report }) =>
      convertActions(key, { event: "CLICK", ...config }, bindings, report, itemKey, "import:clickaction"),
  ],
  ["commands", convertCommandsMechanic],
  ["custom", convertCustomMechanic],
]);

function convertMechanics(
  mechanics: Record<string, unknown>,
  document: ItemDraftBody,
  report: Report,
  itemKey: string,
): void {
  const state: MechanicsState = { document, report, itemKey, bindings: [], capabilities: [], presets: [] };
  for (const [name, raw] of Object.entries(mechanics)) {
    const key = `Mechanics.${name}`;
    const handler = MECHANIC_HANDLERS.get(name);
    if (handler) handler({ ...state, key, name, raw, config: isRecord(raw) ? raw : {} });
    else if (REFUSED_MECHANICS.has(name))
      report.refused(key, "unsupported-mechanic", `${name} needs a runtime or a provider Theatron does not have.`);
    else report.dropped(key, "unknown-key", "Unknown mechanic, ignored.");
  }
  finishMechanics(state);
}

function finishMechanics({ document, report, itemKey, bindings, capabilities, presets }: MechanicsState): void {
  if (presets.length) {
    const byType = new Map(presets.map((preset) => [preset.type, preset]));
    bindings.push(...materializeItemMechanicPresets(itemKey, [...byType.values()]));
  }
  // Removing furniture gives back a fresh unit: per-stack state converted above would reset, so the profile goes instead.
  const coexistence = validateFurnitureCoexistence(
    capabilities,
    document.dataComponents,
    document.persistentData,
    "capabilities",
  );
  const [conflict] = coexistence;
  if (conflict) {
    capabilities.splice(
      capabilities.findIndex((c) => c.id === FURNITURE_CAPABILITY),
      1,
    );
    for (let index = bindings.length - 1; index >= 0; index -= 1)
      if (itemBindingPlacedRoot(bindings[index]) !== undefined) bindings.splice(index, 1);
    report.retract("Mechanics.furniture");
    report.refused("Mechanics.furniture", "furniture-stateful", `Furniture removed: ${conflict.message}`);
  }
  if (bindings.length) document.interactions = bindings;
  else delete document.interactions;
  document.capabilities = capabilities;
}

function toList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((v): v is string => typeof v === "string")
    : typeof value === "string"
      ? [value]
      : [];
}

const ACTION = /^\[(\w+)\](.*)$/s;

/**
 * A `custom` / `clickaction` / `commands` entry: its event root, its actions in order, its gates. `placed` is a furniture
 * `clickActions` entry: rooted on the placed furniture, with no admission, consumption, cooldown or permission of its own.
 */
function convertActions(
  key: string,
  entry: Record<string, unknown>,
  bindings: ItemInteractionBinding[],
  report: Report,
  itemKey: string,
  bindingId: string,
  placed = false,
): void {
  const event = String(entry.event ?? "CLICK").toUpperCase();
  const conditions = toList(entry.conditions);
  if (conditions.length) {
    report.refused(
      key,
      "spel-condition",
      `SpEL conditions (${conditions.length}) cannot be evaluated: the whole action is left out.`,
    );
    return;
  }
  if (event === "INV_CLICK" || event === "DEATH") {
    report.refused(key, "unsupported-event", `Event ${event} is not observed by Theatron.`);
    return;
  }
  const actions = toList(entry.actions);
  if (!actions.length) {
    report.dropped(key, "no-actions", "No actions.");
    return;
  }
  const builder = new ItemGraphBuilder(itemKey, bindingId);
  if (placed) builder.root(FURNITURE_INTERACT_ROOT, {}, false);
  else addHeldItemRoot(builder, event, entry);
  let emitted = 0;
  actions.forEach((line, index) => {
    if (convertActionLine(builder, line, `${key}.actions.${index}`, report)) emitted += 1;
  });
  if (!emitted) {
    report.dropped(key, "no-actions", "No convertible action.");
    return;
  }
  if (placed) {
    for (const gate of ["one_usage", "cooldown", "permission"])
      if (gate in entry)
        report.dropped(
          `${key}.${gate}`,
          "placed-binding",
          "A click on placed furniture consumes nothing and has no cooldown or permission of its own.",
        );
    bindings.push(builder.build());
    report.mapped(key, `${emitted} actions on ${FURNITURE_INTERACT_ROOT}.`);
    return;
  }
  const cooldown =
    typeof entry.cooldown === "number" ? Math.min(72000, Math.max(0, Math.round(entry.cooldown / 50))) : 0;
  bindings.push(
    builder.build({
      consumeOne: entry.one_usage === true,
      cooldownTicks: cooldown,
      permission: typeof entry.permission === "string" ? entry.permission : undefined,
    }),
  );
  const root =
    event === "DROP" ? "theatron:item.drop" : event === "PICKUP" ? "theatron:item.pickup" : "theatron:item.interact";
  report.mapped(key, `${emitted} actions on ${root}.`);
}

function addHeldItemRoot(builder: ItemGraphBuilder, event: string, entry: Record<string, unknown>): void {
  // Drop and pickup are held-item roots like the rest: the publication requires the admission wired from their details.
  if (event === "DROP") builder.root(DROP_ROOT);
  else if (event === "PICKUP") builder.root(PICKUP_ROOT);
  else {
    const type = String(entry.type ?? entry.click ?? "").toUpperCase();
    const button = type.startsWith("RIGHT") ? "right" : type.startsWith("LEFT") ? "left" : "any";
    const target = type.includes("BLOCK")
      ? "block"
      : type.includes("ENTITY")
        ? "entity"
        : type.includes("AIR")
          ? "air"
          : "any";
    builder.root("theatron:item.interact", { hand: "main", button, target });
  }
}

/** Adds the action a `[type] text` line names; false, with the refusal reported, when the line yields none. */
function convertActionLine(builder: ItemGraphBuilder, line: string, actionKey: string, report: Report): boolean {
  const match = ACTION.exec(line.trim());
  if (!match) {
    report.refused(actionKey, "unknown-action", `Unrecognized action: ${line.slice(0, 80)}`);
    return false;
  }
  const [, rawType = "", rawText = ""] = match;
  const type = rawType.toLowerCase();
  const text = rawText.trimStart();
  if (type === "message") {
    builder.action("theatron:player.message", { message: hasLegacyCodes(text) ? legacyToMiniMessage(text) : text });
    report.mapped(actionKey, "theatron:player.message.");
  } else if (type === "actionbar") {
    builder.action("theatron:player.actionbar", { text: hasLegacyCodes(text) ? legacyToMiniMessage(text) : text });
    report.mapped(actionKey, "theatron:player.actionbar.");
  } else if (type === "sound") {
    builder.action("theatron:player.sound", soundActionConfig(text));
    report.mapped(actionKey, "theatron:player.sound.");
  } else if (type === "console" || type === "player") {
    const unknown = unknownCommandPlaceholders(text);
    if (unknown.length) {
      report.refused(actionKey, "unknown-placeholder", `Placeholders without a typed value: ${unknown.join(", ")}.`);
      return false;
    }
    builder.command(text, type);
    report.commands.push({ sender: type, line: text, source: actionKey });
    report.mapped(actionKey, `theatron:player.command (${type}).`);
  } else {
    report.refused(actionKey, "unknown-action", `Action [${type}] not supported.`);
    return false;
  }
  return true;
}

function soundActionConfig(text: string): Record<string, unknown> {
  const [sound, volume, pitch] = text.split(/[;,\s]+/);
  return compact({
    soundKey: namespaced(String(sound ?? "").toLowerCase()),
    volume: volume && Number.isFinite(Number(volume)) ? String(Number(volume)) : undefined,
    pitch: pitch && Number.isFinite(Number(pitch)) ? String(Number(pitch)) : undefined,
  });
}

// ---------------------------------------------------------------------------------------------
// Recipes

const RECIPE_KINDS: Record<
  string,
  "shaped" | "shapeless" | "furnace" | "blasting" | "smoking" | "campfire" | "stonecutting"
> = {
  shaped: "shaped",
  shapeless: "shapeless",
  furnace: "furnace",
  blasting: "blasting",
  smoking: "smoking",
  campfire: "campfire",
  stonecutting: "stonecutting",
};

function resultNames(result: unknown, sourceId: string): boolean {
  if (!isRecord(result)) return false;
  return [result.oraxen_item, result.nexo_item, result.item].some((v) => v === sourceId);
}

type RecipeCommon = { id: string; resultAmount?: number; permission?: string };

function convertRecipe(key: string, kind: string, name: string, raw: unknown, report: Report): ContentRecipe[] {
  const family = RECIPE_KINDS[kind.toLowerCase()];
  if (!family || !isRecord(raw)) {
    report.refused(key, "unsupported-recipe", `Recipe ${kind} not supported.`);
    return [];
  }
  const id = `${kind}-${name}`
    .toLowerCase()
    .replace(/[^a-z0-9_/-]/g, "-")
    .slice(0, 96);
  const amount = isRecord(raw.result) && typeof raw.result.amount === "number" ? raw.result.amount : undefined;
  const common: RecipeCommon = {
    id,
    ...(amount ? { resultAmount: amount } : {}),
    ...(typeof raw.permission === "string" ? { permission: raw.permission } : {}),
  };
  if (family === "shaped") return convertShapedRecipe(key, raw, common, report);
  if (family === "shapeless") return convertShapelessRecipe(key, raw, common, report);
  const input = recipeIngredient(raw.input ?? raw.ingredient, `${key}.input`, report);
  if (!input) return [];
  if (family === "stonecutting") {
    report.mapped(key, "Stonecutting recipe.");
    return [{ ...common, type: "stonecutting", ingredient: input }];
  }
  report.mapped(key, `Ricetta ${family}.`);
  return [
    {
      ...common,
      type: "cooking",
      station: family,
      ingredient: input,
      ...(typeof raw.experience === "number" ? { experience: raw.experience } : {}),
      ...(typeof raw.cookingTime === "number"
        ? { cookingTime: raw.cookingTime }
        : typeof raw.cooking_time === "number"
          ? { cookingTime: raw.cooking_time }
          : {}),
    },
  ];
}

function convertShapedRecipe(
  key: string,
  raw: Record<string, unknown>,
  common: RecipeCommon,
  report: Report,
): ContentRecipe[] {
  const shape = Array.isArray(raw.shape) ? raw.shape.filter((r): r is string => typeof r === "string") : [];
  const ingredients: Record<string, RecipeIngredient> = {};
  for (const [symbol, value] of Object.entries(isRecord(raw.ingredients) ? raw.ingredients : {})) {
    const converted = recipeIngredient(value, `${key}.ingredients.${symbol}`, report);
    if (!converted) return [];
    ingredients[symbol] = converted;
  }
  report.mapped(key, "Shaped recipe.");
  return [{ ...common, type: "shaped", shape, ingredients }];
}

function convertShapelessRecipe(
  key: string,
  raw: Record<string, unknown>,
  common: RecipeCommon,
  report: Report,
): ContentRecipe[] {
  const list = isRecord(raw.ingredients)
    ? Object.values(raw.ingredients)
    : Array.isArray(raw.ingredients)
      ? raw.ingredients
      : [];
  const ingredients: Array<RecipeIngredient & { amount?: number }> = [];
  for (const [index, value] of list.entries()) {
    const converted = recipeIngredient(value, `${key}.ingredients.${index}`, report);
    if (!converted) return [];
    ingredients.push({
      ...converted,
      ...(isRecord(value) && typeof value.amount === "number" ? { amount: value.amount } : {}),
    });
  }
  report.mapped(key, "Shapeless recipe.");
  return [{ ...common, type: "shapeless", ingredients }];
}

function recipeIngredient(value: unknown, at: string, report: Report): RecipeIngredient | null {
  if (!isRecord(value)) return null;
  if (typeof value.minecraft_type === "string" || typeof value.minecraft_id === "string")
    return { type: "material", material: materialKey(String(value.minecraft_type ?? value.minecraft_id)) };
  if (typeof value.tag === "string" || typeof value.minecraft_tag === "string")
    return { type: "tag", tag: namespaced(String(value.tag ?? value.minecraft_tag).replace(/^#/, "")) };
  if (typeof value.oraxen_item === "string" || typeof value.nexo_item === "string") {
    report.refused(at, "cross-item-ingredient", "Ingredient naming another item in the bundle: the recipe is removed.");
    return null;
  }
  if (
    typeof value.crucible_item === "string" ||
    typeof value.ecoitem_id === "string" ||
    Object.keys(value).some((k) => k.startsWith("mmoitems"))
  )
    report.refused(at, "provider-ingredient", "Ingredient from another plugin: the recipe is removed.");
  return null;
}

// ---------------------------------------------------------------------------------------------

function int(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value);
}
function compact<T extends Record<string, unknown>>(value: T): Record<string, unknown> {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined && v !== null));
}

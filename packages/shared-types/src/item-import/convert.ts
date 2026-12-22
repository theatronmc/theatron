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

/** Sprint 182's contract: `presentation.variants[]` names a model binding per carrier state; a texture binding with `forModel` belongs to that variant model. */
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
  if (!items.length) return { kind: "empty" };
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
  return { kind: "item", item: convertExternalItem(items[0]!, { ...options, dialect }) };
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
      const line = this.lines[index]!;
      if (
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

  // Identity and presentation.
  const rawName = displayNameOf(fields);
  if (rawName !== null) {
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
  } else if (!document.presentation.name) document.presentation.name = source.sourceId;
  if (Array.isArray(fields.lore)) {
    // Each line is what the Studio edits: text plus one style, written back as canonical MiniMessage.
    const lines = fields.lore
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
  if (typeof fields.material === "string") {
    const material = materialKey(fields.material);
    if (isItemMaterial(material)) {
      document.carrier.material = material;
      report.mapped("material", material);
    } else {
      report.refused(
        "material",
        "unknown-material",
        `${fields.material} is not a material in any supported Minecraft version.`,
      );
      report.blocking = true;
    }
  }
  if (fields.unbreakable === true) {
    document.dataComponents["minecraft:unbreakable"] = { type: "flag" };
    report.mapped("unbreakable", "minecraft:unbreakable.");
  } else if ("unbreakable" in fields) report.mapped("unbreakable", "Not unbreakable.");

  // Typed components.
  if (isRecord(fields.Components)) convertComponents(fields.Components, document, report);
  if (Array.isArray(fields.AttributeModifiers)) convertAttributeModifiers(fields.AttributeModifiers, document, report);
  if (isRecord(fields.Enchantments)) {
    const value: Record<string, number> = {};
    for (const [name, level] of Object.entries(fields.Enchantments))
      if (typeof level === "number" && Number.isInteger(level)) value[namespaced(name)] = level;
    document.dataComponents["minecraft:enchantments"] = { type: "object", value };
    report.mapped("Enchantments", `${Object.keys(value).length} incantesimi.`);
  }
  if (Array.isArray(fields.PersistentDataContainer))
    convertPersistentData(fields.PersistentDataContainer, document, report);

  // Behaviour: mechanics become Extension graphs and capabilities.
  if (isRecord(fields.Mechanics)) convertMechanics(fields.Mechanics, document, report, itemKey, dialect);

  // Assets: model, textures, variants — after the components, since `damaged` reads the carrier's durability.
  if (isRecord(fields.Pack)) convertPack(fields.Pack, document, plan, report, options, dialect, source.sourceId);

  // Recipes: inline, then the bundle's recipe files naming this item.
  const recipes: ContentRecipe[] = [];
  if (isRecord(fields.Recipes))
    for (const [kind, entries] of Object.entries(fields.Recipes))
      if (isRecord(entries))
        for (const [name, recipe] of Object.entries(entries))
          recipes.push(...convertRecipe(`Recipes.${kind}.${name}`, kind, name, recipe, report));
  for (const file of options.recipeFiles ?? []) {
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
  document.recipes = recipes;

  // Everything else the file carries.
  for (const key of Object.keys(fields)) {
    if (
      [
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
      ].includes(key)
    )
      continue;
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

function convertPack(
  pack: Record<string, unknown>,
  document: ItemDraftBody,
  plan: AssetPlanEntry[],
  report: Report,
  options: ConvertOptions,
  dialect: ExternalItemDialect,
  sourceId: string,
): void {
  const assets: VariantBinding[] = [];
  const variants: ItemPresentationVariant[] = [];
  const generated =
    pack.generate_model === true ||
    (Array.isArray(pack.textures) && typeof pack.model !== "string") ||
    (typeof pack.texture === "string" && typeof pack.model !== "string");
  let baseModel: { bindingId: string; json: Record<string, unknown>; key: string } | null = null;
  if (typeof pack.model === "string" && pack.model.trim() && !generated) {
    baseModel = { bindingId: "model", json: {}, key: "Pack.model" };
  } else if (generated) {
    const textures = Array.isArray(pack.textures)
      ? pack.textures.filter((t): t is string => typeof t === "string")
      : typeof pack.texture === "string"
        ? [pack.texture]
        : [];
    const parent = typeof pack.parent_model === "string" ? pack.parent_model : "item/generated";
    const supported = [
      "item/generated",
      "item/handheld",
      "minecraft:item/generated",
      "minecraft:item/handheld",
    ].includes(parent);
    const json = {
      parent: `minecraft:${parent.replace(/^minecraft:/, "")}`,
      textures: Object.fromEntries(textures.map((texture, index) => [`layer${index}`, texture])),
    };
    if (!supported) {
      json.parent = "minecraft:item/generated";
      report.approximated(
        "Pack.parent_model",
        "parent",
        `Parent ${parent} not supported: generated as item/generated.`,
      );
    } else if ("parent_model" in pack) report.mapped("Pack.parent_model", json.parent);
    if (!textures.length) report.refused("Pack.textures", "no-texture", "No texture declared for the generated model.");
    else
      report.mapped(
        Array.isArray(pack.textures) ? "Pack.textures" : "Pack.texture",
        `${textures.length} textures → generated model.`,
      );
    if ("generate_model" in pack) report.mapped("Pack.generate_model", "Model generated by the converter.");
    if (typeof pack.model === "string" && pack.model.trim())
      report.dropped(
        "Pack.model",
        "generated-wins",
        `${pack.model} ignored: the model is generated from Pack.textures.`,
      );
    baseModel = { bindingId: "model", json, key: "Pack.textures" };
  }
  if (baseModel) {
    const bound = bindModel(
      baseModel.key,
      baseModel.bindingId,
      typeof pack.model === "string" && !generated ? pack.model : null,
      baseModel.json,
      undefined,
      assets,
      plan,
      report,
      options,
      dialect,
      `${sourceId}.json`,
    );
    if (!bound) report.blocking = true;
  }
  for (const state of VARIANT_STATES) {
    const entries = variantEntries(pack, state);
    if (!entries.length) continue;
    // Sprint 182's rule, from its home: a using-state on its carriers, `damaged` on a damageable carrier or one with durability.
    const allowed =
      state === "damaged"
        ? damagedCarrierAllowed(document.carrier.material, document.dataComponents)
        : itemVariantCarriers(state).includes(document.carrier.material);
    if (!allowed) {
      const why =
        state === "damaged"
          ? `${document.carrier.material.slice(10)} has no durability: it needs a damageable carrier or minecraft:max_damage`
          : `the ${state} state only applies to ${itemVariantCarriers(state)
              .map((c) => c.slice(10))
              .join("/")}, not to ${document.carrier.material.slice(10)}`;
      for (const entry of entries) report.refused(entry.key, "variant-carrier", `${why}.`);
      continue;
    }
    const indexed = state === "pulling" || state === "damaged";
    const chosen = indexed ? entries : entries.slice(0, 1);
    chosen.forEach((entry, index) => {
      // Sprint 182's binding scheme, so a copy's first PATCH regenerates the same ids byte for byte.
      const bindingId = itemVariantBindingId({ state, ...(indexed ? { index } : {}) });
      const json =
        entry.role === "texture" ? { parent: "minecraft:item/generated", textures: { layer0: entry.ref } } : {};
      const bound = bindModel(
        entry.key,
        bindingId,
        entry.role === "model" ? entry.ref : null,
        json,
        bindingId,
        assets,
        plan,
        report,
        options,
        dialect,
        `${sourceId}_${state}${indexed ? `_${index}` : ""}.json`,
      );
      if (bound) variants.push({ state, ...(indexed ? { index } : {}), model: bindingId });
    });
  }
  convertOpenModel(pack, document, variants, assets, plan, report, options, dialect, sourceId);
  if ("custom_model_data" in pack)
    report.dropped("Pack.custom_model_data", "compiler-owned", "item_model is decided by the pack compiler.");
  for (const key of Object.keys(pack)) {
    if (["model", "textures", "texture", "generate_model", "parent_model", "custom_model_data"].includes(key)) continue;
    if (VARIANT_STATES.some((state) => key.startsWith(`${state}_`))) continue;
    if (OPEN_KEYS.includes(key)) continue;
    if (key === "emissive" || key.endsWith("_emissive"))
      report.dropped(`Pack.${key}`, "emissive", "Emissive textures are not rendered by vanilla.");
    else report.dropped(`Pack.${key}`, "unknown-key", "Unknown key, ignored.");
  }
  if (variants.length > ITEM_VARIANT_LIMIT) {
    // The truncated states leave nothing behind: their model bindings and the textures bound to them go too.
    const dropped = variants.splice(ITEM_VARIANT_LIMIT);
    const droppedModels = new Set(dropped.map((variant) => variant.model));
    for (let index = assets.length - 1; index >= 0; index -= 1) {
      const asset = assets[index]!;
      if (droppedModels.has(asset.id) || (asset.forModel !== undefined && droppedModels.has(asset.forModel)))
        assets.splice(index, 1);
    }
    for (let index = plan.length - 1; index >= 0; index -= 1) {
      const entry = plan[index]!;
      if (
        (entry.forModel !== undefined && droppedModels.has(entry.forModel)) ||
        (entry.role === "model" && !assets.some((asset) => asset.kind === "model" && asset.sha256 === entry.hash))
      )
        plan.splice(index, 1);
    }
    report.approximated(
      "Pack",
      "variant-limit",
      `At most ${ITEM_VARIANT_LIMIT} variants: ${dropped.map((variant) => (variant.index === undefined ? variant.state : `${variant.state} ${variant.index}`)).join(", ")} discarded.`,
    );
  }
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

const OPEN_KEYS = ["open_models", "open_model", "open_textures", "open_texture"];

/**
 * Storage-open models (ADR-0142). Nexo names no model for a furniture's open container, so the importer reads a Theatron key
 * beside the vendor ones: `Pack.open_model` (or `open_texture`, a generated model) is what furniture with `storage` shows
 * while a player has that storage open, like a vanilla chest's lid. A `door` keeps its own meaning (two click states, one
 * model), so beside one the key is reported and ignored, as it is on furniture without storage; beside another variant family
 * it is refused, since one Item has one family.
 */
function convertOpenModel(
  pack: Record<string, unknown>,
  document: ItemDraftBody,
  variants: ItemPresentationVariant[],
  assets: VariantBinding[],
  plan: AssetPlanEntry[],
  report: Report,
  options: ConvertOptions,
  dialect: ExternalItemDialect,
  sourceId: string,
): void {
  const entries = variantEntries(pack, "open");
  if (!entries.length) return;
  const profile = furnitureProfileOf(document.capabilities);
  const door =
    Array.isArray(profile?.states) && profile.states.some((state) => isRecord(state) && state.key === DOOR_OPEN);
  const skip = door
    ? ["door", "A door changes state on click and does not change model: open model ignored."]
    : !furnitureHasStorage(document.capabilities)
      ? ["no-storage", "Open model without furniture storage (Mechanics.furniture.storage): ignored."]
      : null;
  if (skip) {
    for (const entry of entries) report.dropped(entry.key, skip[0]!, skip[1]!);
    return;
  }
  if (variants.length) {
    for (const entry of entries)
      report.refused(entry.key, "variant-family", "The open model cannot sit beside other presentation variants.");
    return;
  }
  const [entry, ...rest] = entries;
  for (const extra of rest)
    report.dropped(extra.key, "one-model", "The open storage shows a single model: the first one.");
  const bindingId = itemVariantBindingId({ state: FURNITURE_STORAGE_OPEN_VARIANT });
  const json =
    entry!.role === "texture" ? { parent: "minecraft:item/generated", textures: { layer0: entry!.ref } } : {};
  if (
    !bindModel(
      entry!.key,
      bindingId,
      entry!.role === "model" ? entry!.ref : null,
      json,
      bindingId,
      assets,
      plan,
      report,
      options,
      dialect,
      `${sourceId}_open.json`,
    )
  )
    return;
  variants.push({ state: FURNITURE_STORAGE_OPEN_VARIANT, model: bindingId });
  const line = report.lines.find((candidate) => candidate.key === entry!.key && candidate.status === "mapped");
  if (line)
    line.detail = `${entry!.ref}: the lid opens while the storage is in use and closes again when the last player closes it.`;
}

function variantEntries(
  pack: Record<string, unknown>,
  state: string,
): Array<{ key: string; ref: string; role: "texture" | "model" }> {
  const out: Array<{ key: string; ref: string; role: "texture" | "model" }> = [];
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
  key: string,
  bindingId: string,
  modelRef: string | null,
  generatedJson: Record<string, unknown>,
  forModel: string | undefined,
  assets: VariantBinding[],
  plan: AssetPlanEntry[],
  report: Report,
  options: ConvertOptions,
  dialect: ExternalItemDialect,
  generatedName: string,
): boolean {
  let json: Record<string, unknown>;
  let entry: AssetPlanEntry;
  if (modelRef) {
    const found = resolveBundleAsset(options.bundle, modelRef, "model", dialect);
    if (!found) {
      report.add(
        key,
        "refused",
        "unresolved-asset",
        `Model ${modelRef} not found in the bundle or among the uploaded files.`,
      );
      return false;
    }
    if (found.file.sizeBytes > ITEM_PRESENTATION_LIMITS.modelBytes) {
      report.dropped(
        key,
        "asset-too-large",
        `Model ${modelRef} over ${ITEM_PRESENTATION_LIMITS.modelBytes / 1024} KiB: skipped.`,
      );
      return false;
    }
    if (!found.file.bytes) {
      report.add(key, "refused", "unresolved-asset", `Model ${modelRef}: bytes not available.`);
      return false;
    }
    try {
      json = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(found.file.bytes)) as Record<string, unknown>;
    } catch {
      report.refused(key, "unsupported-model", `Model ${modelRef}: invalid JSON.`);
      return false;
    }
    entry = {
      hash: found.file.sha256,
      contentType: "application/json",
      sizeBytes: found.file.sizeBytes,
      filename: found.path.split("/").pop()!,
      role: "model",
      bundlePath: found.path,
      bytes: found.file.bytes,
    };
  } else {
    json = generatedJson;
    const bytes = new TextEncoder().encode(JSON.stringify(json));
    entry = {
      hash: sha256Hex(bytes),
      contentType: "application/json",
      sizeBytes: bytes.byteLength,
      filename: generatedName,
      role: "model",
      bytes,
    };
  }
  const inspection = isRecord(json)
    ? inspectItemModelTextures(json)
    : { valid: false as const, code: "texture-map" as const };
  if (!inspection.valid) {
    report.refused(
      key,
      "unsupported-model",
      `Model ${modelRef ?? generatedName}: invalid texture references (${inspection.code}).`,
    );
    return false;
  }
  // The texture cap is per model (base and each variant on its own, Sprint 182); the 32 MiB item ceiling is the engine's.
  if (inspection.references.length > ITEM_PRESENTATION_LIMITS.textures) {
    report.refused(
      key,
      "texture-limit",
      `Model ${modelRef ?? generatedName}: ${inspection.references.length} textures, the maximum per model is ${ITEM_PRESENTATION_LIMITS.textures}.`,
    );
    return false;
  }
  if (!normalizeItemModel(json, `theatron:item/${options.slug}`)) {
    report.refused(
      key,
      "unsupported-model",
      `Model ${modelRef ?? generatedName}: unsupported geometry, UVs, rotations or parent.`,
    );
    return false;
  }
  if (inspection.inactiveOverrideReferences.length)
    report.dropped(
      `${key}.overrides`,
      "overrides",
      `${inspection.inactiveOverrideReferences.length} model overrides ignored: the states come from the variants.`,
    );
  const textures: VariantBinding[] = [];
  let slot = 0;
  for (const reference of inspection.references) {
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
    const id = forModel
      ? slot === 0
        ? `${forModel}_texture`
        : `${forModel}_texture_${slot}`
      : slot === 0
        ? "texture"
        : `texture_${slot}`;
    textures.push({
      id,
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
  if (!textures.length) {
    report.refused(key, "no-texture", `No texture of model ${modelRef ?? generatedName} resolved.`);
    return false;
  }
  const modelBinding: VariantBinding = { id: bindingId, kind: "model", assetId: entry.hash, sha256: entry.hash };
  // The tenant editor writes base textures before the base model and each variant as model then textures.
  if (forModel) assets.push(modelBinding, ...textures);
  else assets.push(...textures, modelBinding);
  plan.push(entry);
  report.mapped(
    key,
    `${modelRef ?? "generated model"} with ${textures.length} textures${forModel ? ` (variant ${forModel.slice("variant_".length)})` : ""}.`,
  );
  return true;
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

function convertComponents(components: Record<string, unknown>, document: ItemDraftBody, report: Report): void {
  const set = (key: string, value: ContentPropertyValue) => {
    document.dataComponents[`minecraft:${key}` as NamespacedKey] = value;
  };
  let foodEffects: Record<string, unknown>[] = [];
  let foodSeconds: number | undefined;
  for (const [name, raw] of Object.entries(components)) {
    const key = `Components.${name}`;
    const value = isRecord(raw) && "value" in raw && Object.keys(raw).length === 1 ? raw.value : raw;
    switch (name) {
      case "durability":
      case "max_damage":
        if (int(value)) {
          set("max_damage", { type: "integer", value: value });
          report.mapped(key, "minecraft:max_damage.");
        } else report.refused(key, "invalid-value", "Not an integer value.");
        break;
      case "damage":
        if (int(value)) {
          set("damage", { type: "integer", value });
          report.mapped(key, "minecraft:damage.");
        } else report.refused(key, "invalid-value", "Not an integer value.");
        break;
      case "max_stack_size":
        if (int(value)) {
          set("max_stack_size", { type: "integer", value: Math.min(99, Math.max(1, value)) });
          report.mapped(key, "minecraft:max_stack_size.");
        } else report.refused(key, "invalid-value", "Not an integer value.");
        break;
      case "enchantable":
        if (int(value)) {
          set("enchantable", { type: "integer", value });
          report.mapped(key, "minecraft:enchantable.");
        } else report.refused(key, "invalid-value", "Not an integer value.");
        break;
      case "rarity":
        if (typeof value === "string") {
          set("rarity", { type: "namespaced-key", value: namespaced(value) });
          report.mapped(key, "minecraft:rarity.");
        }
        break;
      case "enchantment_glint_override":
        if (typeof value === "boolean") {
          set("enchantment_glint_override", { type: "boolean", value });
          report.mapped(key, "minecraft:enchantment_glint_override.");
        }
        break;
      case "unbreakable":
        if (value === true || isRecord(value)) {
          set("unbreakable", { type: "flag" });
          report.mapped(key, "minecraft:unbreakable.");
        }
        break;
      case "food":
        if (isRecord(value)) {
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
            foodEffects = convertConsumeEffects(
              Array.isArray(value.effects) ? value.effects : { APPLY_EFFECTS: value.effects },
              `${key}.effects`,
              report,
            );
          if (value.eat_seconds !== undefined) foodSeconds = durationSeconds(value.eat_seconds);
          report.mapped(key, "minecraft:food.");
        }
        break;
      case "consumable":
        if (isRecord(value)) {
          const effects = convertConsumeEffects(value.effects, `${key}.effects`, report);
          set("consumable", { type: "object", value: consumableValue(value, effects) });
          report.mapped(
            key,
            effects.length ? `minecraft:consumable with ${effects.length} effects.` : "minecraft:consumable.",
          );
        }
        break;
      case "use_cooldown":
        if (isRecord(value)) {
          set("use_cooldown", {
            type: "object",
            value: compact({
              seconds: value.seconds,
              group: typeof value.group === "string" ? namespaced(value.group) : undefined,
            }),
          });
          report.mapped(key, "minecraft:use_cooldown.");
        }
        break;
      case "use_remainder": {
        // The runtime accepts only a remainder published with the item (`rejectMissingRemainders`): a vanilla
        // material has no Definition there, and another vendor item cannot be carried by a copy.
        const remainder =
          typeof value === "string"
            ? value
            : isRecord(value)
              ? (value.item ?? value.minecraft_type ?? value.id)
              : undefined;
        if (typeof remainder !== "string" || !remainder.trim())
          report.refused(key, "invalid-remainder", "The use remainder does not name a readable item.");
        else if (isItemMaterial(materialKey(remainder)))
          report.refused(
            key,
            "vanilla-remainder",
            `The use remainder ${materialKey(remainder)} is a vanilla material: runtime v1 only accepts an item from the same publication.`,
          );
        else report.refused(key, "cross-item-reference", "The use remainder names another item in the deployment.");
        break;
      }
      case "equippable":
        if (isRecord(value)) {
          const slot = slotKey(value.slot);
          set("equippable", { type: "object", value: { slot } });
          if (value.model)
            report.approximated(key, "equipment-model", `Slot ${slot}; the equipment model is not converted.`);
          else report.mapped(key, `minecraft:equippable (${slot}).`);
        }
        break;
      case "tool":
        if (isRecord(value)) {
          set("tool", { type: "object", value: toolComponent(value) });
          report.mapped(key, "minecraft:tool.");
        }
        break;
      case "repairable": {
        const items = isRecord(value) ? (value.items ?? value.materials) : value;
        if (Array.isArray(items)) {
          set("repairable", {
            type: "object",
            value: { materials: items.filter((m): m is string => typeof m === "string").map(materialKey) },
          });
          report.mapped(key, "minecraft:repairable.");
        }
        break;
      }
      case "jukebox_playable": {
        const song = isRecord(value) ? (value.song_key ?? value.song) : value;
        if (typeof song === "string") {
          set("jukebox_playable", { type: "namespaced-key", value: namespaced(song) });
          report.mapped(key, "minecraft:jukebox_playable.");
        }
        break;
      }
      case "damage_resistant": {
        const tag = isRecord(value) ? (value.types ?? value.tag) : value;
        if (typeof tag === "string") {
          set("damage_resistant", { type: "namespaced-key", value: namespaced(tag.replace(/^#/, "")) });
          report.mapped(key, "minecraft:damage_resistant.");
        }
        break;
      }
      case "item_model":
      case "custom_model_data":
        report.dropped(key, "compiler-owned", "Decided by the pack compiler.");
        break;
      default:
        if (REFUSED_COMPONENTS.has(name)) report.refused(key, "unsupported-component", `${name} is not in runtime v1.`);
        else report.dropped(key, "unknown-key", "Unknown component, ignored.");
    }
  }
  // A food without its own consumable still has to be eaten: its effects and eat time land on a default one.
  if (!document.dataComponents["minecraft:food"]) return;
  const consumable = document.dataComponents["minecraft:consumable"];
  if (consumable?.type === "object") {
    if (foodEffects.length)
      (consumable.value as { effects: unknown[] }).effects.push(
        ...foodEffects.slice(0, 16 - (consumable.value as { effects: unknown[] }).effects.length),
      );
  } else if (foodEffects.length || foodSeconds !== undefined) {
    set("consumable", {
      type: "object",
      value: consumableValue(foodSeconds === undefined ? {} : { consume_seconds: foodSeconds }, foodEffects),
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
  const match = typeof raw === "string" ? /^\s*(\d+(?:\.\d+)?)\s*([tsm]?)\s*$/i.exec(raw) : null;
  if (!match) return undefined;
  const amount = Number(match[1]);
  const unit = match[2]!.toLowerCase();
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
    const type = rawType
      .toLowerCase()
      .replace(/^minecraft:/, "")
      .replaceAll("-", "_");
    const at = `${key}.${Array.isArray(raw) ? index : rawType}`;
    const body = isRecord(config) ? config : {};
    if (type === "apply_effects" || type === "apply_status_effects") {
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
      for (const [probability, effects] of byProbability)
        out.push({ type: "apply-status-effects", probability, effects });
    } else if (type === "remove_effects" || type === "remove_status_effects") {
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
      if (effects.length) out.push({ type: "remove-status-effects", effects });
      else report.dropped(at, "invalid-value", "No effect to remove.");
    } else if (type === "clear_all_effects" || type === "clear_all_status_effects")
      out.push({ type: "clear-all-status-effects" });
    else if (type === "teleport_randomly")
      out.push({ type: "teleport-randomly", diameter: Math.min(256, Math.max(0, num(body.diameter, 16))) });
    else if (type === "play_sound") {
      if (typeof body.sound === "string") out.push({ type: "play-sound", sound: namespaced(body.sound.toLowerCase()) });
      else report.dropped(at, "invalid-value", "Missing sound.");
    } else report.dropped(at, "unknown-key", `Unknown consumable effect ${rawType}, ignored.`);
  });
  return out.slice(0, 16);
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

function convertMechanics(
  mechanics: Record<string, unknown>,
  document: ItemDraftBody,
  report: Report,
  itemKey: string,
  dialect: ExternalItemDialect,
): void {
  const bindings: ItemInteractionBinding[] = [];
  const capabilities: ContentCapabilityV2[] = [];
  const presets: ItemMechanicPreset[] = [];
  const capability = (id: string, config: Record<string, unknown>) => {
    if (!capabilities.some((c) => c.id === id)) capabilities.push({ id: id as NamespacedKey, version: 1, config });
  };
  const num = (value: unknown, fallback: number) =>
    typeof value === "number" && Number.isFinite(value) ? value : fallback;
  const seconds = (config: Record<string, unknown>, ...keys: string[]) => {
    for (const key of keys) if (typeof config[key] === "number") return config[key] as number;
    return 0;
  };
  for (const [name, raw] of Object.entries(mechanics)) {
    const key = `Mechanics.${name}`;
    const config = isRecord(raw) ? raw : {};
    switch (name) {
      case "durability": {
        const value = config.value ?? raw;
        if (int(value)) {
          document.dataComponents["minecraft:max_damage"] = { type: "integer", value };
          report.mapped(key, "minecraft:max_damage.");
        } else report.refused(key, "invalid-value", "Not an integer value.");
        break;
      }
      case "food":
        document.dataComponents["minecraft:food"] = {
          type: "object",
          value: compact({ nutrition: config.hunger ?? config.nutrition, saturation: config.saturation }),
        };
        if (!document.dataComponents["minecraft:consumable"])
          document.dataComponents["minecraft:consumable"] = { type: "object", value: consumableValue({}, []) };
        report.mapped(key, "minecraft:food + minecraft:consumable.");
        break;
      case "bottledexp": {
        const builder = new ItemGraphBuilder(itemKey, "import:bottledexp").root("theatron:item.interact", {
          hand: "main",
          button: "right",
          target: "any",
        });
        builder.action("theatron:item.bottle-experience", {
          item: { kind: "theatron:item", key: itemKey },
          bottles: 1,
          pointsPerBottle: Math.min(1000, Math.max(7, Math.round(num(config.ratio, 1) * 7))),
        });
        bindings.push(builder.build({ cooldownTicks: Math.round(seconds(config, "cooldown") / 50) }));
        report.approximated(
          key,
          "bottle-experience",
          "One bottling per use; the ratio is expressed in points per bottle.",
        );
        break;
      }
      case "lifeleech":
        presets.push({ version: 1, type: "lifeleech", cooldownSeconds: 0, hearts: num(config.amount, 1) / 2 });
        report.approximated(key, "lifeleech", "Limited by the actual damage and the missing health (Sprint 133).");
        break;
      case "bleeding":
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
        break;
      case "knockback_strike":
        presets.push({
          version: 1,
          type: "combo",
          cooldownSeconds: seconds(config, "cooldown") / 1000,
          hits: Math.max(1, Math.round(num(config.hits, 3))),
          windowSeconds: num(config.delay, 2000) / 1000,
          horizontal: num(config.horizontal, 1),
          vertical: num(config.vertical, 0.3),
        });
        report.mapped(key, "theatron:combat.combo.");
        break;
      case "spear_lunge":
        presets.push({
          version: 1,
          type: "charged-thrust",
          cooldownSeconds: seconds(config, "cooldown") / 1000,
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
        break;
      case "spell":
        for (const [spell, spellRaw] of Object.entries(config)) {
          const spellConfig = isRecord(spellRaw) ? spellRaw : {};
          const spellKey = `${key}.${spell}`;
          if (spell === "thor") {
            presets.push({
              version: 1,
              type: "lightning",
              cooldownSeconds: seconds(spellConfig, "delay", "cooldown") / 1000,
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
              cooldownSeconds: seconds(spellConfig, "delay", "cooldown") / 1000,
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
              cooldownSeconds: seconds(spellConfig, "delay", "cooldown") / 1000,
              range: Math.max(1, num(spellConfig.length ?? spellConfig.range, 3)),
              angle: 90,
              maxTargets: 3,
              damageHearts: num(spellConfig.damage, 4) / 2,
            });
            report.approximated(
              spellKey,
              "cone",
              "A filtered cone instead of the beam; the visuals are not converted.",
            );
          } else report.refused(spellKey, "unsupported-spell", `Spell ${spell} not supported.`);
        }
        break;
      case "bigmining": {
        const radius = Math.min(4, Math.max(0, Math.round(num(config.radius, 1))));
        const depth = Math.min(3, Math.max(1, Math.round(num(config.depth, 1))));
        presets.push({ version: 1, type: "area-mining", cooldownSeconds: 0, radius, depth, family: "any" });
        if (radius !== config.radius || depth !== config.depth)
          report.approximated(key, "clamped", `Radius ${radius}, depth ${depth} (limits 4/3).`);
        else report.mapped(key, "theatron:farming.area-mining.");
        break;
      }
      case "harvesting":
        presets.push({
          version: 1,
          type: "harvest-replant",
          cooldownSeconds: 0,
          radius: Math.min(4, Math.max(0, Math.round(num(config.radius, 1)))),
          height: Math.min(4, Math.max(0, Math.round(num(config.height, 0)))),
          crops: ["wheat", "carrots", "potatoes", "beetroots", "netherWart"],
          replant: "inventory",
        });
        report.mapped(key, "theatron:farming.harvest.");
        break;
      case "watering": {
        const builder = new ItemGraphBuilder(itemKey, "import:watering").root("theatron:item.interact", {
          hand: "main",
          button: "right",
          target: "block",
        });
        builder.action("theatron:farming.water", {
          radius: Math.min(4, Math.max(0, Math.round(num(config.radius, 1)))),
          moisture: 7,
        });
        bindings.push(builder.build());
        report.mapped(key, "theatron:farming.water.");
        break;
      }
      case "smelting":
        capability("theatron:smelting", {});
        report.mapped(key, "capability theatron:smelting.");
        break;
      case "bedrockbreak":
        capability(
          "theatron:bedrock-breaking",
          compact({
            materials: ["minecraft:bedrock"],
            breakTicks: Math.min(1200, Math.max(1, Math.round(num(config.hardness, 5) * 20))),
            dropChance: typeof config.probability === "number" ? config.probability : undefined,
          }),
        );
        report.mapped(key, "capability theatron:bedrock-breaking.");
        break;
      case "armor_effects": {
        const effects = Object.entries(config)
          .filter(([, v]) => isRecord(v))
          .slice(0, 8)
          .map(([effect, v]) =>
            compact({ effect: namespaced(effect), amplifier: (v as Record<string, unknown>).amplifier }),
          );
        if (effects.length) {
          capability("theatron:equipped-effects", { effects });
          report.mapped(key, "capability theatron:equipped-effects.");
        } else report.refused(key, "invalid-value", "No valid effect.");
        break;
      }
      case "backpack":
        capability("theatron:backpack", { rows: Math.min(6, Math.max(1, Math.round(num(config.rows, 3)))) });
        report.mapped(key, "capability theatron:backpack.");
        break;
      case "soulbound":
        capability(
          "theatron:soulbound",
          compact({
            loseChance:
              typeof config.lose_chance === "number"
                ? Math.min(1, Math.max(0, config.lose_chance > 1 ? config.lose_chance / 100 : config.lose_chance))
                : undefined,
          }),
        );
        report.mapped(key, "capability theatron:soulbound.");
        break;
      case "repair": {
        const builder = new ItemGraphBuilder(itemKey, "import:repair").root("theatron:item.interact", {
          hand: "main",
          button: "right",
          target: "any",
        });
        bindings.push(builder.build());
        capability("theatron:repair-action", { bindingId: "import:repair" });
        report.approximated(key, "repair-action", "Repair on use; ratio and material not converted.");
        break;
      }
      case "efficiency":
        document.dataComponents["minecraft:tool"] = {
          type: "object",
          value: { defaultMiningSpeed: num(config.amount ?? config.value, 1) },
        };
        report.approximated(key, "tool", "Mining speed as minecraft:tool.");
        break;
      case "itemtype": {
        const type = typeof config.value === "string" ? config.value : typeof raw === "string" ? raw : "";
        if (type) {
          capability("theatron:tool-class", {
            classKey: `theatron:${type.toLowerCase().replace(/[^a-z0-9_.-]/g, "_")}`,
          });
          report.approximated(key, "tool-class", `Class theatron:${type.toLowerCase()}.`);
        } else report.refused(key, "invalid-value", "Missing type.");
        break;
      }
      case "misc": {
        const MISC: Record<string, (value: unknown) => [string, unknown] | null> = {
          disable_vanilla_interactions: (v) => ["disableVanillaInteractions", v],
          allow_in_vanilla_recipes: (v) => ["allowInVanillaRecipes", v],
          can_compost: (v) => ["compostable", v],
          can_strip_logs: (v) => ["canStripLogs", v],
          piglin_ignore: (v) => ["piglinsIgnoreWhenEquipped", v],
          prevent_renaming: (v) => ["preventRenaming", v],
          immune_to_cactus: (v) => (typeof v === "boolean" ? ["breaksFromCactus", !v] : null),
        };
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
          const mapped = MISC[sub]?.(value);
          if (mapped && typeof mapped[1] === "boolean") {
            policy[mapped[0]] = mapped[1];
            report.mapped(subKey, `vanilla-policy.${mapped[0]}.`);
          } else if (mapped) report.refused(subKey, "invalid-value", "Not a boolean value.");
          else report.dropped(subKey, "unknown-key", "Unknown rule, ignored.");
        }
        if (Object.keys(policy).length) capability("theatron:vanilla-policy", policy);
        break;
      }
      case "block":
      case "noteblock":
      case "stringblock":
      case "chorusblock": {
        const shape = name === "stringblock" ? "string" : name === "chorusblock" ? "chorus" : "full";
        capability("theatron:block", { shape });
        report.approximated(
          key,
          "block-profile",
          `Block ${shape}; custom sounds, hardness and drops not converted (Sprint 134).`,
        );
        break;
      }
      case "furniture": {
        const furniture = convertFurniture(key, config, itemKey, report);
        if (!furniture) break;
        capabilities.push(furniture.capability);
        bindings.push(...furniture.bindings);
        furniture.clickActions.forEach(({ key: at, entry }, index) =>
          convertActions(at, entry, bindings, report, itemKey, `import:furniture-click-${index + 1}`, true),
        );
        break;
      }
      case "hat":
        document.dataComponents["minecraft:equippable"] = { type: "object", value: { slot: "head" } };
        report.approximated(key, "equippable", "Wearable on the head; the hat renders as vanilla.");
        break;
      case "musicdisc": {
        const song = config.song ?? config.song_key;
        if (typeof song === "string") {
          document.dataComponents["minecraft:jukebox_playable"] = { type: "namespaced-key", value: namespaced(song) };
          report.mapped(key, "minecraft:jukebox_playable.");
        } else report.refused(key, "invalid-value", "Missing song.");
        break;
      }
      case "clickaction":
        convertActions(`${key}`, { event: "CLICK", ...config }, bindings, report, itemKey, "import:clickaction");
        break;
      case "commands": {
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
        break;
      }
      case "custom":
        for (const [entryName, entryRaw] of Object.entries(config))
          convertActions(
            `${key}.${entryName}`,
            isRecord(entryRaw) ? entryRaw : {},
            bindings,
            report,
            itemKey,
            `import:${entryName.toLowerCase().replace(/[^a-z0-9_.-]/g, "_")}`,
          );
        break;
      default:
        if (REFUSED_MECHANICS.has(name))
          report.refused(key, "unsupported-mechanic", `${name} needs a runtime or a provider Theatron does not have.`);
        else report.dropped(key, "unknown-key", "Unknown mechanic, ignored.");
    }
  }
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
  if (coexistence.length) {
    capabilities.splice(
      capabilities.findIndex((c) => c.id === FURNITURE_CAPABILITY),
      1,
    );
    for (let index = bindings.length - 1; index >= 0; index -= 1)
      if (itemBindingPlacedRoot(bindings[index]) !== undefined) bindings.splice(index, 1);
    report.retract("Mechanics.furniture");
    report.refused("Mechanics.furniture", "furniture-stateful", `Furniture removed: ${coexistence[0]!.message}`);
  }
  if (bindings.length) document.interactions = bindings;
  else delete document.interactions;
  document.capabilities = capabilities;
  void dialect;
}

function toList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((v): v is string => typeof v === "string")
    : typeof value === "string"
      ? [value]
      : [];
}

const ACTION = /^\[(\w+)\]\s*(.*)$/s;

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
  // Drop and pickup are held-item roots like the rest (182's publication requires the admission wired from their details).
  if (placed) builder.root(FURNITURE_INTERACT_ROOT, {}, false);
  else if (event === "DROP") builder.root(DROP_ROOT);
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
  let emitted = 0;
  actions.forEach((line, index) => {
    const match = ACTION.exec(line.trim());
    const actionKey = `${key}.actions.${index}`;
    if (!match) {
      report.refused(actionKey, "unknown-action", `Unrecognized action: ${line.slice(0, 80)}`);
      return;
    }
    const type = match[1]!.toLowerCase();
    const text = match[2]!;
    if (type === "message") {
      builder.action("theatron:player.message", { message: hasLegacyCodes(text) ? legacyToMiniMessage(text) : text });
      report.mapped(actionKey, "theatron:player.message.");
      emitted += 1;
    } else if (type === "actionbar") {
      builder.action("theatron:player.actionbar", { text: hasLegacyCodes(text) ? legacyToMiniMessage(text) : text });
      report.mapped(actionKey, "theatron:player.actionbar.");
      emitted += 1;
    } else if (type === "sound") {
      const [sound, volume, pitch] = text.split(/[;,\s]+/);
      builder.action(
        "theatron:player.sound",
        compact({
          soundKey: namespaced(String(sound ?? "").toLowerCase()),
          volume: volume && Number.isFinite(Number(volume)) ? String(Number(volume)) : undefined,
          pitch: pitch && Number.isFinite(Number(pitch)) ? String(Number(pitch)) : undefined,
        }),
      );
      report.mapped(actionKey, "theatron:player.sound.");
      emitted += 1;
    } else if (type === "console" || type === "player") {
      const unknown = unknownCommandPlaceholders(text);
      if (unknown.length) {
        report.refused(actionKey, "unknown-placeholder", `Placeholders without a typed value: ${unknown.join(", ")}.`);
        return;
      }
      builder.command(text, type);
      report.commands.push({ sender: type, line: text, source: actionKey });
      report.mapped(actionKey, `theatron:player.command (${type}).`);
      emitted += 1;
    } else report.refused(actionKey, "unknown-action", `Action [${type}] not supported.`);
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
  report.mapped(
    key,
    `${emitted} actions on ${event === "DROP" ? "theatron:item.drop" : event === "PICKUP" ? "theatron:item.pickup" : "theatron:item.interact"}.`,
  );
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
  const ingredient = (value: unknown, at: string): RecipeIngredient | null => {
    if (!isRecord(value)) return null;
    if (typeof value.minecraft_type === "string" || typeof value.minecraft_id === "string")
      return { type: "material", material: materialKey(String(value.minecraft_type ?? value.minecraft_id)) };
    if (typeof value.tag === "string" || typeof value.minecraft_tag === "string")
      return { type: "tag", tag: namespaced(String(value.tag ?? value.minecraft_tag).replace(/^#/, "")) };
    if (typeof value.oraxen_item === "string" || typeof value.nexo_item === "string") {
      report.refused(
        at,
        "cross-item-ingredient",
        "Ingredient naming another item in the bundle: the recipe is removed.",
      );
      return null;
    }
    if (
      typeof value.crucible_item === "string" ||
      typeof value.ecoitem_id === "string" ||
      Object.keys(value).some((k) => k.startsWith("mmoitems"))
    ) {
      report.refused(at, "provider-ingredient", "Ingredient from another plugin: the recipe is removed.");
      return null;
    }
    return null;
  };
  const common = {
    id,
    ...(amount ? { resultAmount: amount } : {}),
    ...(typeof raw.permission === "string" ? { permission: raw.permission } : {}),
  };
  if (family === "shaped") {
    const shape = Array.isArray(raw.shape) ? raw.shape.filter((r): r is string => typeof r === "string") : [];
    const ingredients: Record<string, RecipeIngredient> = {};
    for (const [symbol, value] of Object.entries(isRecord(raw.ingredients) ? raw.ingredients : {})) {
      const converted = ingredient(value, `${key}.ingredients.${symbol}`);
      if (!converted) return [];
      ingredients[symbol] = converted;
    }
    report.mapped(key, "Shaped recipe.");
    return [{ ...common, type: "shaped", shape, ingredients }];
  }
  if (family === "shapeless") {
    const list = isRecord(raw.ingredients)
      ? Object.values(raw.ingredients)
      : Array.isArray(raw.ingredients)
        ? raw.ingredients
        : [];
    const ingredients: Array<RecipeIngredient & { amount?: number }> = [];
    for (const [index, value] of list.entries()) {
      const converted = ingredient(value, `${key}.ingredients.${index}`);
      if (!converted) return [];
      ingredients.push({
        ...converted,
        ...(isRecord(value) && typeof value.amount === "number" ? { amount: value.amount } : {}),
      });
    }
    report.mapped(key, "Shapeless recipe.");
    return [{ ...common, type: "shapeless", ingredients }];
  }
  const input = ingredient(raw.input ?? raw.ingredient, `${key}.input`);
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

// ---------------------------------------------------------------------------------------------

function int(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value);
}
function compact<T extends Record<string, unknown>>(value: T): Record<string, unknown> {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined && v !== null));
}

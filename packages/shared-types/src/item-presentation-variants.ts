import { isRecord } from "./is-record";
/**
 * Presentation Variants (ADR-0138, Sprint 182): one model per client-side state of a carrier, resolved by the pack's
 * item-definition selector tree. The document names ordered models; thresholds, selector trees and paths are the
 * compiler's. This module owns the states, the carriers that may show them and the shared validator every layer runs.
 *
 * Storage-open models (ADR-0142, Sprint 187): a `furniture-storage-open` variant is the model a placed furniture shows while
 * a player has its storage open, as a vanilla chest lifts its lid. The plugin writes a reserved `custom_model_data` string on
 * the display item while the storage is viewed; the pack selects on it. The held Item and the closed furniture show the base.
 */
import type { ContentAssetBindingV2 } from "./content-definition-v2";
import { furnitureHasStorage } from "./furniture-profile";
import { ITEM_PRESENTATION_LIMITS } from "./item-presentation";

export const ITEM_VARIANT_STATES = [
  "pulling",
  "charged",
  "firework",
  "blocking",
  "cast",
  "damaged",
  "furniture-storage-open",
] as const;
export type ItemVariantState = (typeof ITEM_VARIANT_STATES)[number];

/** The model a placed furniture shows while its storage is viewed (ADR-0142); transient, never a profile state. */
export const FURNITURE_STORAGE_OPEN_VARIANT = "furniture-storage-open" satisfies ItemVariantState;

/**
 * The `custom_model_data` string (index 0) the plugin writes on a display while its storage is viewed and the pack selects on.
 * Pinned, with the state, in `fixtures/item-presentation-variants/contract.json`, which the compiler's and the plugin's tests
 * read too.
 */
export const FURNITURE_STORAGE_OPEN_MODEL_STRING = "theatron:furniture_storage_open";

export interface ItemPresentationVariant {
  state: ItemVariantState;
  /** 0-based and contiguous for the ordered states (`pulling`, `damaged`); forbidden on the others. */
  index?: number;
  /** The id of an `assets[]` binding of kind `model`. */
  model: string;
}

/** The binding id of one variant's model: `variant_<state>[_<index>]`, the same from the Custom Item API and the importer. */
export function itemVariantBindingId(variant: Pick<ItemPresentationVariant, "state" | "index">): string {
  return variant.index === undefined ? `variant_${variant.state}` : `variant_${variant.state}_${variant.index}`;
}

/** An Item holds at most this many variants; each variant model obeys the ordinary model limits. */
export const ITEM_VARIANT_LIMIT = 16;

/**
 * Asset bindings one Item may declare: the base model and each variant model, every one with its
 * own textures. The 32 MiB per-Item byte ceiling still bounds what these bindings may weigh.
 */
export const ITEM_ASSET_BINDING_LIMIT = (ITEM_VARIANT_LIMIT + 1) * (ITEM_PRESENTATION_LIMITS.textures + 1);

/** The states whose selector reads an in-use property: exclusive with `damaged` on one Item. */
export const ITEM_USING_STATES: readonly ItemVariantState[] = ["pulling", "charged", "firework", "blocking", "cast"];
/** The states that order several models; `index` is required and contiguous. */
export const ITEM_ORDERED_STATES: readonly ItemVariantState[] = ["pulling", "damaged"];

const STATE_CARRIERS: Record<Exclude<ItemVariantState, "damaged" | "furniture-storage-open">, readonly string[]> = {
  pulling: ["minecraft:bow", "minecraft:crossbow"],
  charged: ["minecraft:crossbow"],
  firework: ["minecraft:crossbow"],
  blocking: ["minecraft:shield"],
  cast: ["minecraft:fishing_rod"],
};

/**
 * Vanilla 1.21.4 items with durability: a `damaged` family renders on them without an authored `minecraft:max_damage`.
 * Tools and armor by tier, plus the single-material damageables.
 */
export const DAMAGEABLE_ITEM_CARRIERS: ReadonlySet<string> = new Set([
  ...["wooden", "stone", "iron", "golden", "diamond", "netherite"].flatMap((tier) =>
    ["sword", "pickaxe", "axe", "shovel", "hoe"].map((tool) => `minecraft:${tier}_${tool}`),
  ),
  ...["leather", "chainmail", "iron", "golden", "diamond", "netherite"].flatMap((tier) =>
    ["helmet", "chestplate", "leggings", "boots"].map((piece) => `minecraft:${tier}_${piece}`),
  ),
  "minecraft:turtle_helmet",
  "minecraft:elytra",
  "minecraft:bow",
  "minecraft:crossbow",
  "minecraft:trident",
  "minecraft:mace",
  "minecraft:shield",
  "minecraft:fishing_rod",
  "minecraft:flint_and_steel",
  "minecraft:shears",
  "minecraft:brush",
  "minecraft:carrot_on_a_stick",
  "minecraft:warped_fungus_on_a_stick",
]);

export function isItemVariantState(value: unknown): value is ItemVariantState {
  return typeof value === "string" && (ITEM_VARIANT_STATES as readonly string[]).includes(value);
}

/**
 * The carriers a state may appear on. `damaged` is answered by `damagedCarrierAllowed` instead; `furniture-storage-open`
 * renders on any carrier (the placed display is an item display) and is gated by the Item's furniture storage.
 */
export function itemVariantCarriers(
  state: Exclude<ItemVariantState, "damaged" | "furniture-storage-open">,
): readonly string[] {
  return STATE_CARRIERS[state];
}

export function damagedCarrierAllowed(material: string, dataComponents: Record<string, unknown> | undefined): boolean {
  if (DAMAGEABLE_ITEM_CARRIERS.has(material)) return true;
  const maxDamage = dataComponents?.["minecraft:max_damage"];
  return (
    isRecord(maxDamage) &&
    maxDamage.type === "integer" &&
    Number.isInteger(maxDamage.value) &&
    Number(maxDamage.value) > 0
  );
}

/**
 * The thresholds the compiler emits for `count` ordered states, never authored. Three pulling states use the vanilla
 * thresholds of their carrier so a vendor bow draws like the vanilla one; otherwise `i / N`. `damaged` puts the base
 * model below the first threshold, so `N` states split `(0, 1]` into `N + 1` bands.
 */
export function itemVariantThresholds(state: "pulling" | "damaged", carrier: string, count: number): number[] {
  if (state === "pulling" && count === 3) {
    if (carrier === "minecraft:bow") return [0, 0.65, 0.9];
    if (carrier === "minecraft:crossbow") return [0, 0.58, 1];
  }
  return Array.from({ length: count }, (_value, index) =>
    state === "damaged" ? (index + 1) / (count + 1) : index / count,
  );
}

export interface ItemVariantIssue {
  path: string;
  code: string;
  message: string;
}

/** The model binding ids `variants[]` name: those models are variant models, every other model is the base. */
export function itemVariantModelIds(variants: readonly unknown[] | undefined): Set<string> {
  const ids = new Set<string>();
  for (const variant of variants ?? [])
    if (isRecord(variant) && typeof variant.model === "string") ids.add(variant.model);
  return ids;
}

/**
 * Every rule of ADR-0138 "States and carriers" and of ADR-0142, with codes prefixed `presentation.variant.`. `assets` are
 * the Item's bindings as authored (already shape-checked by the caller); `carrier` its material; `dataComponents` its
 * components; `capabilities` its capabilities, whose furniture storage gates `furniture-storage-open`.
 */
export function validateItemPresentationVariants(input: {
  variants: unknown;
  carrier: string;
  dataComponents?: Record<string, unknown>;
  assets: readonly unknown[];
  capabilities?: readonly unknown[];
}): ItemVariantIssue[] {
  const issues: ItemVariantIssue[] = [];
  const issue = (path: string, code: string, message: string) =>
    issues.push({ path, code: `presentation.variant.${code}`, message });
  const bindings = input.assets.filter(isRecord) as Array<Record<string, unknown> & Partial<ContentAssetBindingV2>>;
  const modelIds = new Set(
    bindings
      .filter((asset) => asset.kind === "model" && typeof asset.id === "string")
      .map((asset) => asset.id as string),
  );
  const variantModels = itemVariantModelIds(Array.isArray(input.variants) ? input.variants : undefined);
  // A texture with `forModel` belongs to a variant model; a dangling one is refused even when no variants exist.
  bindings.forEach((asset, index) => {
    if (asset.forModel === undefined) return;
    if (asset.kind !== "texture")
      issue(`assets.${index}.forModel`, "for-model", "Only a texture binding names the variant model it belongs to.");
    else if (typeof asset.forModel !== "string" || !variantModels.has(asset.forModel))
      issue(
        `assets.${index}.forModel`,
        "for-model",
        `Texture "${asset.id}" names a variant model that no variant declares.`,
      );
  });
  if (input.variants === undefined) {
    if (modelIds.size > 1) issue("assets", "model", "Only one model asset can be bound to an Item without variants.");
    return issues;
  }
  if (!Array.isArray(input.variants)) {
    issue("presentation.variants", "type", "Variants must be an array.");
    return issues;
  }
  if (input.variants.length > ITEM_VARIANT_LIMIT)
    issue("presentation.variants", "limit", `At most ${ITEM_VARIANT_LIMIT} presentation variants are allowed.`);
  const baseModels = [...modelIds].filter((id) => !variantModels.has(id));
  if (baseModels.length > 1) issue("assets", "model", "Only one base model can be bound beside the variant models.");
  const seen = new Set<string>();
  const ordered = new Map<ItemVariantState, number[]>();
  const families = new Set<"using" | "damaged" | "furniture">();
  input.variants.forEach((variant, position) => {
    const path = `presentation.variants.${position}`;
    if (!isRecord(variant)) {
      issue(path, "type", "Variant must be an object.");
      return;
    }
    for (const key of Object.keys(variant))
      if (!["state", "index", "model"].includes(key)) issue(`${path}.${key}`, "type", "Unknown variant field.");
    if (!isItemVariantState(variant.state)) {
      issue(`${path}.state`, "state", `Unknown variant state "${String(variant.state)}".`);
      return;
    }
    const state = variant.state;
    families.add(state === "damaged" ? "damaged" : state === FURNITURE_STORAGE_OPEN_VARIANT ? "furniture" : "using");
    if (state === FURNITURE_STORAGE_OPEN_VARIANT) {
      if (!furnitureHasStorage(input.capabilities))
        issue(
          `${path}.state`,
          "furniture-storage",
          "Only furniture with storage shows a model while its storage is open.",
        );
    } else if (state === "damaged") {
      if (!damagedCarrierAllowed(input.carrier, input.dataComponents))
        issue(
          `${path}.state`,
          "carrier",
          `State "damaged" needs a damageable carrier or minecraft:max_damage; ${input.carrier} has neither.`,
        );
    } else if (!itemVariantCarriers(state).includes(input.carrier)) {
      issue(
        `${path}.state`,
        "carrier",
        `State "${state}" is not rendered on ${input.carrier}; it needs ${itemVariantCarriers(state).join(" or ")}.`,
      );
    }
    if (ITEM_ORDERED_STATES.includes(state)) {
      if (!Number.isInteger(variant.index) || Number(variant.index) < 0 || Number(variant.index) >= ITEM_VARIANT_LIMIT)
        issue(`${path}.index`, "index-required", `State "${state}" orders its models: a 0-based index is required.`);
      else {
        const indices = ordered.get(state) ?? [];
        indices.push(Number(variant.index));
        ordered.set(state, indices);
      }
    } else if (variant.index !== undefined) {
      issue(`${path}.index`, "index-forbidden", `State "${state}" has one model: an index is not allowed.`);
    }
    const indexSuffix =
      ITEM_ORDERED_STATES.includes(state) && Number.isInteger(variant.index) ? `:${variant.index}` : "";
    const identity = `${state}${indexSuffix}`;
    if (seen.has(identity)) issue(path, "duplicate", `Variant ${identity} is declared twice.`);
    seen.add(identity);
    if (typeof variant.model !== "string" || !modelIds.has(variant.model)) {
      issue(`${path}.model`, "model", `Variant ${identity} names a model binding that does not exist.`);
      return;
    }
    if (!bindings.some((asset) => asset.kind === "texture" && asset.forModel === variant.model))
      issue(`${path}.model`, "texture", `Variant model "${variant.model}" has no texture bound to it.`);
  });
  if (families.size > 1)
    issue(
      "presentation.variants",
      "family",
      families.has("furniture")
        ? "A storage-open model cannot coexist with in-use or damaged states on one Item."
        : 'State "damaged" cannot coexist with an in-use state on one Item.',
    );
  for (const [state, indices] of ordered) {
    const sorted = [...indices].sort((left, right) => left - right);
    if (sorted.some((value, index) => value !== index))
      issue(
        "presentation.variants",
        "index-contiguous",
        `State "${state}" indices must run 0 … ${indices.length - 1} without gaps.`,
      );
  }
  return issues;
}

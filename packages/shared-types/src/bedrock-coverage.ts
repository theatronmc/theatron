/**
 * Bedrock Coverage (ADR-0152 §6, Sprint 199): what a Bedrock player gets of one Custom Item, decided from
 * the Item's own definition. Rules are written per piece the Item carries; the Item's level is the worst
 * piece and its reasons are all of theirs, deduplicated. The constants the compiler also acts on are
 * pinned in `fixtures/bedrock-coverage/contract.json`, which the compiler's tests read too.
 */
import type { ContentPropertyValue } from "./content-definition-v2";
import type { ExtensionGraph } from "./extensions/types";
import type { SupportedItemModel } from "./item-presentation";
import {
  damagedCarrierAllowed,
  type ItemPresentationVariant,
  type ItemVariantState,
} from "./item-presentation-variants";
import { FURNITURE_CAPABILITY } from "./furniture-profile";
import { isRecord } from "./is-record";

/** Best to worst. None: Bedrock players do not get the Item's point (placed furniture is invisible). */
export const BEDROCK_COVERAGE_LEVELS = ["full", "partial", "none"] as const;
export type BedrockCoverageLevel = (typeof BEDROCK_COVERAGE_LEVELS)[number];

export interface BedrockCoverage {
  level: BedrockCoverageLevel;
  reasons: string[];
}

/** Presentation Variants a Bedrock Item Mapping can select (`damage`, `fishing_rod_cast`, `charge_type`). */
export const BEDROCK_MAPPED_VARIANTS: readonly ItemVariantState[] = ["cast", "charged", "damaged", "firework"];

/** Data components Geyser translates onto a mapped Bedrock item; the compiler copies exactly these. */
export const BEDROCK_TRANSLATED_COMPONENTS = [
  "minecraft:consumable",
  "minecraft:enchantable",
  "minecraft:enchantment_glint_override",
  "minecraft:equippable",
  "minecraft:food",
  "minecraft:max_damage",
  "minecraft:max_stack_size",
  "minecraft:repairable",
  "minecraft:tool",
  "minecraft:use_cooldown",
] as const;

/** The equipment slots a Bedrock item can be worn in; a hand or `any` slot is dropped. */
export const BEDROCK_WORN_SLOTS = ["body", "chest", "feet", "head", "legs"] as const;

export const BEDROCK_COVERAGE_REASONS = {
  pulling: "The drawing animation doesn't show on Bedrock.",
  blocking: "The blocking look doesn't show on Bedrock.",
  notWearable: "Can't be worn on Bedrock.",
  wornIcon: "Shows as its icon in hand on Bedrock: it can be worn.",
  attributes: "Some attribute effects don't work on Bedrock.",
  glowing: "Glowing isn't visible on Bedrock.",
  offHand: "Off-hand clicks don't reach the server from Bedrock.",
  furniture: "Furniture isn't supported on Bedrock.",
} as const;

const VARIANT_REASONS: Partial<Record<ItemVariantState, string>> = {
  pulling: BEDROCK_COVERAGE_REASONS.pulling,
  blocking: BEDROCK_COVERAGE_REASONS.blocking,
};
const BEDROCK_ATTRIBUTES = new Set([
  "minecraft:attack_damage",
  "minecraft:attack_speed",
  "minecraft:armor",
  "minecraft:armor_toughness",
]);

export interface BedrockCoverageItem {
  carrier: { material: string };
  presentation: { variants?: readonly ItemPresentationVariant[] };
  dataComponents: Readonly<Record<string, ContentPropertyValue>>;
  capabilities: readonly { id: string }[];
  interactions?: readonly { program: ExtensionGraph }[];
}

/**
 * `heldModels` are the Item's model files a player holds: the base model and each variant model. A 2D
 * Item passes none.
 */
export function bedrockCoverage(
  item: BedrockCoverageItem,
  heldModels: readonly SupportedItemModel[] = [],
): BedrockCoverage {
  const reasons = new Set<string>();
  if (bedrockWorn(item) && heldModels.some((model) => model.elements?.length))
    reasons.add(BEDROCK_COVERAGE_REASONS.wornIcon);
  for (const variant of item.presentation.variants ?? []) {
    const reason = VARIANT_REASONS[variant.state];
    if (reason) reasons.add(reason);
  }
  componentReasons(item, reasons);
  if (item.capabilities.some((capability) => capability.id === FURNITURE_CAPABILITY))
    reasons.add(BEDROCK_COVERAGE_REASONS.furniture);
  for (const binding of item.interactions ?? []) programReasons(binding.program, reasons);
  return coverageOf(reasons);
}

/** Several Items' Coverage as one, a bundle's: the worst level and every reason once. */
export function mergeBedrockCoverage(coverages: readonly BedrockCoverage[]): BedrockCoverage {
  const merged = coverageOf(new Set(coverages.flatMap((coverage) => coverage.reasons)));
  const worst = Math.max(...[merged, ...coverages].map((coverage) => BEDROCK_COVERAGE_LEVELS.indexOf(coverage.level)));
  return { level: BEDROCK_COVERAGE_LEVELS[worst] ?? merged.level, reasons: merged.reasons };
}

const UNSUPPORTED_REASONS: ReadonlySet<string> = new Set([BEDROCK_COVERAGE_REASONS.furniture]);

function coverageOf(reasons: ReadonlySet<string>): BedrockCoverage {
  const level = [...reasons].some((reason) => UNSUPPORTED_REASONS.has(reason))
    ? "none"
    : reasons.size
      ? "partial"
      : "full";
  return { level, reasons: [...reasons] };
}

/** The model bindings a Bedrock player holds: the base model (`assets[]` id `model`) and each mapped variant's. */
export function bedrockHeldModelBindings<T extends { id: string; kind: string }>(item: {
  presentation: { variants?: readonly ItemPresentationVariant[] };
  assets: readonly T[];
}): T[] {
  const held = new Set([
    "model",
    ...(item.presentation.variants ?? [])
      .filter((variant) => BEDROCK_MAPPED_VARIANTS.includes(variant.state))
      .map((variant) => variant.model),
  ]);
  return item.assets.filter((asset) => asset.kind === "model" && held.has(asset.id));
}

/** A wearable Bedrock item must stack to one (MCPE-176931). */
export function bedrockWearable(item: Pick<BedrockCoverageItem, "carrier" | "dataComponents">): boolean {
  const maxStack = item.dataComponents["minecraft:max_stack_size"];
  if (maxStack?.type === "integer") return maxStack.value === 1;
  return damagedCarrierAllowed(item.carrier.material, item.dataComponents);
}

/** The Bedrock item keeps its equippable: a worn slot, on an Item that is wearable. */
export function bedrockWorn(item: Pick<BedrockCoverageItem, "carrier" | "dataComponents">): boolean {
  const equippable = item.dataComponents["minecraft:equippable"];
  if (equippable?.type !== "object" || !isRecord(equippable.value)) return false;
  return (BEDROCK_WORN_SLOTS as readonly unknown[]).includes(equippable.value.slot) && bedrockWearable(item);
}

function componentReasons(item: BedrockCoverageItem, reasons: Set<string>): void {
  const components = item.dataComponents;
  if (components["minecraft:equippable"] && !bedrockWearable(item)) reasons.add(BEDROCK_COVERAGE_REASONS.notWearable);
  const attributes = components["minecraft:attribute_modifiers"];
  if (
    attributes?.type === "list" &&
    attributes.value.some((entry) => !isRecord(entry) || !BEDROCK_ATTRIBUTES.has(String(entry.attribute)))
  )
    reasons.add(BEDROCK_COVERAGE_REASONS.attributes);
}

function programReasons(program: ExtensionGraph, reasons: Set<string>): void {
  for (const node of program.nodes) {
    const configuration: Record<string, unknown> = isRecord(node.configuration) ? node.configuration : {};
    if (node.entryId === "theatron:item.interact" && configuration.hand === "off")
      reasons.add(BEDROCK_COVERAGE_REASONS.offHand);
    if (node.entryId === "theatron:combat.hit-effect" && configuration.effect === "minecraft:glowing")
      reasons.add(BEDROCK_COVERAGE_REASONS.glowing);
  }
}

import { recognizeItemMechanicPresets } from "./item-mechanic-presets";
import { validateExtensionGrammar } from "./extensions/grammar-validation";
import type { ExtensionGraph } from "./extensions/types";
import { validateItemInteractionBindingPolicy } from "./item-interaction-policy";
import { BLOCK_PROFILE_CAPABILITY } from "./block-profile";
import { FURNITURE_CAPABILITY, FURNITURE_PROFILE_VERSION } from "./furniture-profile";

/** An Item save unit owns both admission policy and its standard Extension graph. */
export interface ItemInteractionBinding {
  id: string;
  presetType?: string;
  presetVersion?: number;
  permission?: string;
  cooldownTicks: number;
  consumeOne: boolean;
  program: ExtensionGraph;
}

/**
 * Item events on a placed instance of the Item (a custom block or furniture), not on a stack a player holds. A binding rooted on
 * one is published as an ordinary subscribed graph, as a server graph would root on it: no held stack exists for
 * `theatron:item.use` to admit, so it takes no admission, consumes nothing and has no permission or cooldown of its own. The
 * profile's own rules and protection decide before the event is reported.
 */
export const ITEM_PLACED_ROOTS = [
  "theatron:item.block-interact",
  "theatron:item.furniture-interact",
  "theatron:item.furniture-state",
  "theatron:item.furniture-occupancy",
] as const;
const FURNITURE_OCCUPANCY_SPOTS = new Set(["seat", "bed"]);
const FURNITURE_OCCUPANCY_MOMENTS = new Set(["entered", "left"]);

/**
 * Item events on a stack a player holds or handles: the root a held-Item binding may name, one per
 * `ItemEventsContract.Kind`. `drop` and `pickup` (ADR-0138) observe the vanilla event after it went through and
 * never cancel it.
 */
export const ITEM_EVENT_ROOTS = [
  "theatron:item.interact",
  "theatron:item.hit",
  "theatron:item.kill",
  "theatron:item.projectile-hit",
  "theatron:item.break",
  "theatron:item.place",
  "theatron:item.consume",
  "theatron:item.equip",
  "theatron:item.unequip",
  "theatron:item.drop",
  "theatron:item.pickup",
] as const;
const ITEM_USE = "theatron:item.use";
const REFERENCE = "item.interaction-reference";

type Issue = { path: string; code: string; message: string };

/** The placed-instance root a binding's program names, if any. Save, projection and the Engine compiler classify by it. */
export function itemBindingPlacedRoot(binding: unknown): string | undefined {
  if (!record(binding) || !record(binding.program) || !Array.isArray(binding.program.nodes)) return undefined;
  const root = binding.program.nodes.find((node) => record(node) && isPlacedRoot(node.entryId));
  return root ? String((root as Record<string, unknown>).entryId) : undefined;
}

type FailBinding = (path: string, message: string) => void;
type PlacedFail = (at: string, message: string, code?: string) => void;
type GraphNode = ExtensionGraph["nodes"][number];

const BINDING_FIELDS = ["id", "permission", "cooldownTicks", "consumeOne", "program", "presetType", "presetVersion"];

function validateBindingFields(binding: Record<string, unknown>, path: string, fail: FailBinding): void {
  for (const key of Object.keys(binding))
    if (!BINDING_FIELDS.includes(key)) fail(`${path}.${key}`, "Unknown binding field");
  if (
    binding.presetType !== undefined &&
    (typeof binding.presetType !== "string" || !binding.presetType.length || binding.presetType.length > 64)
  )
    fail(`${path}.presetType`, "Preset type must be a nonempty string of at most 64 characters");
  if (
    binding.presetVersion !== undefined &&
    (!Number.isSafeInteger(binding.presetVersion) || (binding.presetVersion as number) < 1)
  )
    fail(`${path}.presetVersion`, "Preset version must be a positive integer");
}

function recognizedPresetOf(binding: Record<string, unknown>, bindings: unknown[]) {
  const program = binding.program as ExtensionGraph;
  const root = program.nodes.find((node: { id: string }) => node.id === "observed");
  const key = record(root?.configuration) && record(root.configuration.item) ? root.configuration.item.key : undefined;
  // A paired preset counts once; its secondary binding is not another mechanic.
  return typeof key === "string"
    ? recognizeItemMechanicPresets(bindings, key).find((group) => group.bindingIds[0] === binding.id)?.preset
    : undefined;
}

/**
 * `capabilities`, when given, are the owning Item's own: a placed root must name what its profile declares (a block interaction
 * binding, a furniture profile, one of its states).
 */
export function validateItemInteractions(value: unknown, capabilities?: readonly unknown[]): Issue[] {
  const issues: Issue[] = [];
  const fail: FailBinding = (path, message) => issues.push({ path, code: "item.interaction", message });
  if (!Array.isArray(value) || value.length > 32) {
    fail("interactions", "Interactions must be an array of at most 32 bindings");
    return issues;
  }
  const ids = new Set<string>();
  const presetTypes = new Set<string>();
  for (const [index, binding] of (value as unknown[]).entries()) {
    const path = `interactions.${index}`;
    if (!binding || typeof binding !== "object" || Array.isArray(binding)) {
      fail(path, "Binding must be an object");
      continue;
    }
    const fields = binding as Record<string, unknown>;
    validateBindingFields(fields, path, fail);
    for (const issue of validateItemInteractionBindingPolicy(fields, ids)) fail(`${path}.${issue.path}`, issue.message);
    const grammar = validateExtensionGrammar(fields.program, "graph");
    for (const issue of grammar) fail(`${path}.program.${issue.path}`, issue.message);
    if (grammar.length) continue;
    if ((fields.program as ExtensionGraph).scope !== "player")
      fail(`${path}.program.scope`, "Item interactions require player scope");
    issues.push(...placedBindingIssues(fields, path, capabilities));
    const preset = recognizedPresetOf(fields, value);
    if (preset && presetTypes.has(preset.type)) fail(path, "Only one recognized preset of each type is allowed");
    if (preset) presetTypes.add(preset.type);
  }
  return issues;
}

function checkPlacedBindingPolicy(
  binding: Record<string, unknown>,
  nodes: GraphNode[],
  rootCount: number,
  fail: PlacedFail,
): void {
  if (binding.consumeOne === true)
    fail("consumeOne", "A binding on a placed block or furniture consumes nothing: no held Item is used.");
  if (binding.permission !== undefined)
    fail(
      "permission",
      "A binding on a placed block or furniture has no permission of its own: its profile and protection decide.",
    );
  if (typeof binding.cooldownTicks === "number" && binding.cooldownTicks !== 0)
    fail("cooldownTicks", "A binding on a placed block or furniture has no cooldown of its own (0 ticks).");
  nodes.forEach((node, index) => {
    if (node.entryId === ITEM_USE)
      fail(
        `program.nodes.${index}`,
        "A binding on a placed block or furniture runs without theatron:item.use: no held Item exists to admit.",
      );
  });
  if (rootCount > 1) fail("program.nodes", "An Item binding has exactly one root event.");
}

function checkBlockInteractRoot(
  block: Record<string, unknown> | undefined,
  at: string,
  configuration: Record<string, unknown>,
  fail: PlacedFail,
): void {
  const answered =
    record(block?.config) &&
    Array.isArray(block.config.interactions) &&
    block.config.interactions.some((entry) => record(entry) && entry.id === configuration.bindingId);
  if (!answered)
    fail(
      `${at}.configuration.bindingId`,
      "The block interaction is one of this Item's block profile bindings.",
      REFERENCE,
    );
}

function checkFurnitureOccupancyRoot(
  furniture: Record<string, unknown>,
  at: string,
  configuration: Record<string, unknown>,
  fail: PlacedFail,
): void {
  const seats = record(furniture.config) && Array.isArray(furniture.config.seats) ? furniture.config.seats : [];
  const beds = record(furniture.config) && Array.isArray(furniture.config.beds) ? furniture.config.beds : [];
  // Furniture with neither seats nor beds never reports occupancy, as a state root is refused without states.
  if (!seats.length && !beds.length) {
    fail(at, "Only furniture with seats or beds reports occupancy.", REFERENCE);
    return;
  }
  const spot = configuration.spot;
  if (spot !== undefined && !FURNITURE_OCCUPANCY_SPOTS.has(spot as string)) {
    fail(`${at}.configuration.spot`, "The spot filter is seat or bed.", REFERENCE);
  } else if (spot === "seat" && !seats.length) {
    fail(`${at}.configuration.spot`, "Only furniture with seats reports seat occupancy.", REFERENCE);
  } else if (spot === "bed" && !beds.length) {
    fail(`${at}.configuration.spot`, "Only furniture with beds reports bed occupancy.", REFERENCE);
  }
  const moment = configuration.moment;
  if (moment !== undefined && !FURNITURE_OCCUPANCY_MOMENTS.has(moment as string)) {
    fail(`${at}.configuration.moment`, "The moment filter is entered or left.", REFERENCE);
  }
}

function checkFurnitureStateRoot(
  furniture: Record<string, unknown>,
  at: string,
  configuration: Record<string, unknown>,
  fail: PlacedFail,
): void {
  const states =
    record(furniture.config) && Array.isArray(furniture.config.states)
      ? furniture.config.states.filter(record).map((state) => state.key)
      : [];
  // Furniture without states never changes state, and a filter naming no state of the profile never matches.
  if (!states.length) fail(at, "Only furniture with states reports state changes.", REFERENCE);
  else if (configuration.into !== undefined && !states.includes(configuration.into))
    fail(`${at}.configuration.into`, "The state is one of this Item's furniture states.", REFERENCE);
}

function checkPlacedRootAgainstProfile(
  node: GraphNode,
  index: number,
  profile: (id: string) => Record<string, unknown> | undefined,
  fail: PlacedFail,
): void {
  const at = `program.nodes.${index}`;
  const configuration = record(node.configuration) ? node.configuration : {};
  if (node.entryId === "theatron:item.block-interact") {
    checkBlockInteractRoot(profile(BLOCK_PROFILE_CAPABILITY), at, configuration, fail);
    return;
  }
  const furniture = profile(FURNITURE_CAPABILITY);
  if (!furniture) {
    fail(at, "Only an Item with a furniture profile reports furniture events.", REFERENCE);
    return;
  }
  if (node.entryId === "theatron:item.furniture-occupancy") {
    checkFurnitureOccupancyRoot(furniture, at, configuration, fail);
    return;
  }
  if (node.entryId !== "theatron:item.furniture-state") return;
  checkFurnitureStateRoot(furniture, at, configuration, fail);
}

function placedBindingIssues(
  binding: Record<string, unknown>,
  path: string,
  capabilities?: readonly unknown[],
): Issue[] {
  const nodes = (binding.program as ExtensionGraph).nodes;
  const roots = nodes.map((node, index) => ({ node, index })).filter(({ node }) => isPlacedRoot(node.entryId));
  if (!roots.length) return [];
  const issues: Issue[] = [];
  const fail: PlacedFail = (at, message, code = "item.interaction") =>
    issues.push({ path: `${path}.${at}`, code, message });
  checkPlacedBindingPolicy(binding, nodes, roots.length, fail);
  if (!capabilities) return issues;

  const profile = (id: string) =>
    capabilities.find(
      (entry) =>
        record(entry) &&
        entry.id === id &&
        (id !== FURNITURE_CAPABILITY || entry.version === FURNITURE_PROFILE_VERSION),
    ) as Record<string, unknown> | undefined;
  for (const { node, index } of roots) checkPlacedRootAgainstProfile(node, index, profile, fail);
  return issues;
}

function isPlacedRoot(entryId: unknown): boolean {
  return (ITEM_PLACED_ROOTS as readonly unknown[]).includes(entryId);
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

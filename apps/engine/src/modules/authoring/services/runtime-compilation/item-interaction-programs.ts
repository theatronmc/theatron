import {
  ITEM_EVENT_ROOTS,
  ITEM_PLACED_ROOTS,
  itemBindingPlacedRoot,
  itemCommandsAllowed,
  validateItemInteractionPolicy,
  validateItemInteractions,
  type ItemInteractionBinding,
  type PublishCaptureCandidate,
} from "@apeyron-engineering/shared-types";
import type {
  CompiledExtensionGraph,
  ExtensionEntry,
  ExtensionGraph,
} from "@apeyron-engineering/shared-types/extensions";
import { RuntimeCompilationError } from "engine/modules/authoring/services/runtime-kind-compiler.registry.ts";
import { present } from "engine/shared/present.ts";

export interface ItemInteractionProgram {
  key: string;
  label: string;
  itemKey: string;
  bindingId: string;
  consumeOne: boolean;
  placed: boolean;
  graph: ExtensionGraph;
}

const ITEM_EVENTS: ReadonlySet<string> = new Set(ITEM_EVENT_ROOTS);
const PLACED_EVENTS: ReadonlySet<string> = new Set(ITEM_PLACED_ROOTS);

export function itemInteractionPrograms(source: PublishCaptureCandidate): ItemInteractionProgram[] {
  const programs: ItemInteractionProgram[] = [];
  for (const item of source.composition.items ?? []) {
    const interactions = item.body.interactions;
    if (interactions === undefined) continue;
    const capabilities = Array.isArray(item.body.capabilities) ? item.body.capabilities : undefined;
    const issues = [
      ...validateItemInteractions(interactions, capabilities),
      ...validateItemInteractionPolicy(item.body, { commandsAllowed: itemCommandsAllowed(item) }),
    ];
    if (issues.length)
      throw new RuntimeCompilationError(
        issues.map((issue) => ({
          ...issue,
          path: `items.${item.key}.${issue.path}`,
        })),
      );
    for (const binding of interactions as ItemInteractionBinding[]) {
      const placed = itemBindingPlacedRoot(binding) !== undefined;
      programs.push({
        key: `${placed ? "item:placed" : "item:interaction"}/${item.key}/${binding.id}`,
        label: item.label,
        itemKey: item.key,
        bindingId: binding.id,
        consumeOne: binding.consumeOne,
        placed,
        graph: binding.program,
      });
    }
    if (programs.length > 32)
      throw new RuntimeCompilationError([
        {
          code: "item.interaction-limit",
          path: "items.interactions",
          message: "At most 32 Item bindings may be active, sharing the server publication graph limit.",
        },
      ]);
  }
  return programs;
}

export function validateItemInteractionProgram(
  program: ItemInteractionProgram,
  compiled: CompiledExtensionGraph,
  entries: Map<string, ExtensionEntry>,
): string[] {
  const issues: string[] = [];
  const events = compiled.nodes.filter((node) => entries.get(node.entryId)?.family === "event");
  const uses = compiled.nodes.filter((node) => node.entryId === "theatron:item.use");
  const [event] = events;
  const [use] = uses;
  const ownsItem = (configuration: unknown) => {
    if (!record(configuration) || !record(configuration.item)) return false;
    return configuration.item.kind === "theatron:item" && configuration.item.key === program.itemKey;
  };
  if (program.placed) {
    if (events.length !== 1 || !event || !PLACED_EVENTS.has(event.entryId) || !ownsItem(event.configuration))
      issues.push(
        "An Item binding on a placed block or furniture requires exactly one placed event for its owning Item.",
      );
    if (uses.length) issues.push("An Item binding on a placed block or furniture runs without Item admission.");
    return issues;
  }
  if (events.length !== 1 || !event || !ITEM_EVENTS.has(event.entryId) || !ownsItem(event.configuration))
    issues.push("An Item binding requires exactly one Item event for its owning Item.");
  if (
    uses.length !== 1 ||
    !use ||
    !ownsItem(use.configuration) ||
    !record(use.configuration) ||
    use.configuration.bindingId !== program.bindingId
  )
    issues.push("An Item binding requires exactly one admission for its owning Item and binding identity.");
  if (issues.length || !event || !use) return issues;
  if (event.entryId !== "theatron:item.interact" && program.consumeOne)
    issues.push("Only interaction events may consume an Item.");
  if (
    !use.inputs.some(
      (input) => input.context === "theatron:item.details" && input.node === event.id && input.output === "details",
    )
  )
    issues.push("Item admission must consume details from its owning interaction event.");
  const nodes = new Map(compiled.nodes.map((node) => [node.id, node]));
  const pending = [event.id],
    visited = new Set<string>();
  for (let id = pending.pop(); id !== undefined; id = pending.pop()) {
    if (id === use.id || visited.has(id)) continue;
    visited.add(id);
    const node = present(nodes.get(id), `compiled node ${id}`);
    const entry = present(entries.get(node.entryId), `entry ${node.entryId}`);
    if (["action", "behavior"].includes(entry.family) && entry.lifecycle.effect !== "none")
      issues.push(`Effect ${id} can execute without committing Item admission.`);
    pending.push(...node.execution.map((edge) => edge.node));
  }
  return issues;
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

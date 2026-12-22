import type { FlowPageBody, FlowPageNode } from "./flow";
import { isQuestObjectiveNode } from "./quest-objectives";

export function orderedQuestObjectives(pages: readonly Pick<FlowPageBody, "nodes">[], questId: string): FlowPageNode[] {
  return pages
    .flatMap((page) =>
      page.nodes.filter((node) => isQuestObjectiveNode(node.nodeType) && node.config.questRef === questId),
    )
    .sort((a, b) => Number(a.config.order) - Number(b.config.order) || a.id.localeCompare(b.id));
}

/** Reorder membership across Pages without moving nodes, wires or unrelated content. */
export function reorderQuestObjectives(
  pages: readonly FlowPageBody[],
  nodeId: string,
  position: number,
): FlowPageBody[] {
  const node = pages
    .flatMap((page) => page.nodes)
    .find((entry) => entry.id === nodeId && isQuestObjectiveNode(entry.nodeType));
  if (!node || typeof node.config.questRef !== "string") throw new Error("Objective without a Quest.");
  const ordered = orderedQuestObjectives(pages, node.config.questRef);
  if (!Number.isInteger(position) || position < 0 || position >= ordered.length) throw new Error("Invalid step.");
  ordered.splice(
    ordered.findIndex((entry) => entry.id === nodeId),
    1,
  );
  ordered.splice(position, 0, node);
  const positions = new Map(ordered.map((entry, index) => [entry.id, index]));
  return pages.map((page) => ({
    ...page,
    nodes: page.nodes.map((entry) =>
      positions.has(entry.id) ? { ...entry, config: { ...entry.config, order: positions.get(entry.id)! } } : entry,
    ),
  }));
}

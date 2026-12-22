import { flowPageNodeSpec, type FlowPageBody } from "../flow";
import { globalGameplayEventDescriptor } from "../global-gameplay-events";
import type { BookPageBody } from "./book-pages";
import { nodeFamily } from "./families";
import { NPC_PAGE_TRIGGERS, REGION_PAGE_TRIGGERS, POINT_PAGE_TRIGGERS, SPAWN_PAGE_TRIGGERS } from "./page-triggers";
import { rootedProgramPage } from "./subject-program";

const SUBJECT_TRIGGERS = new Set(
  [...NPC_PAGE_TRIGGERS, ...REGION_PAGE_TRIGGERS, ...POINT_PAGE_TRIGGERS, ...SPAWN_PAGE_TRIGGERS].map(
    (trigger) => trigger.spec.type,
  ),
);

/** Gameplay capture contains its own nodes, including shared execution, never copied entity data. */
export function gameplayPageContribution(page: BookPageBody): FlowPageBody | null {
  const ports = (type: string) => nodeFamily(type)?.ports ?? [];
  const scoped = new Set(
    rootedProgramPage(
      page,
      page.nodes.filter((node) => SUBJECT_TRIGGERS.has(node.nodeType)).map((node) => node.id),
      ports,
    ).nodes.map((node) => node.id),
  );
  const global = new Set(
    rootedProgramPage(
      page,
      page.nodes
        .filter(
          (node) =>
            globalGameplayEventDescriptor(node.nodeType) ||
            node.nodeType === "quest" ||
            node.nodeType === "event.quest-completed",
        )
        .map((node) => node.id),
      ports,
    ).nodes.map((node) => node.id),
  );
  const nodes = page.nodes.filter(
    (node) => flowPageNodeSpec(node.nodeType) && (!scoped.has(node.id) || global.has(node.id)),
  );
  if (!nodes.length && page.nodes.length) return null;
  const included = new Set(nodes.map((node) => node.id));
  return {
    ...page,
    nodes,
    edges: page.edges.filter((edge) => included.has(edge.source) && included.has(edge.target)),
  } as FlowPageBody;
}

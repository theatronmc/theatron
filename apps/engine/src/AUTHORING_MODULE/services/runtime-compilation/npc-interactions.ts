import type { CapturedNpcProgram } from "@apeyron-engineering/shared-types";
import type { FlowSite } from "./scoped-flow-model.ts";

/**
 * The runtime scope NPC programs publish in (Sprint 154e-3c): their `flow:npc/…` resources, their
 * program digests and the plugin's strings. Authoring knows an NPC page's interaction as the
 * `npc-page` vocabulary (Sprint 154e-3c-3).
 */
export const NPC_PROGRAM_SCOPE = "npc";

/**
 * Where an NPC page's interaction is reported, once however many NPCs run it (Sprint 154e-3c): on its
 * page, each node by its page id, named by the page's label. The right-click capture adds to a page
 * without one has no page node, so what would name it names the page.
 */
export function npcPageFlowSite(page: CapturedNpcProgram): FlowSite {
  const path = `pages.${page.pageId}`;
  const details = { scope: NPC_PROGRAM_SCOPE, pageId: page.pageId, pageLabel: page.label };
  return {
    vocabulary: "npc-page",
    label: page.label,
    path,
    nodeId: (id) => page.nodeIds[id],
    nodePath: (id) => (page.nodeIds[id] === undefined ? path : `${path}.nodes.${page.nodeIds[id]}`),
    edgePath: (edgeId) => `${path}.edges.${edgeId}`,
    details,
    namedDetails: details,
  };
}

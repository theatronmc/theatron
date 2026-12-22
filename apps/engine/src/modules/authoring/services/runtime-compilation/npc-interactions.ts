import type { CapturedNpcProgram } from "@apeyron-engineering/shared-types";
import type { FlowSite } from "./scoped-flow-model.ts";

export const NPC_PROGRAM_SCOPE = "npc";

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

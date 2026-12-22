import {
  CONTENT_KIND,
  normalizeScopedFlow,
  type AuthoringResourceDiagnostic,
  type CapturedNpcProgram,
  type PublishCaptureCandidate,
} from "@apeyron-engineering/shared-types";
import { isRuntimeStartNode, reachableNodeIds } from "./scoped-flow-model.ts";
import { npcPageFlowSite } from "./npc-interactions.ts";
import { authoredConversations } from "./conversations.ts";

const PLAYER_ENTITY_TYPE = "minecraft:player";

interface GestureUse {
  page: CapturedNpcProgram;
  nodeId: string;
  entityType: unknown;
  conversation?: { id: string; title: string };
}

export function gestureNpcDiagnostics(candidate: PublishCaptureCandidate): AuthoringResourceDiagnostic[] {
  return gestureUses(candidate)
    .filter((use) => use.entityType !== PLAYER_ENTITY_TYPE)
    .map((use) => {
      const site = npcPageFlowSite(use.page);
      return {
        code: "compile.flow.gesture-npc-not-player",
        path: site.nodePath(use.nodeId),
        message: use.conversation
          ? `The dialogue “${use.conversation.title}” opened in the Flow of “${site.label}” contains a Gesture, which requires a player-type NPC.`
          : `The Gesture in the Flow of “${site.label}” requires a player-type NPC: change the NPC's type or use “NPC pose”.`,
        details: {
          ...site.details,
          nodeId: site.nodeId(use.nodeId),
          nodeType: use.conversation ? "action.conversation" : "action.npc-gesture",
          ...(use.conversation ? { conversationId: use.conversation.id } : {}),
          entityType: typeof use.entityType === "string" ? use.entityType : null,
        },
      };
    });
}

function gestureUses(candidate: PublishCaptureCandidate): GestureUse[] {
  const definitions = new Map(
    candidate.composition.components
      .filter((component) => component.kind === CONTENT_KIND.NPC)
      .map((component) => [component.key, component.body]),
  );
  const conversations = authoredConversations(candidate.composition.components);
  const uses: GestureUse[] = [];
  for (const page of candidate.npcPrograms.programs) {
    const entityType =
      page.definitionKey === null ? PLAYER_ENTITY_TYPE : definitions.get(page.definitionKey)?.entityType;
    const flow = normalizeScopedFlow("npc-page", page.flow);
    const reachable = reachableNodeIds(
      flow.nodes.filter(isRuntimeStartNode).map((node) => node.id),
      flow.edges,
    );
    for (const node of flow.nodes) {
      if (!reachable.has(node.id)) continue;
      const use = { page, nodeId: node.id, entityType };
      if (node.nodeType === "action.npc-gesture") uses.push(use);
      const conversation =
        node.nodeType === "action.conversation"
          ? conversations.get(String(node.config.conversationId ?? ""))
          : undefined;
      if (conversation?.nodes.some((entry) => entry.kind === "action" && entry.actionType === "action.npc-gesture"))
        uses.push({ ...use, conversation: { id: conversation.id, title: conversation.title } });
    }
  }
  return uses;
}

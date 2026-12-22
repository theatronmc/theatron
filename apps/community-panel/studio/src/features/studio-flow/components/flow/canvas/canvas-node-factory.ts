import {
  createConversationId,
  createEmptyConversation,
  isQuestObjectiveNode,
  newNpcPage,
  type FlowPageBody,
  type FlowPageNode,
  type FlowPageNodeSpec,
} from "@apeyron-engineering/shared-types";
import { flowContentAt, freeFlowContentOrigin } from "@/features/studio-flow/components/flow/flow-editor-presentation";
import { clampCoordinate } from "@/features/studio-flow/components/flow/canvas/canvas-model";

export type AddedContent = Pick<FlowPageBody, "nodes" | "edges">;

function identityConfig(type: string, id: string): Record<string, unknown> {
  const alias = id.replaceAll("-", "");
  if (type === "quest") return { questKey: `quest:${id}`, publicAlias: `quest_${alias}` };
  if (isQuestObjectiveNode(type)) return { key: `objective:${id}`, publicAlias: `objective_${alias}` };
  if (type === "action.quest-reward-item" || type === "action.quest-reward-experience") {
    return { key: `reward:${id}` };
  }
  return {};
}

export function insertionSpot(
  page: FlowPageBody,
  selected: FlowPageNode | undefined,
  viewport: { x: number; y: number; zoom: number },
  pickerPosition: { x: number; y: number } | null,
) {
  return (
    pickerPosition ??
    freeFlowContentOrigin(
      page.nodes,
      selected ? selected.x + 320 : (100 - viewport.x) / viewport.zoom,
      selected ? selected.y : (100 - viewport.y) / viewport.zoom,
    )
  );
}

export function createCanvasNode(spec: FlowPageNodeSpec, spot: { x: number; y: number }, label: unknown): FlowPageNode {
  const id = crypto.randomUUID();
  return {
    id,
    nodeType: spec.type,
    config: {
      ...structuredClone(spec.defaultConfig),
      ...("label" in spec.defaultConfig ? { label } : {}),
      ...identityConfig(spec.type, id),
    },
    x: clampCoordinate(spot.x),
    y: clampCoordinate(spot.y),
  };
}

export function triggerSubject(page: FlowPageBody, selected: FlowPageNode | undefined): FlowPageNode | undefined {
  if (selected?.nodeType === "npc") return selected;
  const characters = page.nodes.filter((entry) => entry.nodeType === "npc");
  return characters.length === 1 ? characters[0] : undefined;
}

export function attachedToSubject(node: FlowPageNode, subject: FlowPageNode): AddedContent {
  return {
    nodes: [node],
    edges: [
      {
        id: crypto.randomUUID(),
        source: subject.id,
        sourcePort: "npc",
        target: node.id,
        targetPort: "npc",
      },
    ],
  };
}

export function npcTemplateAt(page: FlowPageBody, x: number, y: number, label: string): AddedContent {
  const content = newNpcPage({
    label,
    key: `npc:${crypto.randomUUID()}`,
    newId: () => crypto.randomUUID(),
  });
  const shaped = flowContentAt(content.nodes, 0, 0);
  const origin = freeFlowContentOrigin(page.nodes, x, y, shaped);
  return {
    nodes: shaped.map((entry) => ({
      ...entry,
      x: clampCoordinate(entry.x + origin.x),
      y: clampCoordinate(entry.y + origin.y),
    })),
    edges: content.edges as FlowPageBody["edges"],
  };
}

export function lonelySpeaker(page: FlowPageBody): string {
  const characters = page.nodes.filter((entry) => entry.nodeType === "npc");
  const [character] = characters;
  if (characters.length !== 1 || !character) return "";
  return String((character.config.definition as { name?: unknown } | undefined)?.name ?? character.config.label ?? "");
}

export function withDialogue(opener: FlowPageNode, openerLabel: string, title: string): AddedContent {
  const conversationId = createConversationId();
  return {
    nodes: [
      {
        ...opener,
        config: { ...opener.config, label: openerLabel, conversationId },
      },
      {
        id: crypto.randomUUID(),
        nodeType: "dialogue",
        x: opener.x,
        y: opener.y,
        config: { label: title, conversation: createEmptyConversation(conversationId, title) },
      },
    ],
    edges: [],
  };
}

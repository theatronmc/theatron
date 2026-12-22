import {
  CONVERSATION_MAX_REPLIES_PER_MESSAGE,
  analyzeStoryCondition,
  type StoryCondition,
  normalizeConversationText,
  plainConversationText,
  type ConversationDefinition,
  type ConversationBranch,
  type ConversationActionNode,
  type ConversationEdge,
  type ConversationNode,
  type ConversationText,
  type ConversationActionType,
} from "@apeyron-engineering/shared-types";
import { studioDefaultConfig } from "@/features/studio-flow/components/flow/studio-flow-contract";

const NODE_X_GAP = 460;
const NODE_Y_GAP = 190;

function idSuffix(): string {
  return Math.random().toString(36).slice(2, 9);
}

function childEdges(conversation: ConversationDefinition, nodeId: string): ConversationEdge[] {
  return conversation.edges.filter((edge) => edge.source === nodeId && edge.targetPort !== "condition");
}

function childNodes(conversation: ConversationDefinition, nodeId: string): ConversationNode[] {
  return childEdges(conversation, nodeId)
    .map((edge) => conversation.nodes.find((node) => node.id === edge.target))
    .filter((node): node is ConversationNode => !!node);
}

function node(conversation: ConversationDefinition, nodeId: string): ConversationNode | undefined {
  return conversation.nodes.find((item) => item.id === nodeId);
}

function newTextNode(kind: "message" | "reply"): ConversationNode {
  if (kind === "message") return { id: `message_${idSuffix()}`, kind, text: plainConversationText("") };
  return { id: `reply_${idSuffix()}`, kind, text: "" };
}

function newActionNode(actionType: ConversationActionType): ConversationActionNode {
  return {
    id: `action_${idSuffix()}`,
    kind: "action",
    actionType,
    config: studioDefaultConfig({ type: actionType }) as ConversationActionNode["config"],
  } as ConversationActionNode;
}

function linked(
  conversation: ConversationDefinition,
  source: string,
  target: ConversationNode,
  edgeIndex?: number,
  branch?: ConversationBranch,
): ConversationDefinition {
  const edge = { id: `edge_${idSuffix()}`, source, target: target.id, ...(branch ? { branch } : {}) };
  const edges = [...conversation.edges];
  if (edgeIndex === undefined) edges.push(edge);
  else edges.splice(edgeIndex, 0, edge);
  return {
    ...conversation,
    nodes: [...conversation.nodes, target],
    edges,
  };
}

export function addMessageForMessage(conversation: ConversationDefinition, messageId: string): ConversationDefinition {
  const source = node(conversation, messageId);
  if (!source || source.kind !== "message" || childEdges(conversation, messageId).length > 0) return conversation;
  return linked(conversation, messageId, newTextNode("message"));
}

export function creationOptionsForMessage(
  conversation: ConversationDefinition,
  messageId: string,
): { canAddMessage: boolean; canAddReply: boolean; canAddAction: boolean } {
  const source = node(conversation, messageId);
  if (!source || source.kind !== "message") {
    return { canAddMessage: false, canAddReply: false, canAddAction: false };
  }
  const children = childNodes(conversation, messageId);
  const hasMessageChild = children.some((child) => child.kind === "message");
  return {
    canAddMessage: children.length === 0,
    canAddReply: !hasMessageChild && children.length === 0,
    canAddAction: children.length === 0,
  };
}

export function addReplyForMessage(conversation: ConversationDefinition, messageId: string): ConversationDefinition {
  return insertReplyForMessage(conversation, messageId, childEdges(conversation, messageId).length);
}

export function insertReplyForMessage(
  conversation: ConversationDefinition,
  messageId: string,
  replyIndex: number,
): ConversationDefinition {
  const source = node(conversation, messageId);
  if (!source || source.kind !== "message") return conversation;
  const children = childNodes(conversation, messageId);
  if (children.some((child) => child.kind !== "reply")) return conversation;
  const replies = children.filter((child) => child.kind === "reply");
  if (replies.length >= CONVERSATION_MAX_REPLIES_PER_MESSAGE) return conversation;

  const edges = childEdges(conversation, messageId);
  const clamped = Math.max(0, Math.min(replyIndex, edges.length));
  const allEdgeIndex = conversation.edges.findIndex((edge) => edge.id === edges[clamped]?.id);
  return linked(conversation, messageId, newTextNode("reply"), allEdgeIndex === -1 ? undefined : allEdgeIndex);
}

export function addMessageForNode(
  conversation: ConversationDefinition,
  sourceId: string,
  branch?: ConversationBranch,
): ConversationDefinition {
  const source = node(conversation, sourceId);
  if (!source || source.kind === "message" || !canAddContinuation(conversation, source, branch)) return conversation;
  return linked(conversation, sourceId, newTextNode("message"), undefined, branch);
}

export function addActionForNode(
  conversation: ConversationDefinition,
  sourceId: string,
  actionType: ConversationActionType,
  branch?: ConversationBranch,
): ConversationDefinition {
  const source = node(conversation, sourceId);
  if (!source || !canAddContinuation(conversation, source, branch)) return conversation;
  return linked(conversation, sourceId, newActionNode(actionType), undefined, branch);
}

function canAddContinuation(
  conversation: ConversationDefinition,
  source: ConversationNode,
  branch?: ConversationBranch,
): boolean {
  const edges = childEdges(conversation, source.id);
  return source.kind === "condition"
    ? branch !== undefined && !edges.some((edge) => edge.branch === branch)
    : branch === undefined && edges.length === 0;
}

export function addConditionForNode(
  conversation: ConversationDefinition,
  sourceId: string,
  branch?: ConversationBranch,
): ConversationDefinition {
  const source = node(conversation, sourceId);
  if (!source || !canAddContinuation(conversation, source, branch)) return conversation;
  return linked(conversation, sourceId, { id: `condition_${idSuffix()}`, kind: "condition" }, undefined, branch);
}

export function conversationBranchSlot(nodeId: string, branch: ConversationBranch): string {
  return `branch-slot:${nodeId}:${branch}`;
}

export function removeConversationNode(conversation: ConversationDefinition, nodeId: string): ConversationDefinition {
  if (nodeId === conversation.rootMessageId) return conversation;
  const removed = new Set<string>();
  const queue = [nodeId];
  while (queue.length > 0) {
    const current = queue.shift();
    if (current === undefined || removed.has(current)) continue;
    removed.add(current);
    for (const edge of childEdges(conversation, current)) queue.push(edge.target);
  }
  // Remove predicates owned only by the deleted subtree; never follow predicate links into dialogue.
  for (const item of conversation.nodes) {
    if (item.kind !== "predicate") continue;
    const outputs = conversation.edges.filter((edge) => edge.source === item.id && edge.targetPort === "condition");
    if (outputs.length && outputs.every((edge) => removed.has(edge.target))) removed.add(item.id);
  }
  return {
    ...conversation,
    nodes: conversation.nodes.filter((item) => !removed.has(item.id)),
    edges: conversation.edges.filter((edge) => !removed.has(edge.source) && !removed.has(edge.target)),
  };
}

export function updateConversationNodeText(
  conversation: ConversationDefinition,
  nodeId: string,
  text: string,
): ConversationDefinition {
  return {
    ...conversation,
    nodes: conversation.nodes.map((item) => (item.id === nodeId && item.kind === "reply" ? { ...item, text } : item)),
  };
}

export function updateConversationMessageText(
  conversation: ConversationDefinition,
  nodeId: string,
  text: ConversationText,
): ConversationDefinition {
  return {
    ...conversation,
    nodes: conversation.nodes.map((item) =>
      item.id === nodeId && item.kind === "message" ? { ...item, text: normalizeConversationText(text) } : item,
    ),
  };
}

export function updateConversationAction(
  conversation: ConversationDefinition,
  nodeId: string,
  config: Record<string, unknown>,
): ConversationDefinition {
  return {
    ...conversation,
    nodes: conversation.nodes.map((item) =>
      item.id === nodeId && item.kind === "action" ? ({ ...item, config } as ConversationActionNode) : item,
    ),
  };
}

export function guidedConversationLayout(conversation: ConversationDefinition): Map<string, { x: number; y: number }> {
  const positions = new Map<string, { x: number; y: number }>();
  const visited = new Set<string>();

  function place(nodeId: string, depth: number, center: number): number {
    if (visited.has(nodeId)) return center;
    visited.add(nodeId);
    const edges = childEdges(conversation, nodeId);
    const children =
      node(conversation, nodeId)?.kind === "condition"
        ? (["true", "false"] as const).map(
            (branch) => edges.find((edge) => edge.branch === branch)?.target ?? conversationBranchSlot(nodeId, branch),
          )
        : edges.map((edge) => edge.target);
    if (children.length === 0) {
      positions.set(nodeId, { x: center * NODE_X_GAP, y: depth * NODE_Y_GAP });
      return center + 1;
    }

    let cursor = center;
    const childCenters: number[] = [];
    for (const child of children) {
      const before = cursor;
      cursor = place(child, depth + 1, cursor);
      childCenters.push((before + cursor - 1) / 2);
    }
    const firstCenter = childCenters[0] ?? center;
    const lastCenter = childCenters.at(-1) ?? firstCenter;
    const ownCenter = (firstCenter + lastCenter) / 2;
    positions.set(nodeId, { x: ownCenter * NODE_X_GAP, y: depth * NODE_Y_GAP });
    return cursor;
  }

  place(conversation.rootMessageId, 0, 0);
  for (const item of conversation.nodes) {
    if (item.kind !== "predicate") continue;
    const target = conversation.edges.find(
      (edge) => edge.source === item.id && edge.targetPort === "condition",
    )?.target;
    const gate = target && positions.get(target);
    positions.set(item.id, item.pos ?? (gate ? { x: gate.x - NODE_X_GAP, y: gate.y - 60 } : { x: -NODE_X_GAP, y: 0 }));
  }
  return positions;
}

/** Keep previously saved connected predicates readable in the single-node conversation editor. */
export function inlineConversationConditions(conversation: ConversationDefinition): ConversationDefinition {
  const folded = new Set<string>();
  let retiredVisibility = false;
  const nodes = conversation.nodes.map((node) => {
    if (node.kind === "reply" && "visibleWhen" in node) {
      retiredVisibility = true;
      return { id: node.id, kind: node.kind, text: node.text, ...(node.pos ? { pos: node.pos } : {}) };
    }
    if (node.kind !== "condition") return node;
    const inputs = conversation.edges.filter((edge) => edge.target === node.id && edge.targetPort === "condition");
    const [input] = inputs;
    if (inputs.length !== 1 || !input) return node;
    const source = conversation.nodes.find((item) => item.id === input.source);
    if (source?.kind !== "predicate") return node;
    folded.add(input.id);
    return { ...node, condition: source.condition };
  });
  if (!folded.size && !retiredVisibility) return conversation;
  const edges = conversation.edges.filter((edge) => !folded.has(edge.id));
  const consumed = new Set(conversation.edges.filter((edge) => folded.has(edge.id)).map((edge) => edge.source));
  return {
    ...conversation,
    nodes: nodes.filter(
      (node) => !consumed.has(node.id) || edges.some((edge) => edge.source === node.id || edge.target === node.id),
    ),
    edges,
  };
}

export function conversationConditionName(
  condition: StoryCondition | undefined,
  resources: readonly { key: string; label: string }[],
  fallback: string,
): string {
  if (!condition) return fallback;
  try {
    const analysis = analyzeStoryCondition(condition);
    const keys = [...new Set([...analysis.references, ...analysis.externalReferences])];
    return keys.map((key) => resources.find((resource) => resource.key === key)?.label ?? key).join(" · ") || fallback;
  } catch {
    return fallback;
  }
}

/** @public */
export function addMessageForReply(conversation: ConversationDefinition, replyId: string): ConversationDefinition {
  return addMessageForNode(conversation, replyId);
}

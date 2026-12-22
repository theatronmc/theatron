import type { useTranslations } from "next-intl";
import { type Edge, type Node } from "@xyflow/react";
import {
  CONVERSATION_MAX_REPLIES_PER_MESSAGE,
  conversationTextPlainText,
  type ConversationDefinition,
  type ConversationBranch,
  type ConversationNode,
} from "@apeyron-engineering/shared-types";
import { type NpcHeadImageValue } from "@/features/authoring-kernel/public";
import type { FlowDestinationOption } from "@/features/studio-flow/components/flow/scoped/scoped-flow-model";
import {
  playerActionLabel,
  type ConversationActionsT,
} from "@/features/studio-flow/components/conversations/conversation-action-catalog";
import {
  conversationConditionName,
  conversationBranchSlot,
  creationOptionsForMessage,
  guidedConversationLayout,
} from "@/features/studio-flow/components/conversations/conversation-editor-model";
import {
  conversationActionPreview,
  conversationActionDetail,
} from "@/features/studio-flow/components/conversations/conversation-action-preview";
import {
  summarizeQuestCondition,
  type QuestConditionT,
} from "@/features/studio-flow/components/quests/quest-condition-summary";
import type { StoryAuthoringResource } from "@/features/studio-flow/components/story/story-authoring-model";

export type EditorT = ReturnType<typeof useTranslations<"ConversationEditor">>;

export interface ConversationNodeData {
  node: ConversationNode;
  conditionName?: string;
  conditionSummary?: string;
  actionSummary?: string;
  actionDetail?: string;
  isRoot: boolean;
  canAddMessage: boolean;
  canAddReply: boolean;
  canAddAction: boolean;
  canInsertReplyBefore: boolean;
  canInsertReplyAfter: boolean;
  siblingParentId: string | null;
  siblingIndex: number;
  npcName: string;
  npcHead: NpcHeadImageValue | null;
  destinations: FlowDestinationOption[];
  onDelete: (nodeId: string) => void;
}

export interface MessageCreateData {
  messageId: string;
  canAddMessage: boolean;
  canAddReply: boolean;
  canAddAction: boolean;
  onAddMessageForMessage: (messageId: string) => void;
  onAddReply: (messageId: string) => void;
  onOpenActionPicker: (sourceId: string, branch?: ConversationBranch) => void;
}

export interface LinearCreateData {
  sourceId: string;
  branch?: ConversationBranch;
  onAddMessage: (sourceId: string, branch?: ConversationBranch) => void;
  onOpenActionPicker: (sourceId: string, branch?: ConversationBranch) => void;
}

export interface InsertReplyData {
  parentId: string;
  index: number;
  onInsertReply: (messageId: string, index: number) => void;
}

export const CONVERSATION_NODE_WIDTH = 352;

export const INSERT_REPLY_NODE_SIZE = 36;

export const INSERT_REPLY_SIDE_GAP = 28;

export const INSERT_REPLY_CENTER_Y = 49;

export function conversationNodePreview(
  t: EditorT,
  actions: ConversationActionsT,
  node: ConversationNode,
  npcName: string,
  destinations: FlowDestinationOption[],
): { preview: string; label: string } {
  if (node.kind === "condition") return { preview: t("incomingCondition"), label: actions("ifElse") };
  if (node.kind === "predicate") return { preview: t("setUpComparison"), label: t("condition") };
  if (node.kind === "action")
    return {
      preview: conversationActionPreview(actions, node.actionType, node.config, destinations),
      label: playerActionLabel(actions, node.actionType),
    };
  if (node.kind === "message")
    return { preview: conversationTextPlainText(node.text).trim() || t("npcMessage"), label: npcName };
  return { preview: node.text.trim() || t("playerReply"), label: t("reply") };
}

export function conversationNodeEditorTitle(t: EditorT, actions: ConversationActionsT, node: ConversationNode): string {
  if (node.kind === "condition") return actions("ifElse");
  if (node.kind === "predicate") return t("condition");
  if (node.kind === "action") return playerActionLabel(actions, node.actionType);
  return node.kind === "message" ? t("npcMessage") : t("reply");
}

export function toFlowNodes(
  conversation: ConversationDefinition,
  selectedId: string | null,
  npcName: string,
  npcHead: NpcHeadImageValue | null,
  destinations: FlowDestinationOption[],
  storyResources: StoryAuthoringResource[],
  t: EditorT,
  actions: ConversationActionsT,
  conditions: QuestConditionT,
  callbacks: Pick<ConversationNodeData, "onDelete"> &
    Pick<MessageCreateData, "onAddMessageForMessage" | "onAddReply" | "onOpenActionPicker"> &
    Pick<LinearCreateData, "onAddMessage"> &
    Pick<InsertReplyData, "onInsertReply">,
): Node[] {
  const layout = guidedConversationLayout(conversation);
  const nodes: Node[] = conversation.nodes.map((node, index) => ({
    id: node.id,
    type: "conversation",
    // Supply initial dimensions because these nodes are rebuilt without measured geometry.
    initialWidth: CONVERSATION_NODE_WIDTH,
    initialHeight: 120,
    position: layout.get(node.id) ?? { x: (index % 3) * 460, y: Math.floor(index / 3) * 180 },
    selected: selectedId === node.id,
    draggable: node.kind === "predicate",
    data: {
      node,
      npcName,
      npcHead,
      destinations,
      conditionSummary:
        node.kind === "condition"
          ? node.condition
            ? summarizeQuestCondition(
                node.condition,
                new Map(storyResources.map((resource) => [resource.key, resource.label])),
                conditions,
              )
            : t("chooseRule")
          : undefined,
      actionSummary:
        node.kind === "action"
          ? conversationActionPreview(actions, node.actionType, node.config, destinations, storyResources)
          : undefined,
      actionDetail:
        node.kind === "action"
          ? conversationActionDetail(actions, node.actionType, node.config, storyResources)
          : undefined,
      conditionName:
        node.kind === "condition"
          ? conversationConditionName(node.condition, storyResources, actions("ifElse"))
          : undefined,
      ...nodeActions(conversation, node),
      ...callbacks,
    } satisfies ConversationNodeData,
  }));
  for (const conversationNode of conversation.nodes) {
    const position = layout.get(conversationNode.id);
    if (!position) continue;
    const actions = nodeActions(conversation, conversationNode);
    if (conversationNode.kind === "message" && (actions.canAddMessage || actions.canAddReply || actions.canAddAction)) {
      nodes.push({
        id: `create_${conversationNode.id}`,
        type: "messageCreate",
        position: { x: position.x + 176 - 20, y: position.y + 158 },
        selectable: false,
        draggable: false,
        data: {
          messageId: conversationNode.id,
          canAddMessage: actions.canAddMessage,
          canAddReply: actions.canAddReply,
          canAddAction: actions.canAddAction,
          onAddMessageForMessage: callbacks.onAddMessageForMessage,
          onAddReply: callbacks.onAddReply,
          onOpenActionPicker: callbacks.onOpenActionPicker,
        } satisfies MessageCreateData,
      });
    }
    if (conversationNode.kind === "condition") {
      for (const branch of ["true", "false"] as const) {
        if (conversation.edges.some((edge) => edge.source === conversationNode.id && edge.branch === branch)) continue;
        const slot = layout.get(conversationBranchSlot(conversationNode.id, branch))!;
        nodes.push({
          id: conversationBranchSlot(conversationNode.id, branch),
          type: "linearCreate",
          position: { x: slot.x + 156, y: slot.y },
          selectable: false,
          draggable: false,
          data: {
            sourceId: conversationNode.id,
            branch,
            onAddMessage: callbacks.onAddMessage,
            onOpenActionPicker: callbacks.onOpenActionPicker,
          } satisfies LinearCreateData,
        });
      }
    }
    if (
      conversationNode.kind !== "message" &&
      conversationNode.kind !== "condition" &&
      conversationNode.kind !== "predicate" &&
      actions.canAddMessage
    ) {
      nodes.push({
        id: `create_${conversationNode.id}`,
        type: "linearCreate",
        position: { x: position.x + 176 - 20, y: position.y + 146 },
        selectable: false,
        draggable: false,
        data: {
          sourceId: conversationNode.id,
          onAddMessage: callbacks.onAddMessage,
          onOpenActionPicker: callbacks.onOpenActionPicker,
        } satisfies LinearCreateData,
      });
    }
  }
  for (const message of conversation.nodes.filter((node) => node.kind === "message")) {
    const replyIds = conversation.edges
      .filter((edge) => edge.source === message.id)
      .map((edge) => edge.target)
      .filter((id) => conversation.nodes.find((node) => node.id === id)?.kind === "reply");
    if (replyIds.length === 0 || replyIds.length >= CONVERSATION_MAX_REPLIES_PER_MESSAGE) continue;
    for (let index = 0; index <= replyIds.length; index += 1) {
      const before = index > 0 ? layout.get(replyIds[index - 1]) : null;
      const after = index < replyIds.length ? layout.get(replyIds[index]) : null;
      const anchor = before ?? after;
      if (!anchor) continue;
      const x =
        before && after
          ? (before.x + after.x) / 2 + CONVERSATION_NODE_WIDTH / 2 - INSERT_REPLY_NODE_SIZE / 2
          : before
            ? before.x + CONVERSATION_NODE_WIDTH + INSERT_REPLY_SIDE_GAP
            : after!.x - INSERT_REPLY_SIDE_GAP - INSERT_REPLY_NODE_SIZE;
      nodes.push({
        id: `insert_${message.id}_${index}`,
        type: "insertReply",
        position: { x, y: anchor.y + INSERT_REPLY_CENTER_Y },
        selectable: false,
        draggable: false,
        data: { parentId: message.id, index, onInsertReply: callbacks.onInsertReply } satisfies InsertReplyData,
      });
    }
  }
  return nodes;
}

export function toFlowEdges(conversation: ConversationDefinition, t: EditorT): Edge[] {
  const edges = [...conversation.edges];
  for (const node of conversation.nodes) {
    if (node.kind !== "condition") continue;
    for (const branch of ["true", "false"] as const) {
      if (!edges.some((edge) => edge.source === node.id && edge.branch === branch)) {
        edges.push({
          id: conversationBranchSlot(node.id, branch),
          source: node.id,
          target: conversationBranchSlot(node.id, branch),
          branch,
        });
      }
    }
  }
  return edges.map((edge) => ({
    id: edge.id,
    source: edge.source,
    target: edge.target,
    sourceHandle: edge.branch ?? "out",
    targetHandle: "in",
    label:
      edge.targetPort === "condition"
        ? t("condition")
        : edge.branch
          ? edge.branch === "true"
            ? t("true")
            : t("false")
          : undefined,
    ...conversationEdgeOptions,
  }));
}

export function nodeActions(conversation: ConversationDefinition, node: ConversationNode) {
  const childIds = conversation.edges.filter((edge) => edge.source === node.id).map((edge) => edge.target);
  const children = childIds
    .map((id) => conversation.nodes.find((item) => item.id === id))
    .filter((item): item is ConversationNode => !!item);
  if (node.kind === "message") {
    const options = creationOptionsForMessage(conversation, node.id);
    return {
      isRoot: node.id === conversation.rootMessageId,
      canAddMessage: options.canAddMessage,
      canAddReply: options.canAddReply,
      canAddAction: options.canAddAction,
      canInsertReplyBefore: false,
      canInsertReplyAfter: false,
      siblingParentId: null,
      siblingIndex: -1,
    };
  }
  const parentEdge = conversation.edges.find((edge) => edge.target === node.id);
  const siblings = parentEdge
    ? conversation.edges
        .filter((edge) => edge.source === parentEdge.source)
        .map((edge) => conversation.nodes.find((item) => item.id === edge.target))
        .filter((item): item is ConversationNode => !!item && item.kind === "reply")
    : [];
  const siblingIndex = siblings.findIndex((item) => item.id === node.id);
  return {
    isRoot: false,
    canAddMessage: children.length === 0,
    canAddReply: false,
    canAddAction: children.length === 0,
    canInsertReplyBefore: false,
    canInsertReplyAfter: false,
    siblingParentId: parentEdge?.source ?? null,
    siblingIndex,
  };
}

export const conversationEdgeOptions = {
  style: { stroke: "var(--border-strong)", strokeWidth: 2 },
  labelStyle: { fill: "var(--foreground)", fontSize: 11, fontWeight: 600 },
  labelBgStyle: { fill: "var(--surface-raised)" },
  labelBgPadding: [8, 4] as [number, number],
  labelBgBorderRadius: 999,
} satisfies Partial<Edge>;

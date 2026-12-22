import { useEffect, useMemo, useState } from "react";
import { type Node } from "@xyflow/react";
import {
  toFlowNodes,
  toFlowEdges,
} from "@/features/studio-flow/components/conversations/editor/conversation-graph-model";
import type { useConversationControlState } from "@/features/studio-flow/components/conversations/editor/use-conversation-control-state";
import type { ConversationEditorProps } from "@/features/studio-flow/components/conversations/editor/conversation-editor-props";
import type { useConversationEditing } from "@/features/studio-flow/components/conversations/editor/use-conversation-editing";

export function useConversationGraph({
  conversation,
  selectedId,
  npcName,
  npcHead,
  destinations,
  storyResources,
  t,
  actions,
  conditions,
  addMessageBelowMessage,
  addReply,
  insertReply,
  addMessage,
  openActionPicker,
  requestDeleteNode,
}: Pick<
  ReturnType<typeof useConversationControlState>,
  "conversation" | "selectedId" | "t" | "actions" | "conditions"
> &
  Pick<ConversationEditorProps, "npcName" | "npcHead"> & {
    storyResources: NonNullable<ConversationEditorProps["storyResources"]>;
    destinations: NonNullable<ConversationEditorProps["destinations"]>;
  } & Pick<
    ReturnType<typeof useConversationEditing>,
    "addMessageBelowMessage" | "addReply" | "insertReply" | "addMessage" | "openActionPicker" | "requestDeleteNode"
  >) {
  const computedNodes = useMemo(
    () =>
      toFlowNodes(conversation, selectedId, npcName, npcHead, destinations, storyResources, t, actions, conditions, {
        onAddMessageForMessage: addMessageBelowMessage,
        onAddReply: addReply,
        onInsertReply: insertReply,
        onAddMessage: addMessage,
        onOpenActionPicker: openActionPicker,
        onDelete: requestDeleteNode,
      }),
    [
      conversation,
      selectedId,
      npcName,
      npcHead,
      destinations,
      storyResources,
      t,
      actions,
      conditions,
      addMessageBelowMessage,
      addReply,
      insertReply,
      addMessage,
      openActionPicker,
      requestDeleteNode,
    ],
  );
  const [nodes, setNodes] = useState<Node[]>(computedNodes);

  useEffect(() => {
    setNodes(computedNodes);
  }, [computedNodes]);

  const edges = useMemo(() => toFlowEdges(conversation, t), [conversation, t]);

  return {
    nodes,
    edges,
  };
}

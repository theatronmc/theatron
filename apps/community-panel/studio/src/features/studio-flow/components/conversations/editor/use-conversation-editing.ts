import { useCallback } from "react";
import type { ConversationBranch, ConversationDefinition } from "@apeyron-engineering/shared-types";
import { type ConversationPickerValue } from "@/features/studio-flow/components/conversations/conversation-action-picker";
import {
  addActionForNode,
  addConditionForNode,
  addMessageForMessage,
  addMessageForNode,
  addReplyForMessage,
  insertReplyForMessage,
  removeConversationNode,
} from "@/features/studio-flow/components/conversations/conversation-editor-model";
import type { useConversationControlState } from "@/features/studio-flow/components/conversations/editor/use-conversation-control-state";
import type { ConversationEditorProps } from "@/features/studio-flow/components/conversations/editor/conversation-editor-props";

export function useConversationEditing({
  conversation,
  onChange,
  setSelectedId,
  setEditingId,
  setPendingActionSourceId,
  setPendingDeleteId,
  pendingDeleteId,
}: Pick<
  ReturnType<typeof useConversationControlState>,
  | "conversation"
  | "setSelectedId"
  | "setEditingId"
  | "setPendingActionSourceId"
  | "setPendingDeleteId"
  | "pendingDeleteId"
> &
  Pick<ConversationEditorProps, "onChange">) {
  const commitCreatedNode = useCallback(
    (next: ConversationDefinition) => {
      onChange(next);
      const created = next.nodes.at(-1);
      if (created && created.id !== conversation.nodes.at(-1)?.id) {
        setSelectedId(created.id);
        setEditingId(created.id);
      }
    },
    [conversation, onChange, setEditingId, setSelectedId],
  );

  const addMessageBelowMessage = useCallback(
    (messageId: string) => {
      commitCreatedNode(addMessageForMessage(conversation, messageId));
    },
    [commitCreatedNode, conversation],
  );

  const addReply = useCallback(
    (messageId: string) => {
      commitCreatedNode(addReplyForMessage(conversation, messageId));
    },
    [commitCreatedNode, conversation],
  );

  const insertReply = useCallback(
    (messageId: string, index: number) => {
      commitCreatedNode(insertReplyForMessage(conversation, messageId, index));
    },
    [commitCreatedNode, conversation],
  );

  const addMessage = useCallback(
    (sourceId: string, branch?: ConversationBranch) => {
      commitCreatedNode(addMessageForNode(conversation, sourceId, branch));
    },
    [commitCreatedNode, conversation],
  );

  const addAction = useCallback(
    (sourceId: string, actionType: ConversationPickerValue, branch?: ConversationBranch) => {
      const next =
        actionType === "condition"
          ? addConditionForNode(conversation, sourceId, branch)
          : addActionForNode(conversation, sourceId, actionType, branch);
      commitCreatedNode(next);
    },
    [commitCreatedNode, conversation],
  );
  const openActionPicker = useCallback(
    (sourceId: string, branch?: ConversationBranch) => setPendingActionSourceId({ sourceId, branch }),
    [setPendingActionSourceId],
  );

  const requestDeleteNode = useCallback(
    (nodeId: string) => {
      if (nodeId === conversation.rootMessageId) return;
      setPendingDeleteId(nodeId);
    },
    [conversation.rootMessageId, setPendingDeleteId],
  );

  const confirmDeleteNode = useCallback(() => {
    if (!pendingDeleteId || pendingDeleteId === conversation.rootMessageId) return;
    const next = removeConversationNode(conversation, pendingDeleteId);
    onChange(next);
    setEditingId((current) => (current === pendingDeleteId ? null : current));
    setSelectedId(conversation.rootMessageId);
    setPendingDeleteId(null);
  }, [conversation, onChange, pendingDeleteId, setEditingId, setPendingDeleteId, setSelectedId]);

  return {
    addMessageBelowMessage,
    addReply,
    insertReply,
    addMessage,
    addAction,
    openActionPicker,
    requestDeleteNode,
    confirmDeleteNode,
  };
}

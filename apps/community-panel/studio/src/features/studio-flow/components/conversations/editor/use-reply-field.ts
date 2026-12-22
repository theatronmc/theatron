import { useEffect, type RefObject } from "react";
import {
  CONVERSATION_MAX_REPLY_TEXT_LENGTH,
  type ConversationDefinition,
  type ConversationNode,
} from "@apeyron-engineering/shared-types";
import { updateConversationNodeText } from "@/features/studio-flow/components/conversations/conversation-editor-model";

export function useReplyField({
  editingNode,
  conversation,
  onChange,
  replyFieldRef,
}: {
  editingNode: ConversationNode | null;
  conversation: ConversationDefinition;
  onChange: (conversation: ConversationDefinition) => void;
  replyFieldRef: RefObject<HTMLTextAreaElement | null>;
}) {
  const insertReplyPlaceholder = (token: string, at: number | null = null) => {
    const node = editingNode;
    if (node?.kind !== "reply") return;
    const field = replyFieldRef.current;
    const start = at ?? field?.selectionStart ?? node.text.length;
    const end = at ?? field?.selectionEnd ?? start;
    const next = `${node.text.slice(0, start)}${token}${node.text.slice(end)}`;
    if (next.length > CONVERSATION_MAX_REPLY_TEXT_LENGTH) return;
    onChange(updateConversationNodeText(conversation, node.id, next));
    requestAnimationFrame(() => {
      field?.focus();
      field?.setSelectionRange(start + token.length, start + token.length);
    });
  };
  const editingReplyId = editingNode?.kind === "reply" ? editingNode.id : null;
  useEffect(() => {
    if (editingReplyId !== null) replyFieldRef.current?.focus();
  }, [editingReplyId, replyFieldRef]);
  return insertReplyPlaceholder;
}

import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { type ReactFlowInstance } from "@xyflow/react";
import { type ConversationBranch } from "@apeyron-engineering/shared-types";
import { useSound } from "@/components/ui/sound";
import { inlineConversationConditions } from "@/features/studio-flow/components/conversations/conversation-editor-model";
import { useConversationPlaceholderChips } from "@/features/studio-flow/components/conversations/conversation-placeholders";
import type { ConversationEditorProps } from "@/features/studio-flow/components/conversations/editor/conversation-editor-props";

export function useConversationControlState({
  authoredConversation,
}: {
  authoredConversation: ConversationEditorProps["conversation"];
}) {
  const t = useTranslations("ConversationEditor");
  const actions = useTranslations("ConversationActions");
  const conditions = useTranslations("QuestConditions");
  const placeholderChips = useConversationPlaceholderChips();
  const conversation = useMemo(() => inlineConversationConditions(authoredConversation), [authoredConversation]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(conversation.rootMessageId);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [pendingActionSourceId, setPendingActionSourceId] = useState<{
    sourceId: string;
    branch?: ConversationBranch;
  } | null>(null);
  const [dragDepth, setDragDepth] = useState(0);
  const [reactFlow, setReactFlow] = useState<ReactFlowInstance | null>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const { play } = useSound();

  useEffect(() => {
    setSelectedId((current) =>
      conversation.nodes.some((node) => node.id === current) ? current : conversation.rootMessageId,
    );
  }, [conversation.nodes, conversation.rootMessageId]);

  return {
    t,
    actions,
    conditions,
    placeholderChips,
    conversation,
    editingId,
    setEditingId,
    selectedId,
    setSelectedId,
    pendingDeleteId,
    setPendingDeleteId,
    pendingActionSourceId,
    setPendingActionSourceId,
    dragDepth,
    setDragDepth,
    reactFlow,
    setReactFlow,
    canvasRef,
    play,
  };
}

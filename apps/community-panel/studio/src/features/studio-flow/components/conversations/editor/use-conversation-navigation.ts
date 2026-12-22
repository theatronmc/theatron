import { useCallback } from "react";
import { motionMs } from "@apeyron-engineering/shared-components/motion";
import type { useConversationGraph } from "@/features/studio-flow/components/conversations/editor/use-conversation-graph";
import type { useConversationControlState } from "@/features/studio-flow/components/conversations/editor/use-conversation-control-state";

export function useConversationNavigation({
  nodes,
  setSelectedId,
  reactFlow,
  editingId,
  setEditingId,
  selectedId,
  conversation,
}: Pick<ReturnType<typeof useConversationGraph>, "nodes"> &
  Pick<
    ReturnType<typeof useConversationControlState>,
    "setSelectedId" | "reactFlow" | "editingId" | "setEditingId" | "selectedId" | "conversation"
  >) {
  const focusNode = useCallback(
    (nodeId: string) => {
      const target = nodes.find((node) => node.id === nodeId);
      setSelectedId(nodeId);
      if (target && reactFlow) {
        void reactFlow.setCenter(target.position.x + 160, target.position.y + 70, {
          duration: motionMs("--duration-fast", 250),
          zoom: 0.92,
        });
      }
    },
    [nodes, reactFlow, setSelectedId],
  );

  const closeEditor = useCallback(() => {
    if (editingId) focusNode(editingId);
    setEditingId(null);
  }, [editingId, focusNode, setEditingId]);

  const navigate = useCallback(
    (direction: "up" | "down" | "left" | "right") => {
      const current = selectedId ? conversation.nodes.find((node) => node.id === selectedId) : null;
      if (!current) return false;
      const parentEdge = conversation.edges.find((edge) => edge.target === current.id);
      const childIds = conversation.edges.filter((edge) => edge.source === current.id).map((edge) => edge.target);
      if (direction === "up" && parentEdge) {
        focusNode(parentEdge.source);
        return true;
      }
      if (direction === "down" && childIds[0]) {
        focusNode(childIds[0]);
        return true;
      }
      if ((direction === "left" || direction === "right") && parentEdge) {
        const siblings = conversation.edges
          .filter((edge) => edge.source === parentEdge.source)
          .map((edge) => edge.target);
        const index = siblings.indexOf(current.id);
        const next = direction === "left" ? siblings[index - 1] : siblings[index + 1];
        if (next) {
          focusNode(next);
          return true;
        }
      }
      return false;
    },
    [conversation.edges, conversation.nodes, focusNode, selectedId],
  );

  return {
    closeEditor,
    navigate,
  };
}

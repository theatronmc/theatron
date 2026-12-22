import { useRef, useState } from "react";
import type { FlowPageBody, FlowPageNode } from "@apeyron-engineering/shared-types";
import { dialoguesOrphanedBy } from "@/features/studio-flow/components/flow/page-dialogues";
import { toReactNodes } from "@/features/studio-flow/components/flow/canvas/canvas-model";
import type { usePageCanvasEdges } from "@/features/studio-flow/components/flow/canvas/use-page-canvas-edges";
import type { usePageCanvasState } from "@/features/studio-flow/components/flow/canvas/use-page-canvas-state";

export interface PendingRemoval {
  nodeIds: Set<string>;
  edgeIds: Set<string>;
  dialogues: FlowPageNode[];
}

/** Delete nodes and edges, asking first when the delete would leave a dialogue without its opener. */
export function usePageCanvasRemoval({
  page,
  allPages,
  selectedId,
  projectedEdges,
  setNodes,
  setEdges,
  onChange,
  clearSelection,
}: {
  page: FlowPageBody;
  allPages: FlowPageBody[];
  selectedId: string;
  projectedEdges: ReturnType<typeof usePageCanvasEdges>["projectedEdges"];
  setNodes: ReturnType<typeof usePageCanvasState>["setNodes"];
  setEdges: ReturnType<typeof usePageCanvasEdges>["setEdges"];
  onChange: (page: FlowPageBody) => boolean;
  clearSelection: () => void;
}) {
  const [pendingRemoval, setPendingRemoval] = useState<PendingRemoval | null>(null);
  const removalSettled = useRef(false);
  const restoreCanvas = () => {
    setNodes(toReactNodes(page.nodes));
    setEdges(projectedEdges);
  };
  const commitRemoval = (nodeIds: Set<string>, edgeIds: Set<string>) => {
    const remaining = page.nodes.filter((node) => !nodeIds.has(node.id));
    const accepted = onChange({
      ...page,
      nodes: remaining,
      edges: page.edges.filter(
        (edge) => !edgeIds.has(edge.id) && !nodeIds.has(edge.source) && !nodeIds.has(edge.target),
      ),
    });
    if (accepted && nodeIds.has(selectedId)) clearSelection();
    if (!accepted) restoreCanvas();
  };
  const removeElements = (nodeIds: Set<string>, edgeIds = new Set<string>()) => {
    const dialogues = dialoguesOrphanedBy(page, allPages, nodeIds);
    if (!dialogues.length) return commitRemoval(nodeIds, edgeIds);
    removalSettled.current = false;
    setPendingRemoval({ nodeIds, edgeIds, dialogues });
  };
  const settle = (removal: PendingRemoval | null, withDialogues: boolean) => {
    if (!removal) return;
    removalSettled.current = true;
    commitRemoval(
      withDialogues ? new Set([...removal.nodeIds, ...removal.dialogues.map((node) => node.id)]) : removal.nodeIds,
      removal.edgeIds,
    );
  };

  return {
    pendingRemoval,
    removeElements,
    dismissRemoval: () => {
      if (!removalSettled.current) restoreCanvas();
      setPendingRemoval(null);
    },
    removeWithDialogues: () => settle(pendingRemoval, true),
    removeKeepingDialogues: () => settle(pendingRemoval, false),
  };
}

import type { MouseEvent as ReactMouseEvent } from "react";
import type { Edge, NodeChange, OnSelectionChangeParams, Viewport } from "@xyflow/react";
import { FLOW_BOOK_CANVAS_LIMITS, type FlowPageBody } from "@apeyron-engineering/shared-types";
import {
  INSPECTOR_SHRINKS_CANVAS_MIN_WIDTH_PX,
  viewportXRevealingNode,
} from "@/features/studio-flow/components/flow/flow-canvas-chrome";
import {
  NODE_CARD_WIDTH_PX,
  clampCoordinate,
  type PageCanvasNode,
} from "@/features/studio-flow/components/flow/canvas/canvas-model";
import type { usePageCanvasState } from "@/features/studio-flow/components/flow/canvas/use-page-canvas-state";

type CanvasState = ReturnType<typeof usePageCanvasState>;

/** The page with the nodes the user dropped at their new positions, or null when none moved. */
function pageWithDroppedNodes(page: FlowPageBody, changes: NodeChange<PageCanvasNode>[]): FlowPageBody | null {
  const positions = new Map<string, { x: number; y: number }>();
  for (const change of changes) {
    if (change.type === "position" && !change.dragging && change.position) {
      positions.set(change.id, change.position);
    }
  }
  const nextNodes = page.nodes.map((node) => {
    const position = positions.get(node.id);
    return position ? { ...node, x: clampCoordinate(position.x), y: clampCoordinate(position.y) } : node;
  });
  const moved = nextNodes.some((node, index) => node.x !== page.nodes[index]?.x || node.y !== page.nodes[index]?.y);
  return moved ? { ...page, nodes: nextNodes } : null;
}

/** The React Flow callbacks that move, select, open and frame nodes. */
export function usePageCanvasFlowEvents({
  page,
  disabled,
  onChange,
  state,
}: {
  page: FlowPageBody;
  disabled?: boolean;
  onChange: (page: FlowPageBody) => boolean;
  state: Pick<
    CanvasState,
    | "onNodesChange"
    | "setNodes"
    | "setSelectedId"
    | "openDedicatedEditor"
    | "setPickerPosition"
    | "setPickerOpen"
    | "viewport"
    | "setViewport"
    | "canvasRef"
    | "authoredViewportGesture"
  >;
}) {
  const {
    onNodesChange,
    setNodes,
    setSelectedId,
    openDedicatedEditor,
    setPickerPosition,
    setPickerOpen,
    viewport,
    setViewport,
    canvasRef,
    authoredViewportGesture,
  } = state;

  // Wait for the docked inspector to finish resizing before reading canvas width.
  const revealAfterInspectorResize = (target: { x: number }) => {
    requestAnimationFrame(() => {
      const canvasWidth = canvasRef.current?.clientWidth;
      if (!canvasWidth) return;
      setViewport((current: Viewport) => {
        const x = viewportXRevealingNode({
          viewport: current,
          nodeX: target.x,
          nodeWidth: NODE_CARD_WIDTH_PX,
          canvasWidth,
        });
        if (x === null) return current;
        authoredViewportGesture.current = false;
        return { ...current, x: clampCoordinate(x) };
      });
    });
  };

  return {
    onNodesChange: (changes: NodeChange<PageCanvasNode>[]) => {
      onNodesChange(changes);
      const next = pageWithDroppedNodes(page, changes);
      if (next) onChange(next);
    },
    onNodeDoubleClick: (_event: ReactMouseEvent, node: PageCanvasNode) => {
      const target = page.nodes.find((entry) => entry.id === node.id);
      if (target && openDedicatedEditor(target)) return;
      setSelectedId(node.id);
      setNodes((current) => current.map((entry) => ({ ...entry, selected: entry.id === node.id })));
    },
    onPaneContextMenu: (event: ReactMouseEvent | MouseEvent) => {
      event.preventDefault();
      if (disabled || page.nodes.length >= FLOW_BOOK_CANVAS_LIMITS.nodes) return;
      const pane = event.currentTarget as HTMLElement;
      const bounds = pane.getBoundingClientRect();
      setPickerPosition({
        x: (event.clientX - bounds.left - viewport.x) / viewport.zoom,
        y: (event.clientY - bounds.top - viewport.y) / viewport.zoom,
      });
      setPickerOpen(true);
    },
    onSelectionChange: ({ nodes: selectedNodes }: OnSelectionChangeParams<PageCanvasNode, Edge>) => {
      const [only] = selectedNodes;
      const nextId = selectedNodes.length === 1 && only ? only.id : "";
      setSelectedId(nextId);
      if (!nextId || window.innerWidth < INSPECTOR_SHRINKS_CANVAS_MIN_WIDTH_PX) return;
      const target = page.nodes.find((node) => node.id === nextId);
      if (target) revealAfterInspectorResize(target);
    },
    onMoveEnd: (_event: unknown, next: Viewport) => {
      if (!authoredViewportGesture.current) return;
      authoredViewportGesture.current = false;
      const bounded = { ...next, x: clampCoordinate(next.x), y: clampCoordinate(next.y) };
      if (JSON.stringify(bounded) !== JSON.stringify(page.viewport)) onChange({ ...page, viewport: bounded });
    },
  };
}

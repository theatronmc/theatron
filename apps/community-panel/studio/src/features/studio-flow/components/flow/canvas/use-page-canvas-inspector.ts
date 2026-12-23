import type { FlowPageNode } from "@apeyron-engineering/shared-types";
import { INSPECTOR_SHRINKS_CANVAS_MIN_WIDTH_PX } from "@/features/studio-flow/components/flow/flow-canvas-chrome";
import { NODE_CARD_WIDTH_PX, clampCoordinate } from "@/features/studio-flow/components/flow/canvas/canvas-model";
import type { usePageCanvasState } from "@/features/studio-flow/components/flow/canvas/use-page-canvas-state";

export function usePageCanvasInspector({
  state,
  clearSelection,
}: {
  state: Pick<ReturnType<typeof usePageCanvasState>, "canvasRef" | "authoredViewportGesture" | "setViewport">;
  clearSelection: () => void;
}) {
  const { canvasRef, authoredViewportGesture, setViewport } = state;
  const focusCanvas = () => canvasRef.current?.focus({ preventScroll: true });

  return {
    closeInspector: () => {
      clearSelection();
      focusCanvas();
    },
    locateNode: (node: FlowPageNode) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      if (window.innerWidth < INSPECTOR_SHRINKS_CANVAS_MIN_WIDTH_PX) clearSelection();
      authoredViewportGesture.current = false;
      setViewport((current) => ({
        ...current,
        x: clampCoordinate(canvas.clientWidth / 2 - (node.x + NODE_CARD_WIDTH_PX / 2) * current.zoom),
        y: clampCoordinate(canvas.clientHeight / 2 - node.y * current.zoom),
      }));
      focusCanvas();
    },
  };
}

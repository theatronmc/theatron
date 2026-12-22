import { useEffect, useEffectEvent, useRef } from "react";
import type { Viewport } from "@xyflow/react";
import { FLOW_BOOK_CANVAS_LIMITS } from "@apeyron-engineering/shared-types";
import { TOUR_ZOOM, clampCoordinate } from "@/features/studio-flow/components/flow/canvas/canvas-model";
import type { usePageCanvasState } from "@/features/studio-flow/components/flow/canvas/use-page-canvas-state";

type CanvasState = ReturnType<typeof usePageCanvasState>;

/** Zoom to the page while the guided tour asks for it, and restore the previous viewport afterwards. */
export function usePageCanvasTourZoom({
  tourZoom,
  state,
  clearSelection,
}: {
  tourZoom: boolean;
  state: Pick<
    CanvasState,
    "canvasRef" | "authoredViewportGesture" | "viewport" | "nodes" | "getNodesBounds" | "setViewport"
  >;
  clearSelection: () => void;
}) {
  const { canvasRef, authoredViewportGesture, viewport, nodes, getNodesBounds, setViewport } = state;
  // Restore the pre-tour viewport without writing either zoom change into the page.
  const viewportBeforeTour = useRef<Viewport | null>(null);
  // The zoom starts from the viewport and the nodes as they are when the tour begins, and a change
  // to either must not restart it, so the start reads them as an effect event.
  const zoomForTour = useEffectEvent(() => {
    const canvas = canvasRef.current;
    if (!canvas || viewportBeforeTour.current) return;
    authoredViewportGesture.current = false;
    clearSelection();
    viewportBeforeTour.current = viewport;
    const zoom = Math.min(Math.max(viewport.zoom, TOUR_ZOOM), FLOW_BOOK_CANVAS_LIMITS.maxZoom);
    const bounds = getNodesBounds(nodes);
    setViewport({
      zoom,
      x: clampCoordinate(canvas.clientWidth / 2 - (bounds.x + bounds.width / 2) * zoom),
      y: clampCoordinate(canvas.clientHeight / 2 - (bounds.y + bounds.height / 2) * zoom),
    });
  });
  useEffect(() => {
    if (tourZoom) {
      zoomForTour();
      return;
    }
    if (viewportBeforeTour.current) setViewport(viewportBeforeTour.current);
    viewportBeforeTour.current = null;
  }, [tourZoom, setViewport]);
}

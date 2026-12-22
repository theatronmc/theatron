import { useEffect, useRef } from "react";
import type { Viewport } from "@xyflow/react";
import { FLOW_BOOK_CANVAS_LIMITS } from "@apeyron-engineering/shared-types";
import { TOUR_ZOOM, clampCoordinate } from "@/features/studio-flow/components/flow/canvas/canvas-model";
import type { usePageCanvasState } from "@/features/studio-flow/components/flow/canvas/use-page-canvas-state";
import { useLatestCallback } from "@/hooks/use-latest-callback";

type CanvasState = ReturnType<typeof usePageCanvasState>;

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
  const viewportBeforeTour = useRef<Viewport | null>(null);
  const startTourZoom = useLatestCallback(() => {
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
  const endTourZoom = useLatestCallback(() => {
    if (viewportBeforeTour.current) setViewport(viewportBeforeTour.current);
    viewportBeforeTour.current = null;
  });
  useEffect(() => {
    if (tourZoom) startTourZoom();
    else endTourZoom();
  }, [tourZoom, startTourZoom, endTourZoom]);
}

import { useCallback, useEffect, useRef } from "react";
import type { useMapToolState } from "@/features/studio-world/components/world-map/editor/use-map-tool-state";
import type { useRenderControl } from "@/features/studio-world/components/world-map/editor/use-render-control";
import type { useRegionCompletion } from "@/features/studio-world/components/world-map/editor/use-region-completion";

export function useMapKeyboard({
  viewport, selectedWorld, drawing, setDrawing, completePolygon, mapBoxRef,
}: Pick<ReturnType<typeof useMapToolState>,
    | "viewport"
    | "drawing"
    | "setDrawing"
    | "mapBoxRef"
  > & Pick<ReturnType<typeof useRenderControl>,
    | "selectedWorld"
  > & Pick<ReturnType<typeof useRegionCompletion>,
    | "completePolygon"
  >) {

  const {
    animateTo,
    cancelAnimation: cancelAnim,
    zoomFromCenter,
  } = viewport;

  const fitWholeWorld = useCallback(() => {
    if (
      selectedWorld &&
      Number.isFinite(selectedWorld.spawnX) &&
      Number.isFinite(selectedWorld.spawnZ)
    ) {
      animateTo(selectedWorld.spawnX!, selectedWorld.spawnZ!, 512);
    }
  }, [animateTo, selectedWorld]);

  const legendKeyDownRef = useRef<
    (event: React.KeyboardEvent<HTMLDivElement>) => void
  >(() => undefined);

  const handleMapKeyDown = useCallback((event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!drawing) {
      legendKeyDownRef.current(event);
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      setDrawing(null);
      return;
    }
    if (event.key === "Backspace") {
      event.preventDefault();
      setDrawing((current) => current
        ? { ...current, vertices: current.vertices.slice(0, -1) }
        : null);
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      completePolygon();
    }
  }, [completePolygon, drawing, setDrawing]);

  useEffect(() => {
    mapBoxRef.current?.focus();
  }, [mapBoxRef]);

  return {
    cancelAnim, zoomFromCenter, fitWholeWorld, legendKeyDownRef, handleMapKeyDown,
  };
}

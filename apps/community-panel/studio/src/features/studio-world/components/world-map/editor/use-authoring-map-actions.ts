import type { WorldMapWorkspaceProps } from "@/features/studio-world/components/world-map/editor/editor-model";
import { useAuthoringLinks } from "@/features/studio-world/components/world-map/editor/use-authoring-links";
import { useMarkerAuthoring } from "@/features/studio-world/components/world-map/editor/use-marker-authoring";
import type { useMapSession } from "@/features/studio-world/components/world-map/editor/use-map-session";
import type { useMapToolState } from "@/features/studio-world/components/world-map/editor/use-map-tool-state";
import { useRegionCompletion } from "@/features/studio-world/components/world-map/editor/use-region-completion";
import { useRegionDrawing } from "@/features/studio-world/components/world-map/editor/use-region-drawing";

export function useAuthoringMapActions({
  toolState,
  session,
  serverId,
  selectedWorldKey,
  selection,
  onSelection,
}: {
  toolState: ReturnType<typeof useMapToolState>;
  session: ReturnType<typeof useMapSession>;
} & Pick<WorldMapWorkspaceProps, "serverId" | "selectedWorldKey" | "selection" | "onSelection">) {
  const { t, drawing, setDrawing, setOpeningAuthoring, router, setSelectedVertex, viewport, readOnly } = toolState;
  const { mapRef, dirty, patch, engine, engineSaving, authoringSessionStore } = session;

  const { openRegionAuthoring, openMarkerFlow } = useAuthoringLinks({
    mapRef,
    dirty,
    t,
    setOpeningAuthoring,
    router,
    serverId,
    selectedWorldKey,
  });

  const { mutate, completePolygon } = useRegionCompletion({
    patch,
    drawing,
    t,
    setDrawing,
    onSelection,
  });

  const { addMarker, createNpc, patchMarker, patchZone } = useMarkerAuthoring({
    t,
    mapRef,
    patch,
    onSelection,
    engine,
    engineSaving,
    dirty,
    authoringSessionStore,
    mutate,
  });

  const {
    patchZoneVertices,
    selectAuthoredRegion,
    insertAuthoredRegionMidpoint,
    warnRegionVertexLimit,
    startAuthoredRegionVertexDrag,
    deleteSelected,
  } = useRegionDrawing({
    t,
    mapRef,
    patchZone,
    onSelection,
    setSelectedVertex,
    viewport,
    readOnly,
    selection,
    mutate,
  });

  return {
    openRegionAuthoring,
    openMarkerFlow,
    completePolygon,
    addMarker,
    createNpc,
    patchMarker,
    patchZone,
    patchZoneVertices,
    selectAuthoredRegion,
    insertAuthoredRegionMidpoint,
    warnRegionVertexLimit,
    startAuthoredRegionVertexDrag,
    deleteSelected,
  };
}

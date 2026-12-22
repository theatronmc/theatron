import type { WorldMapWorkspaceProps } from "@/features/studio-world/components/world-map/editor/editor-model";
import type { useAuthoringMapActions } from "@/features/studio-world/components/world-map/editor/use-authoring-map-actions";
import { useMapCapabilities } from "@/features/studio-world/components/world-map/editor/use-map-capabilities";
import { useMapKeyboard } from "@/features/studio-world/components/world-map/editor/use-map-keyboard";
import { useMapPointerInteraction } from "@/features/studio-world/components/world-map/editor/use-map-pointer-interaction";
import type { useMapSession } from "@/features/studio-world/components/world-map/editor/use-map-session";
import type { useMapToolState } from "@/features/studio-world/components/world-map/editor/use-map-tool-state";
import { usePlayerTeleportDrag } from "@/features/studio-world/components/world-map/editor/use-player-teleport-drag";
import type { useRenderControl } from "@/features/studio-world/components/world-map/editor/use-render-control";
import { useViewportRenderer } from "@/features/studio-world/components/world-map/editor/use-viewport-renderer";

export function useMapCanvasInteraction({
  toolState,
  renderState,
  session,
  authoring,
  serverId,
  selectedWorldKey,
  selection,
  onSelection,
  composition,
}: {
  toolState: ReturnType<typeof useMapToolState>;
  renderState: ReturnType<typeof useRenderControl>;
  session: ReturnType<typeof useMapSession>;
  authoring: ReturnType<typeof useAuthoringMapActions>;
} & Pick<WorldMapWorkspaceProps, "serverId" | "selectedWorldKey" | "selection" | "onSelection" | "composition">) {
  const {
    t,
    tTeleport,
    readOnly,
    mapBoxRef,
    viewport,
    livePresenceStore,
    svgRef,
    tool,
    drawing,
    setDrawing,
    selectedVertex,
    setSelectedVertex,
    moderateKey,
    setModerateKey,
    npcModerateKey,
    openPlayerDetails,
    openNpcDetails,
    playerDrag,
    setPlayerDrag,
    pendingTeleport,
    setPendingTeleport,
    setRenderConfirm,
    pendingRenderIntent,
  } = toolState;
  const {
    selectedWorld,
    serverRegions,
    selectedWorldRenderIntent,
    canControlRendering,
    renderControl,
    dispatchRenderControl,
  } = renderState;
  const { setView, toWorld, map, patch, replace, undo, redo, mapRef } = session;
  const {
    completePolygon,
    addMarker,
    createNpc,
    patchZoneVertices,
    selectAuthoredRegion,
    insertAuthoredRegionMidpoint,
    warnRegionVertexLimit,
    startAuthoredRegionVertexDrag,
    deleteSelected,
  } = authoring;

  const { cancelAnim, zoomFromCenter, fitWholeWorld, legendKeyDownRef, handleMapKeyDown } = useMapKeyboard({
    viewport,
    selectedWorld,
    drawing,
    setDrawing,
    completePolygon,
    mapBoxRef,
  });

  const {
    teleport,
    startPlayerDrag,
    movePlayerDrag,
    cancelPlayerDrag,
    dropPlayerDrag,
    cancelTeleport,
    confirmTeleport,
  } = usePlayerTeleportDrag({
    viewport,
    cancelAnim,
    setModerateKey,
    setPlayerDrag,
    playerDrag,
    livePresenceStore,
    selectedWorldKey,
    setPendingTeleport,
    pendingTeleport,
    tTeleport,
    serverId,
  });

  const { onPointerDown, onPointerMove, endPointer, onPointerLeave, onWheel, startMarkerDrag } =
    useMapPointerInteraction({
      viewport,
      cancelAnim,
      readOnly,
      svgRef,
      toWorld,
      tool,
      onSelection,
      createNpc,
      addMarker,
      drawing,
      setDrawing,
      completePolygon,
      t,
      setView,
      mapRef,
      patch,
      replace,
    });

  const {
    livePlayerLayerCapability,
    liveNpcLayerCapability,
    authoringCanvasCapability,
    markNpcProfileDirty,
    clearNpcProfileDirty,
  } = useMapCapabilities({
    toWorld,
    openPlayerDetails,
    startPlayerDrag,
    movePlayerDrag,
    dropPlayerDrag,
    cancelPlayerDrag,
    moderateKey,
    openNpcDetails,
    npcModerateKey,
    tool,
    selectedVertex,
    drawing,
    selectAuthoredRegion,
    insertAuthoredRegionMidpoint,
    warnRegionVertexLimit,
    setSelectedVertex,
    startAuthoredRegionVertexDrag,
    completePolygon,
    startMarkerDrag,
    redo,
    undo,
    selection,
    mapRef,
    t,
    patchZoneVertices,
    deleteSelected,
    composition,
  });

  const { renderControlButton, renderViewport } = useViewportRenderer({
    canControlRendering,
    selectedWorld,
    selectedWorldRenderIntent,
    t,
    setRenderConfirm,
    dispatchRenderControl,
    renderControl,
    pendingRenderIntent,
    serverId,
    serverRegions,
    selection,
    svgRef,
    onPointerDown,
    onPointerMove,
    endPointer,
    onPointerLeave,
    onWheel,
    readOnly,
    map,
    selectedWorldKey,
    playerDrag,
    pendingTeleport,
    livePlayerLayerCapability,
    liveNpcLayerCapability,
    selectAuthoredRegion,
    startMarkerDrag,
    authoringCanvasCapability,
  });

  return {
    teleport,
    cancelTeleport,
    confirmTeleport,
    zoomFromCenter,
    fitWholeWorld,
    legendKeyDownRef,
    handleMapKeyDown,
    markNpcProfileDirty,
    clearNpcProfileDirty,
    renderControlButton,
    renderViewport,
  };
}

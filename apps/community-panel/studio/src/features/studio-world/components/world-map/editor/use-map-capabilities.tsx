import { useCallback, useEffect, useMemo } from "react";
import { toast } from "sonner";
import { deletePolygonVertex } from "@/features/authoring-kernel/public";
import {
  type LiveNpcLayerCapability,
  type LivePlayerLayerCapability,
} from "@/features/studio-world/components/world-map/world-map-layers";
import { type AuthoringWorldMapCanvasCapability } from "@/features/studio-world/components/world-map/world-map-canvas";
import { PlayerMarker } from "@/features/studio-world/components/world-map/editor/markers/player-marker";
import { NpcLiveMarker } from "@/features/studio-world/components/world-map/editor/markers/npc-live-marker";
import type { useMapSession } from "@/features/studio-world/components/world-map/editor/use-map-session";
import type { useMapToolState } from "@/features/studio-world/components/world-map/editor/use-map-tool-state";
import type { usePlayerTeleportDrag } from "@/features/studio-world/components/world-map/editor/use-player-teleport-drag";
import type { useRegionDrawing } from "@/features/studio-world/components/world-map/editor/use-region-drawing";
import type { useRegionCompletion } from "@/features/studio-world/components/world-map/editor/use-region-completion";
import type { useMapPointerInteraction } from "@/features/studio-world/components/world-map/editor/use-map-pointer-interaction";
import type { WorldMapWorkspaceProps } from "@/features/studio-world/components/world-map/editor/editor-model";

export function useMapCapabilities({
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
}: Pick<ReturnType<typeof useMapSession>, "toWorld" | "redo" | "undo" | "mapRef"> &
  Pick<
    ReturnType<typeof useMapToolState>,
    | "openPlayerDetails"
    | "moderateKey"
    | "openNpcDetails"
    | "npcModerateKey"
    | "tool"
    | "selectedVertex"
    | "drawing"
    | "setSelectedVertex"
    | "t"
  > &
  Pick<
    ReturnType<typeof usePlayerTeleportDrag>,
    "startPlayerDrag" | "movePlayerDrag" | "dropPlayerDrag" | "cancelPlayerDrag"
  > &
  Pick<
    ReturnType<typeof useRegionDrawing>,
    | "selectAuthoredRegion"
    | "insertAuthoredRegionMidpoint"
    | "warnRegionVertexLimit"
    | "startAuthoredRegionVertexDrag"
    | "patchZoneVertices"
    | "deleteSelected"
  > &
  Pick<ReturnType<typeof useRegionCompletion>, "completePolygon"> &
  Pick<ReturnType<typeof useMapPointerInteraction>, "startMarkerDrag"> &
  Pick<WorldMapWorkspaceProps, "selection" | "composition">) {
  const livePlayerLayerCapability = useMemo<LivePlayerLayerCapability>(
    () => ({
      MarkerComponent: PlayerMarker,
      toWorld,
      onTap: openPlayerDetails,
      onDragStart: startPlayerDrag,
      onDragMove: movePlayerDrag,
      onDrop: dropPlayerDrag,
      onDragCancel: cancelPlayerDrag,
      highlightedKey: moderateKey,
    }),
    [moderateKey, openPlayerDetails, cancelPlayerDrag, dropPlayerDrag, movePlayerDrag, startPlayerDrag, toWorld],
  );
  const liveNpcLayerCapability = useMemo<LiveNpcLayerCapability>(
    () => ({ MarkerComponent: NpcLiveMarker, onOpen: openNpcDetails, highlightedKey: npcModerateKey }),
    [npcModerateKey, openNpcDetails],
  );
  const authoringCanvasCapability = useMemo<AuthoringWorldMapCanvasCapability>(
    () => ({
      kind: "authoring",
      tool,
      selectedVertex,
      drawing,
      onSelectRegion: selectAuthoredRegion,
      onInsertRegionMidpoint: insertAuthoredRegionMidpoint,
      onVertexLimit: warnRegionVertexLimit,
      onFocusVertex: setSelectedVertex,
      onStartVertexDrag: startAuthoredRegionVertexDrag,
      onCompleteDrawing: completePolygon,
      onMarkerPointerDown: startMarkerDrag,
    }),
    [
      completePolygon,
      drawing,
      insertAuthoredRegionMidpoint,
      selectAuthoredRegion,
      selectedVertex,
      startAuthoredRegionVertexDrag,
      startMarkerDrag,
      tool,
      warnRegionVertexLimit,
      setSelectedVertex,
    ],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      const editingText = target.tagName === "INPUT" || target.tagName === "TEXTAREA";
      if (!editingText && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
      }
      if ((e.key === "Delete" || e.key === "Backspace") && selection) {
        if (editingText) return;
        if (selection.type === "zone" && selectedVertex !== null && selectedVertex !== undefined) {
          const zone = mapRef.current.zones.find((item) => item.id === selection.id);
          const next = zone && deletePolygonVertex(zone.vertices, selectedVertex);
          if (!next) toast.error(t("toast.minVertices"));
          else {
            patchZoneVertices(selection.id, next);
            setSelectedVertex(null);
          }
          return;
        }
        deleteSelected();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selection, selectedVertex, deleteSelected, patchZoneVertices, redo, undo, t, mapRef, setSelectedVertex]);

  const dirtyNpcProfilesRef = composition.kind === "authoring" ? composition.dirtyNpcProfilesRef : undefined;
  const markNpcProfileDirty = useCallback(
    (markerId: string) => {
      dirtyNpcProfilesRef?.current.add(markerId);
    },
    [dirtyNpcProfilesRef],
  );
  const clearNpcProfileDirty = useCallback(
    (markerId: string) => {
      dirtyNpcProfilesRef?.current.delete(markerId);
    },
    [dirtyNpcProfilesRef],
  );

  return {
    livePlayerLayerCapability,
    liveNpcLayerCapability,
    authoringCanvasCapability,
    markNpcProfileDirty,
    clearNpcProfileDirty,
  };
}

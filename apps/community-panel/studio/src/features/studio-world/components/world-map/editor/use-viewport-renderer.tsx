import { mapGridStep } from "@/features/studio-world/domain/map-grid-step";
import { useCallback } from "react";
import { Play, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { type WorldMapViewportFrameState } from "@/features/studio-world/components/world-map/world-map-viewport-frame";
import { Presence } from "@apeyron-engineering/shared-components/motion";
import { AuthoringSessionWorldMapCanvas } from "@/features/studio-world/components/world-map/world-map-canvas";
import { renderActionLabel, EMPTY_LIVE_NPC_KEYS } from "@/features/studio-world/components/world-map/editor/editor-model";
import { AuthoredNpcHead } from "@/features/studio-world/components/world-map/editor/markers/authored-npc-head";
import { OperatorWorldMapCanvasConnector } from "@/features/studio-world/components/world-map/editor/layers/operator-canvas-connector";
import type { useRenderControl } from "@/features/studio-world/components/world-map/editor/use-render-control";
import type { useMapToolState } from "@/features/studio-world/components/world-map/editor/use-map-tool-state";
import type { WorldMapWorkspaceProps } from "@/features/studio-world/components/world-map/editor/editor-model";
import type { useMapPointerInteraction } from "@/features/studio-world/components/world-map/editor/use-map-pointer-interaction";
import type { useMapSession } from "@/features/studio-world/components/world-map/editor/use-map-session";
import type { useMapCapabilities } from "@/features/studio-world/components/world-map/editor/use-map-capabilities";
import type { useRegionDrawing } from "@/features/studio-world/components/world-map/editor/use-region-drawing";

export function useViewportRenderer({
  canControlRendering, selectedWorld, selectedWorldRenderIntent, t, setRenderConfirm,
  dispatchRenderControl, renderControl, pendingRenderIntent, serverId, serverRegions, selection, svgRef,
  onPointerDown, onPointerMove, endPointer, onPointerLeave, onWheel, readOnly, map, selectedWorldKey,
  playerDrag, pendingTeleport, livePlayerLayerCapability, liveNpcLayerCapability, selectAuthoredRegion,
  startMarkerDrag, authoringCanvasCapability,
}: Pick<ReturnType<typeof useRenderControl>,
    | "canControlRendering"
    | "selectedWorld"
    | "selectedWorldRenderIntent"
    | "dispatchRenderControl"
    | "renderControl"
    | "serverRegions"
  > & Pick<ReturnType<typeof useMapToolState>,
    | "t"
    | "setRenderConfirm"
    | "pendingRenderIntent"
    | "svgRef"
    | "readOnly"
    | "playerDrag"
    | "pendingTeleport"
  > & Pick<WorldMapWorkspaceProps,
    | "serverId"
    | "selection"
    | "selectedWorldKey"
  > & Pick<ReturnType<typeof useMapPointerInteraction>,
    | "onPointerDown"
    | "onPointerMove"
    | "endPointer"
    | "onPointerLeave"
    | "onWheel"
    | "startMarkerDrag"
  > & Pick<ReturnType<typeof useMapSession>,
    | "map"
  > & Pick<ReturnType<typeof useMapCapabilities>,
    | "livePlayerLayerCapability"
    | "liveNpcLayerCapability"
    | "authoringCanvasCapability"
  > & Pick<ReturnType<typeof useRegionDrawing>,
    | "selectAuthoredRegion"
  >) {
  const renderControlButton =
    canControlRendering && selectedWorld && selectedWorldRenderIntent ? (
      <Button
        size="sm"
        variant="secondary"
        className="h-9 bg-primary text-primary-foreground hover:bg-primary/90"
        title={renderActionLabel(selectedWorldRenderIntent, null, t)}
        aria-label={renderActionLabel(selectedWorldRenderIntent, null, t)}
        onClick={() => {
          if (selectedWorldRenderIntent === "map.render.full.start") {
            setRenderConfirm("full");
          } else if (selectedWorldRenderIntent === "map.render.cancel") {
            setRenderConfirm("cancel");
          } else {
            void dispatchRenderControl(selectedWorldRenderIntent);
          }
        }}
        disabled={renderControl.isPending}
      >
        {selectedWorldRenderIntent === "map.render.cancel" ? (
          <X className="size-4" aria-hidden />
        ) : (
          <Play className="size-4" aria-hidden />
        )}
        {renderActionLabel(selectedWorldRenderIntent, pendingRenderIntent, t)}
      </Button>
    ) : null;

  const renderViewport = useCallback(
    ({
      view,
      vb,
      worldPerPx,
      markerR,
      manifest,
      tiles,
      mapStatus,
    }: WorldMapViewportFrameState) => {
      const gridStep = mapGridStep(view.span / 12);
      const shared = {
        serverId,
        viewBox: vb,
        worldPerPx,
        markerR,
        gridStep,
        tiles,
        imageFormat: manifest?.imageFormat ?? null,
        serverRegions,
        selection,
        AuthoredNpcMarkerComponent: AuthoredNpcHead,
        svgRef,
        onPointerDown,
        onPointerMove,
        onPointerEnd: endPointer,
        onPointerLeave,
        onWheel,
      };
      return (
        <>
          <Presence
            show={mapStatus === "pending" && !manifest}
            enter="fade"
            className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center text-sm text-muted-foreground"
          >
            {t("loadingLiveArea")}
          </Presence>
          {readOnly ? (
            <OperatorWorldMapCanvasConnector
              {...shared}
              map={map}
              selectedWorldKey={selectedWorldKey}
              playerDrag={playerDrag}
              pendingTeleport={pendingTeleport}
              playerCapability={livePlayerLayerCapability}
              npcCapability={liveNpcLayerCapability}
              onSelectRegion={selectAuthoredRegion}
              onMarkerPointerDown={startMarkerDrag}
            />
          ) : (
            <AuthoringSessionWorldMapCanvas
              {...shared}
              liveNpcKeys={EMPTY_LIVE_NPC_KEYS}
              capability={authoringCanvasCapability}
            />
          )}
        </>
      );
    },
    [
      authoringCanvasCapability,
      endPointer,
      liveNpcLayerCapability,
      livePlayerLayerCapability,
      map.markers,
      map.zones,
      onPointerDown,
      onPointerLeave,
      onPointerMove,
      onWheel,
      pendingTeleport,
      playerDrag,
      readOnly,
      selectAuthoredRegion,
      selection,
      selectedWorldKey,
      serverId,
      serverRegions,
      startMarkerDrag,
      svgRef,
      t,
    ],
  );

  return {
    renderControlButton, renderViewport,
  };
}

import { cn } from "@/components/ui/utils";
import { TeleportConfirmModal } from "@/features/studio-world/components/world-map/teleport-confirm-modal";
import { WorldMapViewportFrame } from "@/features/studio-world/components/world-map/world-map-viewport-frame";
import type { WorldMapWorkspaceProps } from "@/features/studio-world/components/world-map/editor/editor-model";
import { OperatorWorldMapLegendController } from "@/features/studio-world/components/world-map/editor/legend/operator-legend-controller";
import { AuthoringWorldMapLegendController } from "@/features/studio-world/components/world-map/editor/legend/authoring-legend-controller";
import { OperatorLiveEffectsAndDialogs } from "@/features/studio-world/components/world-map/editor/layers/operator-live-effects-and-dialogs";
import { AuthoringPatrolRouteLayer } from "@/features/studio-world/components/world-map/editor/layers/authoring-patrol-route-layer";
import { AuthoringInspectorPanel } from "@/features/studio-world/components/world-map/editor/inspectors/authoring-inspector-panel";
import { useMapToolState } from "@/features/studio-world/components/world-map/editor/use-map-tool-state";
import { useRenderControl } from "@/features/studio-world/components/world-map/editor/use-render-control";
import { useMapSession } from "@/features/studio-world/components/world-map/editor/use-map-session";
import { useAuthoringMapActions } from "@/features/studio-world/components/world-map/editor/use-authoring-map-actions";
import { useMapCanvasInteraction } from "@/features/studio-world/components/world-map/editor/use-map-canvas-interaction";
import { UnresolvedPlacementsDialog } from "@/features/studio-world/components/world-map/editor/unresolved-placements-dialog";
import { WorldMapConfirmDialogs } from "@/features/studio-world/components/world-map/editor/world-map-confirm-dialogs";
import { WorldMapMobileControls } from "@/features/studio-world/components/world-map/editor/world-map-mobile-controls";
import { WorldMapToolbar } from "@/features/studio-world/components/world-map/editor/world-map-toolbar";

export function WorldMapWorkspace({
  serverId,
  worldCatalogQuery,
  selectedWorldKey,
  selectWorld,
  selection,
  inspectorOpen,
  onSelection,
  pendingWorldNavigation,
  confirmWorldNavigation,
  cancelWorldNavigation,
  composition,
  openingCamera = null,
}: Readonly<WorldMapWorkspaceProps>) {
  const toolState = useMapToolState({
    composition,
    serverId,
  });
  const {
    t,
    worldName,
    readOnly,
    link,
    tour,
    moderationAvailable,
    canModerate,
    mapBoxRef,
    setTool,
    tool,
    setDrawing,
    play,
    setLiveFocus,
    liveFocus,
    moderateKey,
    setModerateKey,
    npcModerateKey,
    setNpcModerateKey,
    openPlayerDetails,
    openNpcDetails,
    playerDrag,
    setPlayerDrag,
    pendingTeleport,
    setPendingTeleport,
    openingAuthoring,
    patrolMarkerId,
    setPatrolMarkerId,
    renderConfirm,
    setRenderConfirm,
    setPendingRenderIntent,
    unresolvedOpen,
    setUnresolvedOpen,
    reassignmentTargets,
    setReassignmentTargets,
  } = toolState;

  const renderState = useRenderControl({
    worldCatalogQuery,
    selectedWorldKey,
    serverId,
    link,
    t,
    selectWorld,
    setPendingRenderIntent,
  });
  const {
    worlds,
    selectedWorld,
    regionCatalog,
    selectedWorldStatus,
    canControlRendering,
    requestWorldSelection,
    dispatchRenderControl,
  } = renderState;

  const session = useMapSession({
    viewport: toolState.viewport,
    composition,
    readOnly,
    setSelectedVertex: toolState.setSelectedVertex,
    serverId,
    selectedWorldKey,
    selectedWorld,
    openingCamera,
  });
  const { map, dirty, engineSaving, unresolvedPlacements, reassignPlacement, framedWorldKey } = session;

  const authoring = useAuthoringMapActions({ toolState, session, serverId, selectedWorldKey, selection, onSelection });
  const { openRegionAuthoring, openMarkerFlow, patchMarker, patchZone, deleteSelected } = authoring;

  const {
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
  } = useMapCanvasInteraction({
    toolState,
    renderState,
    session,
    authoring,
    serverId,
    selectedWorldKey,
    selection,
    onSelection,
    composition,
  });

  return (
    <div
      className={cn(
        "relative flex min-h-0 min-w-0 flex-1 flex-col [--workspace-header-height:4rem]",
        readOnly ? "max-sm:[--workspace-header-height:6.5rem]" : "max-xl:[--workspace-header-height:6rem]",
      )}
    >
      <WorldMapToolbar
        readOnly={readOnly}
        tool={tool}
        setTool={setTool}
        setDrawing={setDrawing}
        tour={tour}
        link={link}
        worldName={worldName}
        regionCatalog={regionCatalog}
        worlds={worlds}
        selectedWorldStatus={selectedWorldStatus}
        requestWorldSelection={requestWorldSelection}
        selectedWorldKey={selectedWorldKey}
        loadingWorlds={worldCatalogQuery.isLoading}
        unresolvedCount={unresolvedPlacements.length}
        dirty={dirty}
        onOpenUnresolved={() => setUnresolvedOpen(true)}
        renderControlButton={renderControlButton}
      />

      <div className="relative flex min-h-0 flex-1 [--map-inspector-width:26rem]">
        <div
          ref={mapBoxRef}
          role="application"
          aria-label={t("editorName")}
          tabIndex={0}
          onKeyDown={handleMapKeyDown}
          className="bg-surface relative min-h-0 flex-1 overflow-hidden outline-none"
        >
          {selectedWorld && selectedWorld.tileCoverage === "EMPTY" && (
            <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center text-sm text-muted-foreground">
              {t("noTerrain")}
            </div>
          )}
          {link.data?.status === "online" && link.data.supportsMapViewport === false && (
            <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center bg-background/70 px-6 text-center text-sm text-muted-foreground">
              {t("updatePlugin")}
            </div>
          )}
          {link.data?.status === "offline" && (
            <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center bg-background/70 px-6 text-center text-sm text-muted-foreground">
              {t("serverOffline")}
            </div>
          )}
          <WorldMapViewportFrame
            serverId={serverId}
            selectedWorldKey={selectedWorldKey}
            connectionStatus={link.data?.status}
            supportsMapViewport={link.data?.supportsMapViewport}
            liveConnectionToken={link.data?.liveConnectionToken}
            worldFramed={framedWorldKey === selectedWorldKey}
          >
            {renderViewport}
          </WorldMapViewportFrame>

          {readOnly ? <WorldMapMobileControls zoomFromCenter={zoomFromCenter} fitWholeWorld={fitWholeWorld} /> : null}

          {readOnly ? (
            <OperatorWorldMapLegendController
              serverId={serverId}
              map={map}
              selectedWorldKey={selectedWorldKey}
              selection={selection}
              onSelection={onSelection}
              onLiveFocus={setLiveFocus}
              onModeratePlayer={openPlayerDetails}
              onOpenNpc={openNpcDetails}
              play={play}
              keyDownRef={legendKeyDownRef}
            />
          ) : (
            <AuthoringWorldMapLegendController
              serverId={serverId}
              inspectorOpen={inspectorOpen && selection !== null}
              selection={selection}
              onSelection={onSelection}
              onLiveFocus={setLiveFocus}
              onModeratePlayer={openPlayerDetails}
              onOpenNpc={openNpcDetails}
              play={play}
              keyDownRef={legendKeyDownRef}
            />
          )}

          {readOnly ? (
            <OperatorLiveEffectsAndDialogs
              serverId={serverId}
              selectedWorldKey={selectedWorldKey}
              map={map}
              liveFocus={liveFocus}
              moderateKey={moderateKey}
              npcModerateKey={npcModerateKey}
              playerDrag={playerDrag}
              pendingTeleport={pendingTeleport}
              canModerate={canModerate}
              moderationAvailable={moderationAvailable}
              onCloseModeration={() => setModerateKey(null)}
              onCloseNpc={() => setNpcModerateKey(null)}
              onAbortPlayerDrag={() => setPlayerDrag(null)}
              onReleaseTeleport={() => setPendingTeleport(null)}
            />
          ) : null}

          {!readOnly ? (
            <AuthoringPatrolRouteLayer
              serverId={serverId}
              markerId={patrolMarkerId}
              worldKey={selectedWorldKey ?? "world"}
              onPatchMarker={patchMarker}
              onClose={() => setPatrolMarkerId(null)}
            />
          ) : null}

          {readOnly && pendingTeleport && !pendingTeleport.sent ? (
            <TeleportConfirmModal
              serverId={serverId}
              player={pendingTeleport.player}
              x={pendingTeleport.x}
              z={pendingTeleport.z}
              sending={teleport.isPending}
              onConfirm={confirmTeleport}
              onCancel={cancelTeleport}
            />
          ) : null}
        </div>

        {readOnly ? null : (
          <AuthoringInspectorPanel
            serverId={serverId}
            selectedWorldKey={selectedWorldKey}
            selection={selection}
            open={inspectorOpen}
            dirty={dirty}
            patrolOpen={patrolMarkerId !== null && patrolMarkerId === selection?.id}
            openingAuthoring={openingAuthoring}
            onPatchMarker={patchMarker}
            onPatchZone={patchZone}
            onDelete={deleteSelected}
            mapRef={mapBoxRef}
            onClose={() => {
              onSelection(null);
              mapBoxRef.current?.focus({ preventScroll: true });
            }}
            onOpenMarkerFlow={openMarkerFlow}
            onOpenRegionAuthoring={openRegionAuthoring}
            onOpenNpcPatrol={setPatrolMarkerId}
            onMarkNpcProfileDirty={markNpcProfileDirty}
            onClearNpcProfileDirty={clearNpcProfileDirty}
          />
        )}
      </div>
      <UnresolvedPlacementsDialog
        open={unresolvedOpen}
        onOpenChange={setUnresolvedOpen}
        reassignmentTargets={reassignmentTargets}
        setReassignmentTargets={setReassignmentTargets}
        selectedWorldKey={selectedWorldKey}
        worlds={worlds}
        canControlRendering={canControlRendering}
        unresolvedPlacements={unresolvedPlacements}
        engineSaving={engineSaving}
        reassignPlacement={reassignPlacement}
      />
      <WorldMapConfirmDialogs
        pendingWorldNavigation={pendingWorldNavigation}
        confirmWorldNavigation={confirmWorldNavigation}
        cancelWorldNavigation={cancelWorldNavigation}
        renderConfirm={renderConfirm}
        setRenderConfirm={setRenderConfirm}
        selectedWorld={selectedWorld}
        dispatchRenderControl={dispatchRenderControl}
      />
    </div>
  );
}

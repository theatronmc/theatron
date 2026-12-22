import { AlertTriangle, Minus, Plus, Scan, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { TourLayer } from "@/components/tour/guided-tour";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/components/ui/utils";
import { TeleportConfirmModal } from "@/features/studio-world/components/world-map/teleport-confirm-modal";
import { WorldMapViewportFrame } from "@/features/studio-world/components/world-map/world-map-viewport-frame";
import {
  WORLD_MAP_TOOLS,
  TOOL_ICON,
  type ToolId,
  type WorldMapWorkspaceProps,
} from "@/features/studio-world/components/world-map/editor/editor-model";
import { OperatorWorldMapLegendController } from "@/features/studio-world/components/world-map/editor/legend/operator-legend-controller";
import { AuthoringWorldMapLegendController } from "@/features/studio-world/components/world-map/editor/legend/authoring-legend-controller";
import { OperatorLiveEffectsAndDialogs } from "@/features/studio-world/components/world-map/editor/layers/operator-live-effects-and-dialogs";
import { AuthoringPatrolRouteLayer } from "@/features/studio-world/components/world-map/editor/layers/authoring-patrol-route-layer";
import { AuthoringInspectorPanel } from "@/features/studio-world/components/world-map/editor/inspectors/authoring-inspector-panel";
import { useMapToolState } from "@/features/studio-world/components/world-map/editor/use-map-tool-state";
import { useRenderControl } from "@/features/studio-world/components/world-map/editor/use-render-control";
import { useMapSession } from "@/features/studio-world/components/world-map/editor/use-map-session";
import { useAuthoringLinks } from "@/features/studio-world/components/world-map/editor/use-authoring-links";
import { useRegionCompletion } from "@/features/studio-world/components/world-map/editor/use-region-completion";
import { useMarkerAuthoring } from "@/features/studio-world/components/world-map/editor/use-marker-authoring";
import { useRegionDrawing } from "@/features/studio-world/components/world-map/editor/use-region-drawing";
import { useMapKeyboard } from "@/features/studio-world/components/world-map/editor/use-map-keyboard";
import { usePlayerTeleportDrag } from "@/features/studio-world/components/world-map/editor/use-player-teleport-drag";
import { useMapPointerInteraction } from "@/features/studio-world/components/world-map/editor/use-map-pointer-interaction";
import { useMapCapabilities } from "@/features/studio-world/components/world-map/editor/use-map-capabilities";
import { useViewportRenderer } from "@/features/studio-world/components/world-map/editor/use-viewport-renderer";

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
}: WorldMapWorkspaceProps) {
  const {
    t,
    tTeleport,
    worldName,
    readOnly,
    link,
    tour,
    moderationAvailable,
    canModerate,
    router,
    mapBoxRef,
    viewport,
    livePresenceStore,
    svgRef,
    play,
    tool,
    setTool,
    drawing,
    setDrawing,
    selectedVertex,
    setSelectedVertex,
    liveFocus,
    setLiveFocus,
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
    setOpeningAuthoring,
    patrolMarkerId,
    setPatrolMarkerId,
    renderConfirm,
    setRenderConfirm,
    pendingRenderIntent,
    setPendingRenderIntent,
    unresolvedOpen,
    setUnresolvedOpen,
    reassignmentTargets,
    setReassignmentTargets,
  } = useMapToolState({
    composition,
    serverId,
  });

  const {
    worlds,
    selectedWorld,
    regionCatalog,
    serverRegions,
    selectedWorldRenderIntent,
    selectedWorldStatus,
    canControlRendering,
    renderControl,
    requestWorldSelection,
    dispatchRenderControl,
  } = useRenderControl({
    worldCatalogQuery,
    selectedWorldKey,
    serverId,
    link,
    t,
    selectWorld,
    setPendingRenderIntent,
  });

  const {
    setView,
    toWorld,
    authoringSessionStore,
    engine,
    map,
    patch,
    replace,
    undo,
    redo,
    dirty,
    engineSaving,
    unresolvedPlacements,
    reassignPlacement,
    mapRef,
    framedWorldKey,
  } = useMapSession({
    viewport,
    composition,
    readOnly,
    setSelectedVertex,
    serverId,
    selectedWorldKey,
    selectedWorld,
    openingCamera,
  });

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

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div
        className={cn(
          "shrink-0 flex-wrap items-center justify-between gap-3 px-3 py-2.5",
          readOnly ? "hidden lg:flex" : "flex",
        )}
      >
        <div className="flex min-w-0 flex-1 items-center gap-3">
          {!readOnly ? (
            <div data-tour="studio-map-tools" className="min-w-0">
              <SegmentedControl
                aria-label={t("toolsLabel")}
                variant="glass"
                value={tool}
                onValueChange={(next) => {
                  setTool(next);
                  setDrawing(null);
                }}
                options={WORLD_MAP_TOOLS.map((spec) => {
                  const Icon = TOOL_ICON[spec.tool];
                  return {
                    value: spec.tool,
                    label: t(`tools.${spec.tool as ToolId}.label`),
                    icon: <Icon aria-hidden />,
                    title: t(`tools.${spec.tool as ToolId}.hint`),
                  };
                })}
              />
            </div>
          ) : selectedWorldStatus ? (
            <p className="min-w-0 text-sm font-medium text-foreground/90">{selectedWorldStatus}</p>
          ) : null}
        </div>
        <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-2">
          <TourLayer tour={tour} />
          <Button
            size="icon-sm"
            variant="secondary"
            aria-label={t("refresh")}
            title={t("refresh")}
            disabled={link.data?.status !== "online" || regionCatalog.isFetching}
            onClick={() => void regionCatalog.forceRefresh()}
          >
            <RefreshCw className={cn("size-4", regionCatalog.isFetching && "animate-spin")} aria-hidden />
          </Button>
          {unresolvedPlacements.length > 0 && (
            <Button
              size="sm"
              variant="secondary"
              className="text-warning"
              onClick={() => {
                if (dirty) {
                  toast.info(t("toast.saveBeforeReassign"));
                  return;
                }
                setUnresolvedOpen(true);
              }}
            >
              <AlertTriangle className="size-4" aria-hidden />
              {t("toReassign", { count: unresolvedPlacements.length })}
            </Button>
          )}
          {renderControlButton}
          <Select
            value={selectedWorldKey ?? undefined}
            onValueChange={requestWorldSelection}
            disabled={worlds.length === 0}
          >
            <SelectTrigger size="sm" aria-label={t("world")} className="h-9 max-w-64">
              <SelectValue placeholder={worldCatalogQuery.isLoading ? t("loadingWorlds") : t("noWorlds")} />
            </SelectTrigger>
            <SelectContent align="end">
              {worlds.map((world) => (
                <SelectItem key={world.worldKey} value={world.worldKey}>
                  {worldName(world.worldKey, world.displayName)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="flex min-h-0 flex-1">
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

          {readOnly ? (
            <>
              <div className="fixed right-3 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-30 lg:hidden">
                <Select
                  value={selectedWorldKey ?? undefined}
                  onValueChange={requestWorldSelection}
                  disabled={worlds.length === 0}
                >
                  <SelectTrigger
                    size="sm"
                    aria-label={t("world")}
                    className="h-11 max-w-[min(16rem,calc(100vw-7rem))] px-2 shadow-none"
                  >
                    <SelectValue placeholder={worldCatalogQuery.isLoading ? t("loadingWorlds") : t("noWorlds")} />
                  </SelectTrigger>
                  <SelectContent align="end">
                    {worlds.map((world) => (
                      <SelectItem key={world.worldKey} value={world.worldKey}>
                        {worldName(world.worldKey, world.displayName)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div
                className="fixed bottom-[calc(5rem+env(safe-area-inset-bottom))] left-3 z-30 flex flex-col items-center gap-2 lg:hidden"
                aria-label={t("controls")}
              >
                <Button
                  type="button"
                  size="icon-lg"
                  variant="secondary"
                  className="size-11 rounded-full"
                  aria-label={t("zoomIn")}
                  onClick={() => zoomFromCenter(1 / 1.5)}
                >
                  <Plus className="size-5" aria-hidden />
                </Button>
                <Button
                  type="button"
                  size="icon-lg"
                  variant="secondary"
                  className="size-11 rounded-full"
                  aria-label={t("zoomOut")}
                  onClick={() => zoomFromCenter(1.5)}
                >
                  <Minus className="size-5" aria-hidden />
                </Button>
                <Button
                  type="button"
                  size="icon-lg"
                  variant="secondary"
                  className="size-11 rounded-full"
                  aria-label={t("showWhole")}
                  onClick={fitWholeWorld}
                >
                  <Scan className="size-5" aria-hidden />
                </Button>
              </div>
            </>
          ) : null}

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
            openingAuthoring={openingAuthoring}
            onPatchMarker={patchMarker}
            onPatchZone={patchZone}
            onDelete={deleteSelected}
            onClose={() => onSelection(null)}
            onOpenMarkerFlow={openMarkerFlow}
            onOpenRegionAuthoring={openRegionAuthoring}
            onOpenNpcPatrol={setPatrolMarkerId}
            onMarkNpcProfileDirty={markNpcProfileDirty}
            onClearNpcProfileDirty={clearNpcProfileDirty}
          />
        )}
      </div>
      <Dialog open={unresolvedOpen} onOpenChange={setUnresolvedOpen}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{t("unresolved.title")}</DialogTitle>
            <DialogDescription>{t("unresolved.description")}</DialogDescription>
          </DialogHeader>
          <div className="max-h-[55vh] space-y-2 overflow-y-auto">
            {unresolvedPlacements.map((placement) => {
              const target = reassignmentTargets[placement.id] ?? selectedWorldKey ?? worlds[0]?.worldKey ?? "";
              return (
                <div
                  key={placement.id}
                  className="flex flex-wrap items-center gap-2 border-b border-border py-3 last:border-0"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{placement.label}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {placement.worldKey ?? t("unresolved.noWorld")}
                    </p>
                  </div>
                  <Select
                    value={target || undefined}
                    onValueChange={(value) =>
                      setReassignmentTargets((current) => ({
                        ...current,
                        [placement.id]: value,
                      }))
                    }
                    disabled={!canControlRendering || worlds.length === 0}
                  >
                    <SelectTrigger size="sm" className="w-44">
                      <SelectValue placeholder={t("unresolved.choose")} />
                    </SelectTrigger>
                    <SelectContent>
                      {worlds.map((world) => (
                        <SelectItem key={world.worldKey} value={world.worldKey}>
                          {world.displayName}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {canControlRendering && (
                    <Button
                      size="sm"
                      disabled={!target || engineSaving}
                      onClick={() =>
                        void reassignPlacement(placement.id, target)
                          .then(() => toast.success(t("unresolved.reassigned")))
                          .catch(() => toast.error(t("unresolved.reassignFailed")))
                      }
                    >
                      {t("unresolved.reassign")}
                    </Button>
                  )}
                </div>
              );
            })}
          </div>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={pendingWorldNavigation}
        onOpenChange={(open) => {
          if (!open) cancelWorldNavigation();
        }}
        title={t("discard.title")}
        description={t("discard.description")}
        confirmLabel={t("discard.confirm")}
        onConfirm={confirmWorldNavigation}
      />
      <ConfirmDialog
        open={renderConfirm === "full"}
        onOpenChange={(open) => setRenderConfirm(open ? "full" : null)}
        title={t("renderConfirm.fullTitle", { world: selectedWorld?.displayName ?? t("renderConfirm.thisWorld") })}
        description={t("renderConfirm.fullDescription")}
        confirmLabel={t("renderConfirm.start")}
        destructive={false}
        onConfirm={() => dispatchRenderControl("map.render.full.start")}
      />
      <ConfirmDialog
        open={renderConfirm === "cancel"}
        onOpenChange={(open) => setRenderConfirm(open ? "cancel" : null)}
        title={t("renderConfirm.cancelTitle", { world: selectedWorld?.displayName ?? t("renderConfirm.thisWorld") })}
        confirmLabel={t("renderConfirm.cancel")}
        onConfirm={() => dispatchRenderControl("map.render.cancel")}
      />
    </div>
  );
}

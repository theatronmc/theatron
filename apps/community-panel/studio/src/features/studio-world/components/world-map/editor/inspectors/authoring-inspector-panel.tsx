import { memo, type RefObject } from "react";
import { Presence } from "@apeyron-engineering/shared-components/motion";
import { cn } from "@/components/ui/utils";
import { type MapMarker, type MapZone } from "@/features/authoring-kernel/public";
import { MarkerInspector } from "@/features/studio-world/components/world-map/marker-inspector";
import { useWorldMapAuthoringSession } from "@/features/studio-world/session/world-map-session-provider";
import { dismissesInspector } from "@/features/studio-world/components/world-map/inspector-parts";
import { mustSaveBeforeFlow } from "@/features/studio-world/components/world-map/flow-action-state";
import { type RegionAuthoringSection } from "@/features/studio-world/components/world-map/region-authoring-actions";
import { WorldMapRenderBoundary } from "@/features/studio-world/components/world-map/world-map-render-boundary";
import { npcSheetPath } from "@/lib/studio-route-contract";
import {
  type Selection,
  EMPTY_SESSION_MARKERS,
  EMPTY_SESSION_ZONES,
} from "@/features/studio-world/components/world-map/editor/editor-model";
import { ZoneInspector } from "@/features/studio-world/components/world-map/editor/inspectors/zone-inspector";

export const AuthoringInspectorPanel = memo(function AuthoringInspectorPanel({
  serverId,
  selectedWorldKey,
  selection,
  open,
  dirty,
  patrolOpen,
  openingAuthoring,
  onPatchMarker,
  onPatchZone,
  onDelete,
  mapRef,
  onClose,
  onOpenMarkerFlow,
  onOpenRegionAuthoring,
  onOpenNpcPatrol,
  onMarkNpcProfileDirty,
  onClearNpcProfileDirty,
}: {
  serverId: string;
  selectedWorldKey: string | null;
  selection: Selection;
  open: boolean;
  dirty: boolean;
  patrolOpen: boolean;
  openingAuthoring:
    { type: "marker"; id: string } | { type: "zone"; id: string; section: RegionAuthoringSection } | null;
  onPatchMarker: (id: string, patch: Partial<MapMarker>) => void;
  onPatchZone: (id: string, patch: Partial<MapZone>) => void;
  onDelete: () => void;
  mapRef: RefObject<HTMLElement | null>;
  onClose: () => void;
  onOpenMarkerFlow: (markerId: string) => Promise<void>;
  onOpenRegionAuthoring: (zoneId: string, section: RegionAuthoringSection) => Promise<void>;
  onOpenNpcPatrol: (markerId: string) => void;
  onMarkNpcProfileDirty: (markerId: string) => void;
  onClearNpcProfileDirty: (markerId: string) => void;
}) {
  const markers = useWorldMapAuthoringSession((state) => state.draft?.markers ?? EMPTY_SESSION_MARKERS);
  const zones = useWorldMapAuthoringSession((state) => state.draft?.zones ?? EMPTY_SESSION_ZONES);
  const selectedMarker =
    selection?.type === "marker" ? (markers.find((marker) => marker.id === selection.id) ?? null) : null;
  const selectedZone = selection?.type === "zone" ? (zones.find((zone) => zone.id === selection.id) ?? null) : null;

  return (
    <WorldMapRenderBoundary name="inspector">
      <div
        role="presentation"
        className={cn(
          "pointer-events-none absolute top-[calc(var(--workspace-header-height,0px)+0.75rem)] right-3 z-20 w-(--map-inspector-width) max-w-[calc(100%-1.5rem)] lg:bottom-3",
          dirty
            ? "bottom-[calc(10rem+env(safe-area-inset-bottom))]"
            : "bottom-[calc(5rem+env(safe-area-inset-bottom))]",
        )}
        onKeyDown={(event) => {
          if (patrolOpen || !dismissesInspector(event)) return;
          event.stopPropagation();
          onClose();
        }}
      >
        <Presence
          show={open && Boolean(selectedMarker || selectedZone)}
          enter="fade"
          className="pointer-events-auto h-full"
        >
          {selectedMarker ? (
            <MarkerInspector
              key={selectedMarker.id}
              onClose={onClose}
              marker={selectedMarker}
              onPatch={(patch) => {
                if ("label" in patch || "npc" in patch) onMarkNpcProfileDirty(selectedMarker.id);
                onPatchMarker(selectedMarker.id, patch);
              }}
              onDelete={() => {
                onClearNpcProfileDirty(selectedMarker.id);
                onDelete();
              }}
              returnFocus={mapRef}
              npcSheetHref={
                selectedMarker.npcPage
                  ? npcSheetPath(serverId, selectedWorldKey ?? "world", selectedMarker.npcPage)
                  : undefined
              }
              onOpenNpcPatrol={selectedMarker.kind === "npc" ? () => onOpenNpcPatrol(selectedMarker.id) : undefined}
              onOpenFlow={
                (selectedMarker.kind === "poi" || selectedMarker.kind === "spawn") && selectedMarker.placementId
                  ? () => void onOpenMarkerFlow(selectedMarker.id)
                  : undefined
              }
              flowOpening={openingAuthoring?.type === "marker" && openingAuthoring.id === selectedMarker.id}
              flowPending={
                (selectedMarker.kind === "poi" || selectedMarker.kind === "spawn") &&
                mustSaveBeforeFlow({
                  persisted: Boolean(selectedMarker.placementId),
                  dirty,
                })
              }
              playerPick={
                selectedMarker.kind === "npc" && selectedWorldKey ? { serverId, world: selectedWorldKey } : undefined
              }
            />
          ) : null}
          {selectedZone ? (
            <ZoneInspector
              key={selectedZone.id}
              onClose={onClose}
              serverId={serverId}
              zone={selectedZone}
              zones={zones}
              onZone={onPatchZone}
              onDelete={onDelete}
              returnFocus={mapRef}
              onOpenAuthoring={onOpenRegionAuthoring}
              openingSection={
                openingAuthoring?.type === "zone" && openingAuthoring.id === selectedZone.id
                  ? openingAuthoring.section
                  : null
              }
              flowPending={!selectedZone.placementId || (selectedZone.kind === "region" && dirty)}
            />
          ) : null}
        </Presence>
      </div>
    </WorldMapRenderBoundary>
  );
});

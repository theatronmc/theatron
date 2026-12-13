import { memo, useRef } from "react";
import { cn } from "@/components/ui/utils";
import { type MapMarker, type MapZone } from "@/features/authoring-kernel/public";
import { MarkerInspector } from "@/features/studio-world/components/world-map/marker-inspector";
import { useWorldMapAuthoringSession } from "@/features/studio-world/session/world-map-session-provider";
import { mustSaveBeforeFlow } from "@/features/studio-world/components/world-map/flow-action-state";
import { type RegionAuthoringSection } from "@/features/studio-world/components/world-map/region-authoring-actions";
import { WorldMapRenderBoundary } from "@/features/studio-world/components/world-map/world-map-render-boundary";
import { npcSheetPath } from "@/lib/studio-route-contract";
import { type Selection, EMPTY_SESSION_MARKERS, EMPTY_SESSION_ZONES } from "@/features/studio-world/components/world-map/editor/editor-model";
import { ZoneInspector } from "@/features/studio-world/components/world-map/editor/inspectors/zone-inspector";

export const AuthoringInspectorPanel = memo(function AuthoringInspectorPanel({
  serverId,
  selectedWorldKey,
  selection,
  open,
  dirty,
  openingAuthoring,
  onPatchMarker,
  onPatchZone,
  onDelete,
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
  openingAuthoring:
    | { type: "marker"; id: string }
    | { type: "zone"; id: string; section: RegionAuthoringSection }
    | null;
  onPatchMarker: (id: string, patch: Partial<MapMarker>) => void;
  onPatchZone: (id: string, patch: Partial<MapZone>) => void;
  onDelete: () => void;
  onClose: () => void;
  onOpenMarkerFlow: (markerId: string) => Promise<void>;
  onOpenRegionAuthoring: (
    zoneId: string,
    section: RegionAuthoringSection,
  ) => Promise<void>;
  onOpenNpcPatrol: (markerId: string) => void;
  onMarkNpcProfileDirty: (markerId: string) => void;
  onClearNpcProfileDirty: (markerId: string) => void;
}) {
  const markers = useWorldMapAuthoringSession(
    (state) => state.draft?.markers ?? EMPTY_SESSION_MARKERS,
  );
  const zones = useWorldMapAuthoringSession(
    (state) => state.draft?.zones ?? EMPTY_SESSION_ZONES,
  );
  const selectedMarker =
    selection?.type === "marker"
      ? markers.find((marker) => marker.id === selection.id) ?? null
      : null;
  const selectedZone =
    selection?.type === "zone"
      ? zones.find((zone) => zone.id === selection.id) ?? null
      : null;
  const current = selectedMarker
    ? { marker: selectedMarker, zone: null }
    : selectedZone
      ? { marker: null, zone: selectedZone }
      : null;
  const lastSelectionRef = useRef(current);
  if (current) lastSelectionRef.current = current;
  const shown = current ?? lastSelectionRef.current;
  const panelOpen = open && Boolean(current);

  return (
    <WorldMapRenderBoundary name="inspector">
      <aside
        aria-hidden={!panelOpen}
        className={cn(
          "shrink-0 overflow-hidden",
          "transition-[width,opacity] duration-[var(--duration-fast)] ease-[var(--ease-smooth-out)]",
          panelOpen ? "w-[26rem] opacity-100" : "w-0 opacity-0",
        )}
      >
        <div className="h-full w-[26rem] overflow-y-auto p-3">
          {shown?.marker ? (
            <>
              <MarkerInspector
                onClose={onClose}
                marker={shown.marker}
                onPatch={(patch) => {
                  if ("label" in patch || "npc" in patch)
                    onMarkNpcProfileDirty(shown.marker!.id);
                  onPatchMarker(shown.marker!.id, patch);
                }}
                onDelete={() => {
                  onClearNpcProfileDirty(shown.marker!.id);
                  onDelete();
                }}
                npcSheetHref={
                  shown.marker.npcPage
                    ? npcSheetPath(serverId, selectedWorldKey ?? "world", shown.marker.npcPage)
                    : undefined
                }
                onOpenNpcPatrol={
                  shown.marker.kind === "npc"
                    ? () => onOpenNpcPatrol(shown.marker!.id)
                    : undefined
                }
                onOpenFlow={
                  (shown.marker.kind === "poi" || shown.marker.kind === "spawn") &&
                  shown.marker.placementId
                    ? () => void onOpenMarkerFlow(shown.marker!.id)
                    : undefined
                }
                flowOpening={
                  openingAuthoring?.type === "marker" &&
                  openingAuthoring.id === shown.marker.id
                }
                flowPending={
                  (shown.marker.kind === "poi" || shown.marker.kind === "spawn") &&
                  mustSaveBeforeFlow({
                    persisted: Boolean(shown.marker.placementId),
                    dirty,
                  })
                }
                playerPick={
                  shown.marker.kind === "npc" && selectedWorldKey
                    ? { serverId, world: selectedWorldKey }
                    : undefined
                }
              />
            </>
          ) : shown?.zone ? (
            <ZoneInspector
              onClose={onClose}
              serverId={serverId}
              zone={shown.zone}
              zones={zones}
              onZone={onPatchZone}
              onDelete={onDelete}
              onOpenAuthoring={onOpenRegionAuthoring}
              openingSection={
                openingAuthoring?.type === "zone" &&
                openingAuthoring.id === shown.zone.id
                  ? openingAuthoring.section
                  : null
              }
              flowPending={
                !shown.zone.placementId ||
                (shown.zone.kind === "region" && dirty)
              }
            />
          ) : null}
        </div>
      </aside>
    </WorldMapRenderBoundary>
  );
});

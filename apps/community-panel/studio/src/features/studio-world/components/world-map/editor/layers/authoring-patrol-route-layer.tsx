import { memo } from "react";
import { type MapMarker, readNpcPoint } from "@/features/authoring-kernel/public";
import { useWorldMapAuthoringSession } from "@/features/studio-world/session/world-map-session-provider";
import { Presence } from "@apeyron-engineering/shared-components/motion";
import { PatrolRouteMapEditor } from "@/features/studio-world/components/npcs/patrol-route-map-editor";
import { WorldMapRenderBoundary } from "@/features/studio-world/components/world-map/world-map-render-boundary";

export const AuthoringPatrolRouteLayer = memo(function AuthoringPatrolRouteLayer({
  serverId,
  markerId,
  worldKey,
  onPatchMarker,
  onClose,
}: {
  serverId: string;
  markerId: string | null;
  worldKey: string;
  onPatchMarker: (id: string, patch: Partial<MapMarker>) => void;
  onClose: () => void;
}) {
  const map = useWorldMapAuthoringSession((state) =>
    markerId ? state.draft : null,
  );
  const marker = markerId
    ? map?.markers.find(
        (candidate) => candidate.kind === "npc" && candidate.id === markerId,
      ) ?? null
    : null;
  return (
    <Presence show={Boolean(map && marker)} enter="fade">
      {map && marker ? (
        <WorldMapRenderBoundary name="patrol-dialog">
          <PatrolRouteMapEditor
            serverId={serverId}
            map={map}
            worldKey={worldKey}
            anchor={{ x: marker.x, z: marker.z, label: marker.label }}
            patrol={readNpcPoint(marker.npc).patrol}
            onChange={(patrol) => {
              const npc = readNpcPoint(marker.npc);
              onPatchMarker(marker.id, { npc: { ...npc, patrol } });
            }}
            onClose={onClose}
          />
        </WorldMapRenderBoundary>
      ) : null}
    </Presence>
  );
});

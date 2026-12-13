import { useCallback } from "react";
import { toast } from "sonner";
import { regionAuthoringHref, type RegionAuthoringSection } from "@/features/studio-world/components/world-map/region-authoring-actions";
import { canonicalStudioScopedFlowPath } from "@/lib/studio-route-contract";
import { flowRouteHandleForZone, flowRouteHandleForMarker } from "@/features/studio-world/components/world-map/editor/editor-model";
import type { useMapSession } from "@/features/studio-world/components/world-map/editor/use-map-session";
import type { useMapToolState } from "@/features/studio-world/components/world-map/editor/use-map-tool-state";
import type { WorldMapWorkspaceProps } from "@/features/studio-world/components/world-map/editor/editor-model";

export function useAuthoringLinks({
  mapRef, dirty, t, setOpeningAuthoring, router, serverId, selectedWorldKey,
}: Pick<ReturnType<typeof useMapSession>,
    | "mapRef"
    | "dirty"
  > & Pick<ReturnType<typeof useMapToolState>,
    | "t"
    | "setOpeningAuthoring"
    | "router"
  > & Pick<WorldMapWorkspaceProps,
    | "serverId"
    | "selectedWorldKey"
  >) {
  const openRegionAuthoring = useCallback(
    async (zoneId: string, section: RegionAuthoringSection) => {
      const zone = mapRef.current.zones.find((item) => item.id === zoneId);
      if (!zone?.placementId) return;
      if (dirty) {
        toast.info(t("toast.saveBeforeRegion"));
        return;
      }
      setOpeningAuthoring({ type: "zone", id: zoneId, section });
      router.push(
        regionAuthoringHref({
          serverId,
          regionHandle: flowRouteHandleForZone(zone),
          worldKey: selectedWorldKey ?? "world",
          section,
        }),
      );
    },
    [dirty, serverId, selectedWorldKey, router, t, mapRef, setOpeningAuthoring],
  );

  const openMarkerFlow = useCallback(
    async (markerId: string) => {
      const marker = mapRef.current.markers.find((item) => item.id === markerId);
      if (
        !marker?.placementId ||
        (marker.kind !== "poi" && marker.kind !== "spawn")
      )
        return;
      if (dirty) {
        toast.info(t("toast.saveBeforePointFlow"));
        return;
      }
      setOpeningAuthoring({ type: "marker", id: markerId });
      router.push(
        `${canonicalStudioScopedFlowPath(serverId, "point", flowRouteHandleForMarker(marker))}?worldKey=${encodeURIComponent(selectedWorldKey ?? "world")}`,
      );
    },
    [dirty, serverId, selectedWorldKey, router, t, mapRef, setOpeningAuthoring],
  );

  return {
    openRegionAuthoring, openMarkerFlow,
  };
}

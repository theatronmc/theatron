import { useCallback } from "react";
import { toast } from "sonner";
import { canonicalPolygon, insertPolygonMidpoint, isPolygonContained, polygonBounds, validatePolygon, type PolygonVertex } from "@/features/authoring-kernel/public";
import { deleteMapSelection } from "@/features/studio-world/domain/commands";
import type { useMapToolState } from "@/features/studio-world/components/world-map/editor/use-map-tool-state";
import type { useMapSession } from "@/features/studio-world/components/world-map/editor/use-map-session";
import type { useMarkerAuthoring } from "@/features/studio-world/components/world-map/editor/use-marker-authoring";
import type { WorldMapWorkspaceProps } from "@/features/studio-world/components/world-map/editor/editor-model";
import type { useRegionCompletion } from "@/features/studio-world/components/world-map/editor/use-region-completion";

export function useRegionDrawing({
  t, mapRef, patchZone, onSelection, setSelectedVertex, viewport, readOnly, selection, mutate,
}: Pick<ReturnType<typeof useMapToolState>,
    | "t"
    | "setSelectedVertex"
    | "viewport"
    | "readOnly"
  > & Pick<ReturnType<typeof useMapSession>,
    | "mapRef"
  > & Pick<ReturnType<typeof useMarkerAuthoring>,
    | "patchZone"
  > & Pick<WorldMapWorkspaceProps,
    | "onSelection"
    | "selection"
  > & Pick<ReturnType<typeof useRegionCompletion>,
    | "mutate"
  >) {
  const patchZoneVertices = useCallback((id: string, vertices: PolygonVertex[]) => {
    const canonical = canonicalPolygon(vertices);
    const validation = validatePolygon(canonical);
    if (!validation.ok) {
      toast.error(t(`polygon.${validation.reason}`));
      return;
    }
    const nextZones = mapRef.current.zones.map((zone) => zone.id === id
      ? { ...zone, vertices: canonical }
      : zone);
    const byKey = new Map(nextZones.map((zone) => [zone.key, zone]));
    const invalidChild = nextZones.find((zone) => {
      if (!zone.parentKey) return false;
      const parent = byKey.get(zone.parentKey);
      return parent && !isPolygonContained(parent.vertices, zone.vertices);
    });
    if (invalidChild) {
      toast.error(t("toast.insideParent", { region: invalidChild.label }));
      return;
    }
    patchZone(id, { vertices: canonical, ...polygonBounds(canonical) });
  }, [patchZone, t, mapRef]);

  const selectAuthoredRegion = useCallback((zoneId: string) => {
    onSelection({ type: "zone", id: zoneId });
    setSelectedVertex(null);
  }, [onSelection, setSelectedVertex]);

  const insertAuthoredRegionMidpoint = useCallback(
    (zoneId: string, afterIndex: number) => {
      const zone = mapRef.current.zones.find(
        (candidate) => candidate.id === zoneId,
      );
      if (!zone) return;
      const inserted = insertPolygonMidpoint(zone.vertices, afterIndex);
      patchZoneVertices(zoneId, inserted);
      setSelectedVertex((afterIndex + 1) % inserted.length);
    },
    [patchZoneVertices, mapRef, setSelectedVertex],
  );

  const warnRegionVertexLimit = useCallback(
    () => toast.error(t("polygon.tooMany")),
    [t],
  );

  const startAuthoredRegionVertexDrag = useCallback(
    (
      zoneId: string,
      index: number,
      event: React.PointerEvent<SVGCircleElement>,
    ) => {
      event.stopPropagation();
      viewport.capturePointer(event.currentTarget, event.pointerId);
      setSelectedVertex(index);
      viewport.setDrag({
        mode: "vertex",
        id: zoneId,
        index,
        recordHistory: true,
      });
    },
    [viewport, setSelectedVertex],
  );

  const deleteSelected = useCallback(() => {
    if (readOnly || !selection) return;
    const result = deleteMapSelection(mapRef.current, selection);
    mutate(() => result.map);
    const { unlinkedChildren } = result;
    if (unlinkedChildren > 0) {
      toast.info(t("toast.unlinked", { count: unlinkedChildren }));
    }
    onSelection(null);
  }, [mutate, onSelection, readOnly, selection, t, mapRef]);

  return {
    patchZoneVertices, selectAuthoredRegion, insertAuthoredRegionMidpoint, warnRegionVertexLimit,
    startAuthoredRegionVertexDrag, deleteSelected,
  };
}

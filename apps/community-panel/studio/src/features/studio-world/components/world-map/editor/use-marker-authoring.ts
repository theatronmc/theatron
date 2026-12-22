import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { type MapMarker, type MapZone, type WorldMap } from "@/features/authoring-kernel/public";
import {
  addMarker as addMarkerToMap,
  patchMarker as patchMapMarker,
  patchZone as patchMapZone,
} from "@/features/studio-world/domain/commands";
import { buildMarker } from "@/features/studio-world/components/world-map/editor/editor-model";
import type { useMapToolState } from "@/features/studio-world/components/world-map/editor/use-map-tool-state";
import type { useMapSession } from "@/features/studio-world/components/world-map/editor/use-map-session";
import type { WorldMapWorkspaceProps } from "@/features/studio-world/components/world-map/editor/editor-model";
import type { useRegionCompletion } from "@/features/studio-world/components/world-map/editor/use-region-completion";

export function useMarkerAuthoring({
  t,
  mapRef,
  patch,
  onSelection,
  engine,
  engineSaving,
  dirty,
  authoringSessionStore,
  mutate,
}: Pick<ReturnType<typeof useMapToolState>, "t"> &
  Pick<
    ReturnType<typeof useMapSession>,
    "mapRef" | "patch" | "engine" | "engineSaving" | "dirty" | "authoringSessionStore"
  > &
  Pick<WorldMapWorkspaceProps, "onSelection"> &
  Pick<ReturnType<typeof useRegionCompletion>, "mutate">) {
  const addMarker = useCallback(
    (kind: "poi" | "spawn", x: number, z: number) => {
      const marker = buildMarker(kind, x, z, t(`markerLabel.${kind}`));
      const nextMap = addMarkerToMap(mapRef.current, marker);
      patch(() => nextMap);
      onSelection({ type: "marker", id: marker.id });
      toast.info(t("toast.pointAdded"));
    },
    [onSelection, patch, t, mapRef],
  );

  const [pendingNpcPageId, setPendingNpcPageId] = useState<string | null>(null);
  const createNpc = useCallback(
    async (x: number, z: number) => {
      if (!engine || engineSaving || pendingNpcPageId) return;
      if (dirty) {
        toast.error(t("toast.saveBeforeNpc"));
        return;
      }
      const pageId = globalThis.crypto.randomUUID();
      setPendingNpcPageId(pageId);
      try {
        await engine.createNpc({ pageId, position: { x: Math.round(x), z: Math.round(z) } });
      } catch {
        setPendingNpcPageId(null);
        toast.error(t("toast.npcFailed"));
      }
    },
    [dirty, engine, engineSaving, pendingNpcPageId, t],
  );

  useEffect(() => {
    if (!pendingNpcPageId || !authoringSessionStore) return;
    const selectWhenPlaced = (draft: WorldMap | null) => {
      const marker = draft?.markers.find((item) => item.npcPage?.pageId === pendingNpcPageId);
      if (!marker) return false;
      setPendingNpcPageId(null);
      onSelection({ type: "marker", id: marker.id });
      return true;
    };
    if (selectWhenPlaced(authoringSessionStore.getState().draft)) return;
    return authoringSessionStore.subscribe((state) => {
      selectWhenPlaced(state.draft);
    });
  }, [authoringSessionStore, onSelection, pendingNpcPageId]);

  const patchMarker = useCallback(
    (id: string, patch: Partial<MapMarker>) => mutate((map) => patchMapMarker(map, id, patch)),
    [mutate],
  );

  const patchZone = useCallback(
    (id: string, patch: Partial<MapZone>) => mutate((map) => patchMapZone(map, id, patch)),
    [mutate],
  );

  return {
    addMarker,
    createNpc,
    patchMarker,
    patchZone,
  };
}

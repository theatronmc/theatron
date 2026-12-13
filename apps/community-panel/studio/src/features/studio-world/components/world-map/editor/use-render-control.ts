import { useCallback } from "react";
import { useServerRegionCatalog } from "@/features/studio-world/api/get-server-region-catalog";
import { useDispatchIntent } from "@/api/control-intents";
import { useAuthorization } from "@/components/auth/authorization";
import { worldRenderIntent, worldStatusSummary, type RenderControlIntent, toastRenderResult } from "@/features/studio-world/components/world-map/editor/editor-model";
import type { WorldMapWorkspaceProps } from "@/features/studio-world/components/world-map/editor/editor-model";
import type { useMapToolState } from "@/features/studio-world/components/world-map/editor/use-map-tool-state";

export function useRenderControl({
  worldCatalogQuery, selectedWorldKey, serverId, link, t, selectWorld, setPendingRenderIntent,
}: Pick<WorldMapWorkspaceProps,
    | "worldCatalogQuery"
    | "selectedWorldKey"
    | "serverId"
    | "selectWorld"
  > & Pick<ReturnType<typeof useMapToolState>,
    | "link"
    | "t"
    | "setPendingRenderIntent"
  >) {
  const worlds = worldCatalogQuery.data?.worlds ?? [];
  const selectedWorld =
    worlds.find((world) => world.worldKey === selectedWorldKey) ?? null;
  const regionCatalog = useServerRegionCatalog(serverId, selectedWorldKey, link.data?.liveConnectionToken ?? null, {
    enabled: link.data?.status === "online",
  });
  const serverRegions = link.data?.status === "online"
    ? regionCatalog.data?.snapshot?.regions ?? []
    : [];
  const selectedWorldRenderIntent = selectedWorld
    ? worldRenderIntent(selectedWorld)
    : null;
  const selectedWorldStatus = selectedWorld
    ? worldStatusSummary(selectedWorld, worldCatalogQuery.data?.renderingPolicy, t)
    : null;
  const { isWorkspaceAdmin: canControlRendering } = useAuthorization();
  const renderControl = useDispatchIntent();
  const requestWorldSelection = useCallback(
    (worldKey: string) => {
      if (worldKey === selectedWorldKey) return;
      selectWorld(worldKey);
    },
    [selectWorld, selectedWorldKey],
  );

  const dispatchRenderControl = useCallback(
    async (type: RenderControlIntent) => {
      const worldScoped = type.startsWith("map.render.");
      if (worldScoped && !selectedWorldKey) return;
      setPendingRenderIntent(type);
      try {
        const result = await renderControl.mutateAsync({
          serverId,
          type,
          params: worldScoped ? { worldKey: selectedWorldKey } : {},
          awaitSettlement: true,
        });
        toastRenderResult(type, result.status, t);
      } finally {
        setPendingRenderIntent(null);
      }
    },
    [renderControl, selectedWorldKey, serverId, t, setPendingRenderIntent],
  );

  return {
    worlds, selectedWorld, regionCatalog, serverRegions, selectedWorldRenderIntent, selectedWorldStatus,
    canControlRendering, renderControl, requestWorldSelection, dispatchRenderControl,
  };
}

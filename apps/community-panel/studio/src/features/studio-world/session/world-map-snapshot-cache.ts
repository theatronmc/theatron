import type { useAuthoringWorldMapData } from "@/features/studio-world/data/world-map-data";
import type { WorldMapSnapshotCacheObservation } from "./use-world-map-session-coordinator";

type SnapshotCacheState = ReturnType<ReturnType<typeof useAuthoringWorldMapData>["readSnapshotCache"]>;

export function observeSnapshotCache(
  cache: SnapshotCacheState,
  scope: { scopeKey: string; worldKey: string; discoveredWorldCount: number },
): WorldMapSnapshotCacheObservation {
  return {
    snapshot: cache?.data
      ? {
          rows: cache.data,
          revision: cache.data.revision,
          scopeKey: scope.scopeKey,
          worldKey: scope.worldKey,
          discoveredWorldCount: scope.discoveredWorldCount,
        }
      : null,
    dataUpdateCount: cache?.dataUpdateCount ?? 0,
    status: cache?.status ?? "pending",
  };
}

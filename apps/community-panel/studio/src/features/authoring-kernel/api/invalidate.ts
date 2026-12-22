import type { QueryClient, QueryKey } from "@tanstack/react-query";
import { queryKeys } from "@/lib/query-keys";
import { invalidatePublicationState } from "@/lib/server-publication-state";

export function invalidateAuthoringWrite(queryClient: QueryClient, resourceQueryKey: QueryKey, serverId?: string) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: resourceQueryKey }),
    invalidatePublicationState(queryClient, serverId),
  ]);
}

export function invalidateCompositionSaveCaches(queryClient: QueryClient, compositionId: string) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: queryKeys.composition.snapshot(compositionId) }),
    queryClient.invalidateQueries({ queryKey: queryKeys.composition.focused.all(compositionId) }),
    queryClient.invalidateQueries({
      queryKey: queryKeys.composition.components(compositionId),
      refetchType: "none",
    }),
    queryClient.invalidateQueries({
      queryKey: queryKeys.composition.placements(compositionId),
      refetchType: "none",
    }),
    invalidatePublicationState(queryClient),
  ]);
}

export function invalidateServerItemRefs(queryClient: QueryClient, serverId: string) {
  return Promise.all([
    invalidateAuthoringWrite(queryClient, queryKeys.composition.itemRefs(serverId), serverId),
    queryClient.invalidateQueries({ queryKey: queryKeys.composition.server(serverId) }),
    queryClient.invalidateQueries({ queryKey: queryKeys.composition.snapshots() }),
    queryClient.invalidateQueries({ queryKey: queryKeys.customItems.all }),
  ]);
}

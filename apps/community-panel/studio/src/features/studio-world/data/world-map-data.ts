"use client";

import { useCallback, useMemo } from "react";
import type { CompositionAuthoringSnapshot } from "@apeyron-engineering/shared-types";
import { useQueryClient } from "@tanstack/react-query";
import { useCompositionAuthoringSnapshot } from "@/features/authoring-kernel/api/get-composition-authoring-snapshot";
import { didCompositionSnapshotRefreshSucceed } from "@/features/authoring-kernel/api/snapshot-refresh";
import { useEnsureServerComposition, useServerComposition } from "@/features/authoring-kernel/api/server-composition";
import { useSaveCompositionUnit } from "@/features/authoring-kernel/api/save-composition-unit";
import { useExecutePageNodeCommandBatch } from "@/features/authoring-kernel/api/page-node-commands";
import { useUpdatePlacement } from "@/features/authoring-kernel/api/composition-placements";
import { ApiError } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { mapFromComposition } from "@/features/studio-world/composition/codec";

export function isWorldMapConflict(error: unknown): boolean {
  return error instanceof ApiError && error.status === 409;
}

export { didCompositionSnapshotRefreshSucceed };

export function useAuthoringWorldMapData(serverId: string) {
  const queryClient = useQueryClient();
  const compositionQuery = useServerComposition(serverId);
  const snapshotQuery = useCompositionAuthoringSnapshot(compositionQuery.data?.id);
  const ensureComposition = useEnsureServerComposition();
  const saveCompositionUnit = useSaveCompositionUnit();
  const nodeCommandBatch = useExecutePageNodeCommandBatch();
  const { mutateAsync: updatePlacement } = useUpdatePlacement();

  const updatePlacementAsync = useCallback(
    async (variables: Parameters<typeof updatePlacement>[0]) => {
      const placement = await updatePlacement(variables);
      await queryClient.invalidateQueries({
        queryKey: queryKeys.composition.snapshot(variables.compositionId),
      });
      return placement;
    },
    [queryClient, updatePlacement],
  );
  const readSnapshotCache = useCallback(
    (compositionId: string) =>
      queryClient.getQueryState<CompositionAuthoringSnapshot>(
        queryKeys.composition.snapshot(compositionId),
      ),
    [queryClient],
  );
  return {
    compositionQuery,
    snapshotQuery,
    ensureComposition,
    saveCompositionUnitAsync: saveCompositionUnit.mutateAsync,
    executePageNodeCommandBatchAsync: nodeCommandBatch.mutateAsync,
    updatePlacementAsync,
    readSnapshotCache,
  };
}

export function useOperatorWorldMap(
  serverId: string,
  worldKey = "world",
  discoveredWorldCount = 1,
) {
  const compositionQuery = useServerComposition(serverId);
  const snapshotQuery = useCompositionAuthoringSnapshot(compositionQuery.data?.id);
  return useMemo(
    () => snapshotQuery.data
      ? mapFromComposition(snapshotQuery.data, worldKey, discoveredWorldCount)
      : null,
    [discoveredWorldCount, snapshotQuery.data, worldKey],
  );
}

"use client";

import { useEffect, useRef } from "react";
import type { useAuthoringWorldMapData } from "@/features/studio-world/data/world-map-data";

type AuthoringWorldMapData = ReturnType<typeof useAuthoringWorldMapData>;

export function useEnsureComposition(
  serverId: string,
  compositionQuery: AuthoringWorldMapData["compositionQuery"],
  ensureComposition: AuthoringWorldMapData["ensureComposition"],
) {
  const ensureCompositionMutate = ensureComposition.mutate;
  const ensureAttemptRef = useRef<{
    serverId: string;
    queryUpdatedAt: number;
  } | null>(null);
  useEffect(() => {
    const attempt = ensureAttemptRef.current;
    if (
      compositionQuery.isLoading ||
      !compositionQuery.isSuccess ||
      compositionQuery.data ||
      ensureComposition.isPending ||
      (attempt?.serverId === serverId && attempt.queryUpdatedAt === compositionQuery.dataUpdatedAt)
    )
      return;
    ensureAttemptRef.current = {
      serverId,
      queryUpdatedAt: compositionQuery.dataUpdatedAt,
    };
    ensureCompositionMutate(serverId);
  }, [
    compositionQuery.data,
    compositionQuery.dataUpdatedAt,
    compositionQuery.isLoading,
    compositionQuery.isSuccess,
    ensureComposition.isPending,
    ensureCompositionMutate,
    serverId,
  ]);
}

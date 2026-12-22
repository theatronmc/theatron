"use client";

import { useNpcProfileAuthoringProjection } from "@/features/studio-world/api/get-npc-profile-authoring-projection";
import {
  useSaveCompositionUnit,
  useExecutePageNodeCommandBatch,
  useExecutePageNodeCommands,
  useServerComposition,
} from "@/features/authoring-kernel/public";

export function useNpcProfileAuthoringData({
  serverId,
  worldKey,
  resourceKey,
}: {
  serverId: string;
  worldKey: string;
  resourceKey?: string;
}) {
  const composition = useServerComposition(serverId);
  const compositionId = composition.data?.id;
  const catalogQuery = useNpcProfileAuthoringProjection(compositionId, worldKey);
  const focusQuery = useNpcProfileAuthoringProjection(compositionId, worldKey, resourceKey, {
    enabled: !!compositionId && !!resourceKey,
  });
  const mutation = useSaveCompositionUnit();
  const nodeMutation = useExecutePageNodeCommands();
  const batchMutation = useExecutePageNodeCommandBatch();
  return { composition, compositionId, catalogQuery, focusQuery, mutation, nodeMutation, batchMutation };
}

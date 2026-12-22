"use client";

import { useMemo } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useApi } from "@/lib/api-client";
import { flowBookAuthoringQueryOptions } from "@/features/studio-flow/api/get-flow-book-authoring-projection";
import { flowQuestAuthoringQueryOptions } from "@/features/studio-flow/api/get-flow-quest-authoring-projection";

export { useFlowBookAuthoringProjection } from "@/features/studio-flow/api/get-flow-book-authoring-projection";
export { useFlowQuestAuthoringProjection } from "@/features/studio-flow/api/get-flow-quest-authoring-projection";
export { useSaveCompositionUnit } from "@/features/authoring-kernel/api/save-composition-unit";
export {
  useExecutePageNodeCommands,
  useExecutePageNodeCommandBatch,
} from "@/features/authoring-kernel/api/page-node-commands";
export { useServerComposition } from "@/features/authoring-kernel/api/server-composition";

export function useFlowBookRemoteReads() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMemo(
    () => ({
      book: (compositionId: string, pageId?: string) =>
        queryClient.fetchQuery(flowBookAuthoringQueryOptions(api, compositionId, pageId)),
      quests: (compositionId: string) => queryClient.fetchQuery(flowQuestAuthoringQueryOptions(api, compositionId)),
    }),
    [api, queryClient],
  );
}

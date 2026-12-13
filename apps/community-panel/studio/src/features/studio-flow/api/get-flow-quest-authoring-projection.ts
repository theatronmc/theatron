"use client";

import { queryOptions, useQuery } from "@tanstack/react-query";
import type { QuestFlowAuthoringProjection } from "@apeyron-engineering/shared-types";
import { useApi, type Api } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import type { QueryConfig } from "@/lib/react-query";

export const getFlowQuestAuthoringProjection = (api: Api, compositionId: string | undefined, mode?: "guided") =>
  api.get<QuestFlowAuthoringProjection>(
    `/api/tenants/authoring/compositions/${compositionId}/flow-book/quests${mode === "guided" ? "?mode=guided" : ""}`,
  );

export const flowQuestAuthoringQueryOptions = (api: Api, compositionId: string | undefined, mode?: "guided") =>
  queryOptions({
    meta: { silentError: true },
    queryKey: queryKeys.composition.focused.flowQuests(compositionId ?? "", mode ?? "full"),
    enabled: !!compositionId,
    queryFn: () => getFlowQuestAuthoringProjection(api, compositionId, mode),
  });

export function useFlowQuestAuthoringProjection(
  compositionId: string | undefined,
  mode?: "guided",
  config?: QueryConfig<typeof flowQuestAuthoringQueryOptions>,
) {
  const api = useApi();
  return useQuery({ ...flowQuestAuthoringQueryOptions(api, compositionId, mode), ...config });
}

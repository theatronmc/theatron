"use client";

import { queryOptions, useQuery } from "@tanstack/react-query";
import type { NpcPageSummary } from "@apeyron-engineering/shared-types";
import { useApi, type Api } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import type { QueryConfig } from "@/lib/react-query";

export const getNpcPageSummaries = (api: Api, compositionId: string | undefined, signal?: AbortSignal) =>
  api.get<NpcPageSummary[]>(`/api/tenants/authoring/compositions/${compositionId}/npc-pages`, { signal });

export const npcPageSummariesQueryOptions = (api: Api, compositionId: string | undefined) =>
  queryOptions({
    queryKey: queryKeys.composition.focused.npcPages(compositionId ?? ""),
    queryFn: ({ signal }) => getNpcPageSummaries(api, compositionId, signal),
    enabled: !!compositionId,
  });

/** Read NPC page summaries with placement and population information. */
export function useNpcPageSummaries(
  compositionId: string | undefined,
  config?: QueryConfig<typeof npcPageSummariesQueryOptions>,
) {
  const api = useApi();
  return useQuery({ ...npcPageSummariesQueryOptions(api, compositionId), ...config });
}

"use client";

import { queryOptions, useQuery } from "@tanstack/react-query";
import type { NpcProfileAuthoringProjection } from "@apeyron-engineering/shared-types";
import { useApi, type Api } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import type { QueryConfig } from "@/lib/react-query";

export const getNpcProfileAuthoringProjection = (
  api: Api,
  compositionId: string | undefined,
  worldKey: string,
  resourceKey: string | undefined,
) => {
  const params = new URLSearchParams({ worldKey });
  if (resourceKey) params.set("resourceKey", resourceKey);
  return api.get<NpcProfileAuthoringProjection>(
    `/api/tenants/authoring/compositions/${compositionId}/npc-profiles?${params}`,
  );
};

export const npcProfileAuthoringQueryOptions = (
  api: Api,
  compositionId: string | undefined,
  worldKey: string,
  resourceKey: string | undefined,
) =>
  queryOptions({
    meta: { silentError: true },
    queryKey: queryKeys.composition.focused.npcProfile(compositionId ?? "", worldKey, resourceKey ?? ""),
    queryFn: () => getNpcProfileAuthoringProjection(api, compositionId, worldKey, resourceKey),
    enabled: !!compositionId && !!worldKey,
  });

export function useNpcProfileAuthoringProjection(
  compositionId: string | undefined,
  worldKey: string,
  resourceKey?: string,
  config?: QueryConfig<typeof npcProfileAuthoringQueryOptions>,
) {
  const api = useApi();
  return useQuery({ ...npcProfileAuthoringQueryOptions(api, compositionId, worldKey, resourceKey), ...config });
}

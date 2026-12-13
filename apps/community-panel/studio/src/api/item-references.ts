"use client";

import { queryOptions, useQuery } from "@tanstack/react-query";
import type { CompositionItemRefSummary } from "@apeyron-engineering/shared-types";
import { useApi, type Api } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import type { QueryConfig } from "@/lib/react-query";

export const getServerItemRefs = (api: Api, serverId: string | undefined) =>
  api.get<CompositionItemRefSummary[]>(`/api/tenants/authoring/servers/${serverId}/items`);

export const serverItemRefsQueryOptions = (api: Api, serverId: string | undefined) =>
  queryOptions({
    queryKey: queryKeys.composition.itemRefs(serverId),
    queryFn: () => getServerItemRefs(api, serverId),
    enabled: !!serverId,
  });

export function useServerItemRefs(
  serverId: string | undefined,
  config?: QueryConfig<typeof serverItemRefsQueryOptions>,
) {
  const api = useApi();
  return useQuery({ ...serverItemRefsQueryOptions(api, serverId), ...config });
}

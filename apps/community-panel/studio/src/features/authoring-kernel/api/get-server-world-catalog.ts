"use client";

import { queryOptions, useQuery } from "@tanstack/react-query";
import type { WorldCatalog } from "@apeyron-engineering/shared-types";
import { useApi, type Api } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import type { QueryConfig } from "@/lib/react-query";

export const getServerWorldCatalog = (api: Api, serverId: string | undefined) =>
  api.get<WorldCatalog>(`/api/tenants/server-links/${serverId}/worlds`);

export const serverWorldCatalogQueryOptions = (api: Api, serverId: string | undefined) =>
  queryOptions({
    queryKey: queryKeys.worldCatalog.detail(serverId ?? ""),
    queryFn: () => getServerWorldCatalog(api, serverId),
    enabled: !!serverId,
    refetchInterval: 5000,
  });

export function useServerWorldCatalog(
  serverId: string | undefined,
  config?: QueryConfig<typeof serverWorldCatalogQueryOptions>,
) {
  const api = useApi();
  return useQuery({ ...serverWorldCatalogQueryOptions(api, serverId), ...config });
}

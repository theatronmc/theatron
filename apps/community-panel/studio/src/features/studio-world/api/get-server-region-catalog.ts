"use client";

import { queryOptions, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { RegionCatalogView } from "@apeyron-engineering/shared-types";
import { useApi, type Api } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import type { QueryConfig } from "@/lib/react-query";

const regionsEndpoint = (serverId: string, worldKey: string | null) =>
  `/api/tenants/server-links/${serverId}/worlds/${encodeURIComponent(worldKey!)}/regions/live`;

export const getServerRegionCatalog = (api: Api, serverId: string, worldKey: string | null, force = false) =>
  api.get<RegionCatalogView>(`${regionsEndpoint(serverId, worldKey)}${force ? "?force=true" : ""}`);

export const serverRegionCatalogQueryOptions = (
  api: Api,
  queryClient: QueryClient,
  serverId: string,
  worldKey: string | null,
  liveConnectionToken: string | null,
) => {
  const queryKey = queryKeys.serverRegionCatalog(serverId, worldKey, liveConnectionToken);
  return queryOptions({
    queryKey,
    queryFn: async () => {
      const next = await getServerRegionCatalog(api, serverId, worldKey);
      const previous = queryClient.getQueryData<RegionCatalogView>(queryKey);
      return next.status === "pending" && previous?.snapshot ? { ...next, snapshot: previous.snapshot } : next;
    },
    enabled: !!serverId && !!worldKey && !!liveConnectionToken,
    refetchInterval: 12_000,
  });
};

export function useServerRegionCatalog(
  serverId: string,
  worldKey: string | null,
  liveConnectionToken: string | null,
  config?: QueryConfig<typeof serverRegionCatalogQueryOptions>,
) {
  const api = useApi();
  const queryClient = useQueryClient();
  const options = serverRegionCatalogQueryOptions(api, queryClient, serverId, worldKey, liveConnectionToken);
  const query = useQuery({
    ...options,
    enabled: !!serverId && !!worldKey && !!liveConnectionToken && (config?.enabled ?? true),
    ...config,
  });
  return {
    ...query,
    forceRefresh: async () => {
      const next = await getServerRegionCatalog(api, serverId, worldKey, true);
      queryClient.setQueryData(options.queryKey, next);
      return next;
    },
  };
}

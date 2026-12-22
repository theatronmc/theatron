"use client";

import { queryOptions, skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import type { RegionCatalogView } from "@apeyron-engineering/shared-types";
import { useApi, type Api } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import type { QueryConfig } from "@/lib/react-query";

const regionsEndpoint = (serverId: string, worldKey: string) =>
  `/api/tenants/server-links/${serverId}/worlds/${encodeURIComponent(worldKey)}/regions/live`;

export const getServerRegionCatalog = (api: Api, serverId: string, worldKey: string, force = false) =>
  api.get<RegionCatalogView>(`${regionsEndpoint(serverId, worldKey)}${force ? "?force=true" : ""}`);

export const serverRegionCatalogQueryOptions = (
  api: Api,
  serverId: string,
  worldKey: string | null,
  liveConnectionToken: string | null,
) =>
  queryOptions({
    queryKey: queryKeys.serverRegionCatalog(serverId, worldKey, liveConnectionToken),
    queryFn: worldKey
      ? async ({ client, queryKey }) => {
          const next = await getServerRegionCatalog(api, serverId, worldKey);
          const previous = client.getQueryData<RegionCatalogView>(queryKey);
          return next.status === "pending" && previous?.snapshot ? { ...next, snapshot: previous.snapshot } : next;
        }
      : skipToken,
    enabled: !!serverId && !!worldKey && !!liveConnectionToken,
    refetchInterval: 12_000,
  });

export function useServerRegionCatalog(
  serverId: string,
  worldKey: string | null,
  liveConnectionToken: string | null,
  config?: QueryConfig<typeof serverRegionCatalogQueryOptions>,
) {
  const api = useApi();
  const queryClient = useQueryClient();
  const options = serverRegionCatalogQueryOptions(api, serverId, worldKey, liveConnectionToken);
  const query = useQuery({
    ...options,
    enabled: !!serverId && !!worldKey && !!liveConnectionToken && (config?.enabled ?? true),
    ...config,
  });
  return {
    data: query.data,
    isFetching: query.isFetching,
    forceRefresh: async () => {
      if (!worldKey) return undefined;
      const next = await getServerRegionCatalog(api, serverId, worldKey, true);
      queryClient.setQueryData(options.queryKey, next);
      return next;
    },
  };
}

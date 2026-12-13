"use client";

import { queryOptions, useQuery } from "@tanstack/react-query";
import type { MapViewportView } from "@apeyron-engineering/shared-types";
import { ApiError, useApi, type Api } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import type { QueryConfig } from "@/lib/react-query";

export interface MapViewportParams {
  clientId: string;
  requestId: string;
  generation: number;
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
  viewportWidthPx: number;
  viewportHeightPx: number;
}

export const getServerMapViewport = (
  api: Api,
  serverId: string | undefined,
  worldKey: string | undefined,
  viewport: MapViewportParams,
) => {
  const query = new URLSearchParams(Object.entries(viewport).map(([key, value]) => [key, String(value)]));
  return api.get<MapViewportView>(
    `/api/tenants/server-links/${serverId}/worlds/${encodeURIComponent(worldKey!)}/map/viewport?${query}`,
  );
};

export const serverMapViewportQueryOptions = (
  api: Api,
  serverId: string | undefined,
  worldKey: string | undefined,
  liveConnectionToken: string | null,
  viewport: MapViewportParams | null,
) =>
  queryOptions({
    meta: { silentError: true },
    queryKey: queryKeys.map.viewport(
      serverId ?? "",
      worldKey ?? "",
      liveConnectionToken ?? "",
      viewport?.requestId ?? "",
    ),
    queryFn: () => getServerMapViewport(api, serverId, worldKey, viewport!),
    enabled: !!serverId && !!worldKey && !!liveConnectionToken && !!viewport,
    // Let inactive requests release tile bytes. The renderer retains the last ready viewport.
    gcTime: 0,
    // Poll ready requests to renew the plugin lease and receive changed tiles.
    refetchInterval: (query) => (query.state.data?.status === "pending" ? 400 : 1_000),
    retry: (count, error) => error instanceof ApiError && error.status >= 500 && count < 3,
  });

/** Request and poll one atomic, connection-owned live terrain window. */
export function useServerMapViewport(
  serverId: string | undefined,
  worldKey: string | undefined,
  liveConnectionToken: string | null,
  viewport: MapViewportParams | null,
  config?: QueryConfig<typeof serverMapViewportQueryOptions>,
) {
  const api = useApi();
  return useQuery({
    ...serverMapViewportQueryOptions(api, serverId, worldKey, liveConnectionToken, viewport),
    ...config,
  });
}

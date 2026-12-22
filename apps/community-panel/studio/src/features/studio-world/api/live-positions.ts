"use client";

import { queryOptions, useQuery } from "@tanstack/react-query";
import type { NpcPositions, PlayerPositions } from "@apeyron-engineering/shared-types";
import { useApi, type Api } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import type { QueryConfig } from "@/lib/react-query";

export const getServerPositions = (api: Api, serverId: string | undefined) =>
  api.get<PlayerPositions>(`/api/tenants/server-links/${serverId}/positions`);

export const serverPositionsQueryOptions = (api: Api, serverId: string | undefined) =>
  queryOptions({
    queryKey: queryKeys.positions.detail(serverId ?? ""),
    queryFn: () => getServerPositions(api, serverId),
    refetchInterval: 2000,
  });

/** Live player presence. An offline server returns an empty list. */
export function useServerPositions(
  serverId: string | undefined,
  config?: QueryConfig<typeof serverPositionsQueryOptions>,
) {
  const api = useApi();
  return useQuery({
    ...serverPositionsQueryOptions(api, serverId),
    ...config,
    enabled: (config?.enabled ?? true) && !!serverId,
  });
}

export const getServerNpcPositions = (api: Api, serverId: string | undefined) =>
  api.get<NpcPositions>(`/api/tenants/server-links/${serverId}/npc-positions`);

export const serverNpcPositionsQueryOptions = (api: Api, serverId: string | undefined) =>
  queryOptions({
    queryKey: queryKeys.npcPositions.detail(serverId ?? ""),
    queryFn: () => getServerNpcPositions(api, serverId),
    refetchInterval: 2000,
  });

/** Live presence for spawned NPCs. An offline server returns an empty list. */
export function useServerNpcPositions(
  serverId: string | undefined,
  config?: QueryConfig<typeof serverNpcPositionsQueryOptions>,
) {
  const api = useApi();
  return useQuery({
    ...serverNpcPositionsQueryOptions(api, serverId),
    ...config,
    enabled: (config?.enabled ?? true) && !!serverId,
  });
}

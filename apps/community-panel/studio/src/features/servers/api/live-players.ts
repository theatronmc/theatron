"use client";

import { keepPreviousData, queryOptions, skipToken, useQuery } from "@tanstack/react-query";
import type { LivePlayerDetail, LivePlayerRoster } from "@apeyron-engineering/shared-types";
import { useApi, type Api } from "@/lib/api-client";
import { toSearch } from "@/lib/api-paths";
import { queryKeys } from "@/lib/query-keys";
import type { QueryConfig } from "@/lib/react-query";

const livePlayersPath = (serverId: string | undefined) => `/api/tenants/server-links/${serverId}/players`;
const pollInterval = 2_000;

export type ServerLivePlayersParams = { search?: string; limit?: number; offset?: number };

export const getServerLivePlayers = (api: Api, serverId: string | undefined, params: ServerLivePlayersParams) =>
  api.get<LivePlayerRoster>(`${livePlayersPath(serverId)}${toSearch(params)}`);

export const serverLivePlayersQueryOptions = (
  api: Api,
  serverId: string | undefined,
  params: ServerLivePlayersParams,
) =>
  queryOptions({
    queryKey: queryKeys.livePlayers.list(serverId ?? "", params),
    queryFn: () => getServerLivePlayers(api, serverId, params),
    refetchInterval: pollInterval,
    placeholderData: keepPreviousData,
  });

export function useServerLivePlayers(
  serverId: string | undefined,
  params: ServerLivePlayersParams,
  config?: QueryConfig<typeof serverLivePlayersQueryOptions>,
) {
  const api = useApi();
  return useQuery({
    ...serverLivePlayersQueryOptions(api, serverId, params),
    ...config,
    enabled: !!serverId && (config?.enabled ?? true),
  });
}

export const getServerLivePlayer = (api: Api, serverId: string | undefined, key: string) =>
  api.get<LivePlayerDetail>(`${livePlayersPath(serverId)}/${encodeURIComponent(key)}`);

export const serverLivePlayerQueryOptions = (api: Api, serverId: string | undefined, key: string | undefined) =>
  queryOptions({
    queryKey: queryKeys.livePlayers.detail(serverId ?? "", key ?? ""),
    queryFn: key ? () => getServerLivePlayer(api, serverId, key) : skipToken,
    refetchInterval: pollInterval,
  });

export function useServerLivePlayer(
  serverId: string | undefined,
  key: string | undefined,
  config?: QueryConfig<typeof serverLivePlayerQueryOptions>,
) {
  const api = useApi();
  return useQuery({
    ...serverLivePlayerQueryOptions(api, serverId, key),
    ...config,
    enabled: !!serverId && !!key && (config?.enabled ?? true),
  });
}

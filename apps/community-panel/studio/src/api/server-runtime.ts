"use client";

import { queryOptions, useQuery } from "@tanstack/react-query";
import type { PlayerHead, ServerLinkRow } from "@apeyron-engineering/shared-types";
import { useApi, type Api } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import type { QueryConfig } from "@/lib/react-query";

export interface ServerLinkSession {
  id: string;
  connectedAt: string;
  disconnectedAt: string | null;
  lastHeartbeatAt: string | null;
  pluginVersion: string | null;
  minecraftVersion: string | null;
  serverBrand: string | null;
  closeCode: number | null;
  closeReason: string | null;
}

export interface ServerLinkDetail extends ServerLinkRow {
  sessions: ServerLinkSession[];
}

export const getServerLink = (api: Api, serverId: string) =>
  api.get<ServerLinkDetail>(`/api/tenants/server-links/${serverId}`);

export const serverLinkQueryOptions = (api: Api, serverId: string) =>
  queryOptions({
    queryKey: queryKeys.serverLinks.link(serverId),
    queryFn: () => getServerLink(api, serverId),
    refetchInterval: 15_000,
  });

/** Use the same polling cadence as fleet badges. */
export function useServerLink(serverId: string | undefined, config?: QueryConfig<typeof serverLinkQueryOptions>) {
  const api = useApi();
  return useQuery({ ...serverLinkQueryOptions(api, serverId ?? ""), enabled: !!serverId, ...config });
}

export const getServerPlayerHead = (api: Api, serverId: string, key: string, name?: string) =>
  api.get<PlayerHead>(
    `/api/tenants/server-links/${serverId}/heads/${encodeURIComponent(key)}` +
      (name ? `?name=${encodeURIComponent(name)}` : ""),
  );

export const serverPlayerHeadQueryOptions = (api: Api, serverId: string, key: string, name?: string) =>
  queryOptions({
    queryKey: queryKeys.heads.detail(serverId, key, name ?? ""),
    queryFn: () => getServerPlayerHead(api, serverId, key, name),
    staleTime: Infinity,
    refetchInterval: false,
    retry: 2,
  });

/** Returns a data URL. The engine proxies the skin and the head is cached for the session. */
export function useServerPlayerHead(
  serverId: string | undefined,
  key: string | undefined,
  name?: string,
  config?: QueryConfig<typeof serverPlayerHeadQueryOptions>,
) {
  const api = useApi();
  return useQuery({
    ...serverPlayerHeadQueryOptions(api, serverId ?? "", key ?? "", name),
    enabled: !!serverId && !!key,
    ...config,
  });
}

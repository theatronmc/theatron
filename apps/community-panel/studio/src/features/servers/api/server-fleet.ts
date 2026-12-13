"use client";

import { queryOptions, useQuery } from "@tanstack/react-query";
import type { ListQuery, PagedResult, ServerLinkRow, ServerSummary } from "@apeyron-engineering/shared-types";
import { getServers } from "@/api/servers";
import { useApi, type Api } from "@/lib/api-client";
import { toSearch, type QueryParams } from "@/lib/api-paths";
import { queryKeys } from "@/lib/query-keys";
import type { QueryConfig } from "@/lib/react-query";

async function loadFleet(api: Api) {
  const limit = 60;
  const first = await getServers(api, { limit });
  const servers = [...first.data];
  while (servers.length < first.total) {
    const page = await getServers(api, { limit, offset: servers.length });
    if (page.total !== first.total || page.offset !== servers.length || !page.data.length) {
      throw new Error("Server list changed during loading");
    }
    servers.push(...page.data);
  }
  if (new Set(servers.map(server => server.id)).size !== first.total) {
    throw new Error("Inconsistent server list");
  }
  return servers;
}

export function useFleetServers() {
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.servers.list({ fleet: true }),
    queryFn: () => loadFleet(api),
    throwOnError: (_error, query) => !query.state.data,
  });
}

const serverLinksPath = "/api/tenants/server-links";

export const getServerLinks = (api: Api) => api.get<{ data: ServerLinkRow[] }>(serverLinksPath);

export const serverLinksQueryOptions = (api: Api) =>
  queryOptions({
    queryKey: queryKeys.serverLinks.list(),
    queryFn: () => getServerLinks(api),
    refetchInterval: 15_000,
  });

/** Polled link state for the caller’s own tenant. Named tenant views do not have a corresponding endpoint. */
export function useServerLinks(config?: QueryConfig<typeof serverLinksQueryOptions>) {
  const api = useApi();
  return useQuery({ ...serverLinksQueryOptions(api), ...config });
}

export const getServersByPresence = (api: Api, params?: ListQuery) =>
  api.get<PagedResult<ServerSummary>>(`${serverLinksPath}/fleet${toSearch(params as QueryParams)}`);

export const serversByPresenceQueryOptions = (api: Api, params?: ListQuery) =>
  queryOptions({
    queryKey: queryKeys.serverLinks.fleet(params),
    queryFn: () => getServersByPresence(api, params),
  });

/** Fleet order is an engine snapshot. Link polling updates badges without reordering the list. */
export function useServersByPresence(
  params?: ListQuery,
  config?: QueryConfig<typeof serversByPresenceQueryOptions>,
) {
  const api = useApi();
  return useQuery({ ...serversByPresenceQueryOptions(api, params), ...config });
}

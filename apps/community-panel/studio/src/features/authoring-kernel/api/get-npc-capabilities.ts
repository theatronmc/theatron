"use client";

import { queryOptions, useQuery } from "@tanstack/react-query";
import type { ServerNpcCapabilityResponse } from "@apeyron-engineering/shared-types";
import { useApi, type Api } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import type { QueryConfig } from "@/lib/react-query";

export const getNpcCapabilities = (api: Api, serverId: string | undefined) =>
  api.get<ServerNpcCapabilityResponse>(`/api/tenants/servers/${serverId}/npc/capabilities`);

export const npcCapabilitiesQueryOptions = (api: Api, serverId: string | undefined) =>
  queryOptions({
    queryKey: queryKeys.npcCapabilities.detail(serverId ?? ""),
    queryFn: () => getNpcCapabilities(api, serverId),
    enabled: !!serverId,
    staleTime: 60_000,
  });

export function useNpcCapabilities(
  serverId: string | undefined,
  config?: QueryConfig<typeof npcCapabilitiesQueryOptions>,
) {
  const api = useApi();
  return useQuery({ ...npcCapabilitiesQueryOptions(api, serverId), ...config });
}

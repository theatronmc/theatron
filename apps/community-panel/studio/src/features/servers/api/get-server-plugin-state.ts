"use client";

import { queryOptions, useQuery } from "@tanstack/react-query";
import type { ServerPluginState } from "@apeyron-engineering/shared-types";
import { useApi, type Api } from "@/lib/api-client";
import { scopedPath } from "@/lib/api-paths";
import { queryKeys } from "@/lib/query-keys";
import type { QueryConfig } from "@/lib/react-query";

export const getServerPluginState = (api: Api, serverId: string | undefined, tenantId?: string) =>
  api.get<ServerPluginState>(scopedPath(`servers/${serverId}/plugin`, tenantId));

export const serverPluginStateQueryOptions = (api: Api, serverId: string | undefined, tenantId?: string) =>
  queryOptions({
    queryKey: queryKeys.serverPlugin.detail(serverId, tenantId),
    queryFn: () => getServerPluginState(api, serverId, tenantId),
  });

/** Resolves the compatible build using the reported Minecraft version, falling back to the declared version before first link. */
export function useServerPluginState(
  serverId: string | undefined,
  params?: { tenantId?: string },
  config?: QueryConfig<typeof serverPluginStateQueryOptions>,
) {
  const api = useApi();
  return useQuery({
    ...serverPluginStateQueryOptions(api, serverId, params?.tenantId),
    enabled: !!serverId,
    ...config,
  });
}

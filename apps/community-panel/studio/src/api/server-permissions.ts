"use client";

import { queryOptions, useQuery } from "@tanstack/react-query";
import type { ServerPermissionView } from "@apeyron-engineering/shared-types";
import { useApi, type Api } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import type { QueryConfig } from "@/lib/react-query";

export const getServerPermissions = (api: Api, serverId: string | undefined) =>
  api.get<ServerPermissionView>(`/api/tenants/servers/${serverId}/permissions`);

export const serverPermissionsQueryOptions = (api: Api, serverId: string | undefined) =>
  queryOptions({
    queryKey: queryKeys.permissions.detail(serverId ?? ""),
    queryFn: () => getServerPermissions(api, serverId),
    refetchInterval: (query) =>
      ["waiting", "players"].includes(query.state.data?.operation?.status ?? "") ? 1_000 : false,
  });

/** A server's permission view: read by the permissions screen and by the Studio screens that reflect its roles. */
export function useServerPermissions(
  serverId: string | undefined,
  config?: QueryConfig<typeof serverPermissionsQueryOptions>,
) {
  const api = useApi();
  return useQuery({ ...serverPermissionsQueryOptions(api, serverId), enabled: !!serverId, ...config });
}

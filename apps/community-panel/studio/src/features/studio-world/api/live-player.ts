"use client";

import { queryOptions, skipToken, useQuery } from "@tanstack/react-query";
import type { LivePlayerPermissionView, PlayerInventory } from "@apeyron-engineering/shared-types";
import { useApi, type Api } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import type { QueryConfig } from "@/lib/react-query";

export const getLivePlayerPermissions = (api: Api, serverId: string, uuid: string | undefined) =>
  api.get<LivePlayerPermissionView>(`/api/tenants/servers/${serverId}/permissions/players/${uuid}`);

export const livePlayerPermissionsQueryOptions = (api: Api, serverId: string, uuid: string | undefined) =>
  queryOptions({
    queryKey: queryKeys.permissions.player(serverId, uuid),
    queryFn: () => getLivePlayerPermissions(api, serverId, uuid),
  });

export function useLivePlayerPermissions(
  serverId: string,
  uuid: string | undefined,
  config?: QueryConfig<typeof livePlayerPermissionsQueryOptions>,
) {
  const api = useApi();
  return useQuery({
    ...livePlayerPermissionsQueryOptions(api, serverId, uuid),
    ...config,
    enabled: !!uuid && (config?.enabled ?? true),
  });
}

export const getServerPlayerInventory = (api: Api, serverId: string | undefined, uuid: string) =>
  api.get<{ inventory: PlayerInventory | null }>(
    `/api/tenants/server-links/${serverId}/inventory/${encodeURIComponent(uuid)}`,
  );

export const serverPlayerInventoryQueryOptions = (api: Api, serverId: string | undefined, uuid: string | undefined) =>
  queryOptions({
    queryKey: queryKeys.inventory.detail(serverId ?? "", uuid ?? ""),
    queryFn: uuid ? () => getServerPlayerInventory(api, serverId, uuid) : skipToken,
    enabled: !!serverId && !!uuid,
    refetchInterval: 2000,
  });

/** Poll for the latest plugin reply. Inventory can be null until the plugin replies. */
export function useServerPlayerInventory(
  serverId: string | undefined,
  uuid: string | undefined,
  config?: QueryConfig<typeof serverPlayerInventoryQueryOptions>,
) {
  const api = useApi();
  return useQuery({ ...serverPlayerInventoryQueryOptions(api, serverId, uuid), ...config });
}

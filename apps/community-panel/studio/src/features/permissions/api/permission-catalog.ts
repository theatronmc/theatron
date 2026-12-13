"use client";

import { queryOptions, useQuery } from "@tanstack/react-query";
import type { PermissionCatalogView, PermissionPresetCatalogueView } from "@apeyron-engineering/shared-types";
import { useApi, type Api } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import type { QueryConfig } from "@/lib/react-query";

export const getCuratedPermissionCatalog = (api: Api, serverId: string, signal?: AbortSignal) =>
  api.get<PermissionCatalogView>(`/api/tenants/servers/${serverId}/permissions/catalog?mode=curated`, { signal });

export const curatedPermissionCatalogQueryOptions = (api: Api, serverId: string, revision: string | null) =>
  queryOptions({
    queryKey: queryKeys.permissions.catalog(serverId, revision, "browse"),
    queryFn: ({ signal }) => getCuratedPermissionCatalog(api, serverId, signal),
    staleTime: 30_000,
  });

export function useCuratedPermissionCatalog(
  serverId: string,
  revision: string | null,
  config?: QueryConfig<typeof curatedPermissionCatalogQueryOptions>,
) {
  const api = useApi();
  return useQuery({ ...curatedPermissionCatalogQueryOptions(api, serverId, revision), ...config });
}

export const getPermissionCatalog = (api: Api, serverId: string, search: string, signal?: AbortSignal) =>
  api.get<PermissionCatalogView>(
    `/api/tenants/servers/${serverId}/permissions/catalog?search=${encodeURIComponent(search)}`,
    { signal },
  );

export const permissionCatalogQueryOptions = (api: Api, serverId: string, search: string, revision: string | null) => {
  const normalizedSearch = search.trim();
  return queryOptions({
    queryKey: queryKeys.permissions.catalog(serverId, revision, "search", normalizedSearch),
    queryFn: ({ signal }) => getPermissionCatalog(api, serverId, normalizedSearch, signal),
    enabled: normalizedSearch.length > 0,
    staleTime: 30_000,
  });
};

export function usePermissionCatalog(
  serverId: string,
  search: string,
  revision: string | null,
  config?: QueryConfig<typeof permissionCatalogQueryOptions>,
) {
  const api = useApi();
  return useQuery({ ...permissionCatalogQueryOptions(api, serverId, search, revision), ...config });
}

export const getPermissionPresets = (api: Api, serverId: string) =>
  api.get<PermissionPresetCatalogueView>(`/api/tenants/servers/${serverId}/permissions/presets`);

export const permissionPresetsQueryOptions = (api: Api, serverId: string) =>
  queryOptions({
    queryKey: queryKeys.permissions.presets(serverId),
    queryFn: () => getPermissionPresets(api, serverId),
    staleTime: 30_000,
  });

export function usePermissionPresets(
  serverId: string,
  config?: QueryConfig<typeof permissionPresetsQueryOptions>,
) {
  const api = useApi();
  return useQuery({ ...permissionPresetsQueryOptions(api, serverId), ...config });
}

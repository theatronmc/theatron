"use client";

import { keepPreviousData, queryOptions, useQuery } from "@tanstack/react-query";
import type {
  LatestPluginRelease,
  PagedResult,
  PluginReleaseQuery,
  PluginVersionDownload,
} from "@apeyron-engineering/shared-types";
import { useApi, type Api } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import type { QueryConfig } from "@/lib/react-query";

const pluginReleasesPath = "/api/tenants/plugin-releases";

export const getLatestPluginRelease = (api: Api) => api.get<LatestPluginRelease>(`${pluginReleasesPath}/latest`);

/** @public */
export const latestPluginReleaseQueryOptions = (api: Api) =>
  queryOptions({
    queryKey: queryKeys.pluginReleases.latest(),
    queryFn: () => getLatestPluginRelease(api),
    staleTime: 5 * 60_000,
  });

/** @public */
export function useLatestPluginRelease(config?: QueryConfig<typeof latestPluginReleaseQueryOptions>) {
  const api = useApi();
  return useQuery({ ...latestPluginReleaseQueryOptions(api), ...config });
}

export const getPluginReleasePage = (api: Api, query: PluginReleaseQuery) => {
  const params = new URLSearchParams();
  if (query.search) params.set("search", query.search);
  if (query.channel) params.set("channel", query.channel);
  if (query.limit !== undefined) params.set("limit", String(query.limit));
  if (query.offset !== undefined) params.set("offset", String(query.offset));
  return api.get<PagedResult<PluginVersionDownload>>(`${pluginReleasesPath}/versions?${params}`);
};

/** @public */
export const pluginReleasePageQueryOptions = (api: Api, query: PluginReleaseQuery) =>
  queryOptions({
    queryKey: queryKeys.pluginReleases.versions(query),
    queryFn: () => getPluginReleasePage(api, query),
    placeholderData: keepPreviousData,
  });

export function usePluginReleasePage(
  query: PluginReleaseQuery,
  config?: QueryConfig<typeof pluginReleasePageQueryOptions>,
) {
  const api = useApi();
  return useQuery({ ...pluginReleasePageQueryOptions(api, query), ...config });
}

export const getReleaseMinecraftVersions = (api: Api) => api.get<string[]>(`${pluginReleasesPath}/minecraft-versions`);

export const releaseMinecraftVersionsQueryOptions = (api: Api) =>
  queryOptions({
    queryKey: queryKeys.pluginReleases.minecraftVersions(),
    queryFn: () => getReleaseMinecraftVersions(api),
    staleTime: 5 * 60_000,
  });

/** Minecraft versions offered by stable plugin builds across all tenants. An empty catalog still allows server creation. */
export function useReleaseMinecraftVersions(config?: QueryConfig<typeof releaseMinecraftVersionsQueryOptions>) {
  const api = useApi();
  return useQuery({ ...releaseMinecraftVersionsQueryOptions(api), ...config });
}

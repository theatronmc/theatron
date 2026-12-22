"use client";

import { queryOptions, skipToken, useQuery } from "@tanstack/react-query";
import type { PresetSkinDetail, PresetSkinPage } from "@apeyron-engineering/shared-types";
import { useApi, type Api } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import type { QueryConfig } from "@/lib/react-query";

export const getPresetSkin = (api: Api, key: string) =>
  api.get<PresetSkinDetail>(`/api/preset-skins/${encodeURIComponent(key)}`);

export const presetSkinQueryOptions = (api: Api, key: string | null) =>
  queryOptions({
    queryKey: queryKeys.presetSkins.detail(key),
    queryFn: key === null ? skipToken : () => getPresetSkin(api, key),
  });

export function usePresetSkin(key: string | null, config?: QueryConfig<typeof presetSkinQueryOptions>) {
  const api = useApi();
  return useQuery({
    ...presetSkinQueryOptions(api, key),
    ...config,
    enabled: Boolean(key) && (config?.enabled ?? true),
  });
}

export interface PresetSkinQuery {
  search?: string;
  category?: string;
  subcategory?: string;
  limit?: number;
  offset?: number;
}

export const getPresetSkins = (api: Api, query: PresetSkinQuery) => {
  const search = new URLSearchParams();
  if (query.search) search.set("search", query.search);
  if (query.category) search.set("category", query.category);
  if (query.subcategory) search.set("subcategory", query.subcategory);
  search.set("limit", String(query.limit ?? 12));
  search.set("offset", String(query.offset ?? 0));
  return api.get<PresetSkinPage>(`/api/preset-skins?${search}`);
};

export const presetSkinsQueryOptions = (api: Api, query: PresetSkinQuery) =>
  queryOptions({
    queryKey: queryKeys.presetSkins.list(query),
    queryFn: () => getPresetSkins(api, query),
  });

export function usePresetSkins(query: PresetSkinQuery, config?: QueryConfig<typeof presetSkinsQueryOptions>) {
  const api = useApi();
  return useQuery({ ...presetSkinsQueryOptions(api, query), ...config });
}

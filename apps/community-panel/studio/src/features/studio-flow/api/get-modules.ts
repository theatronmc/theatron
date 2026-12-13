"use client";

import { queryOptions, useQuery } from "@tanstack/react-query";
import type { ModuleDescriptor } from "@apeyron-engineering/shared-types";
import { useApi, type Api } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import type { QueryConfig } from "@/lib/react-query";

export const getModules = (api: Api) => api.get<ModuleDescriptor[]>("/api/tenants/authoring/modules");

export const modulesQueryOptions = (api: Api) =>
  queryOptions({
    queryKey: queryKeys.contentModules.all,
    queryFn: () => getModules(api),
    staleTime: 5 * 60_000,
  });

export function useModules(config?: QueryConfig<typeof modulesQueryOptions>) {
  const api = useApi();
  return useQuery({ ...modulesQueryOptions(api), ...config });
}

"use client";

import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ListQuery, PagedResult, ServerSummary, UpdateServerInput } from "@apeyron-engineering/shared-types";
import { useApi, type Api } from "@/lib/api-client";
import { scopedPath, toSearch, type QueryParams } from "@/lib/api-paths";
import { queryKeys } from "@/lib/query-keys";
import { andThen, type MutationConfig, type QueryConfig } from "@/lib/react-query";

export type ServersParams = ListQuery & { tenantId?: string };

export const getServers = (api: Api, params?: ServersParams) => {
  const { tenantId, ...query } = params ?? {};
  return api.get<PagedResult<ServerSummary>>(scopedPath("servers", tenantId) + toSearch(query as QueryParams));
};

export const serversQueryOptions = (api: Api, params?: ServersParams) =>
  queryOptions({
    queryKey: queryKeys.servers.list(params),
    queryFn: () => getServers(api, params),
  });

export function useServers(params?: ServersParams, config?: QueryConfig<typeof serversQueryOptions>) {
  const api = useApi();
  return useQuery({ ...serversQueryOptions(api, params), ...config });
}

export const getServer = (api: Api, id: string) => api.get<ServerSummary>(`/api/tenants/servers/${id}`);

export const serverQueryOptions = (api: Api, id: string) =>
  queryOptions({
    queryKey: queryKeys.servers.detail(id),
    queryFn: () => getServer(api, id),
  });

export function useServer(id: string | undefined, config?: QueryConfig<typeof serverQueryOptions>) {
  const api = useApi();
  return useQuery({ ...serverQueryOptions(api, id ?? ""), enabled: !!id, ...config });
}

export type UpdateServerVariables = { id: string; input: UpdateServerInput; tenantId?: string };

export const updateServer = (api: Api, { id, input, tenantId }: UpdateServerVariables) =>
  api.patch<ServerSummary>(scopedPath(`servers/${id}`, tenantId), input);

export function useUpdateServer(config?: MutationConfig<typeof updateServer>) {
  const api = useApi();
  const queryClient = useQueryClient();
  const { onSuccess, ...rest } = config ?? {};
  return useMutation({
    // Refresh live presence only when a field it renders changes.
    onSuccess: andThen(
      (_data, { input }) =>
        Promise.all([
          queryClient.invalidateQueries({ queryKey: queryKeys.servers.all }),
          queryClient.invalidateQueries({ queryKey: queryKeys.publicationReview.all }),
          ...(input.active !== undefined || input.name !== undefined
            ? [queryClient.invalidateQueries({ queryKey: queryKeys.serverLinks.all })]
            : []),
        ]),
      onSuccess,
    ),
    ...rest,
    mutationFn: (variables: UpdateServerVariables) => updateServer(api, variables),
  });
}

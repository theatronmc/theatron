"use client";

import { keepPreviousData, queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  CreateCustomItemImportInput,
  CreateCustomItemInput,
  CustomItemImportResult,
  CustomItemPage,
  CustomItemPageQuery,
  LibraryDefinitionDetail,
  UpdateCustomItemInput,
} from "@apeyron-engineering/shared-types";
import { invalidateAuthoringWrite, invalidateServerItemRefs } from "@/features/authoring-kernel/public";
import { useApi, type Api } from "@/lib/api-client";
import { toSearch } from "@/lib/api-paths";
import { queryKeys } from "@/lib/query-keys";
import { andThen, type MutationConfig, type QueryConfig } from "@/lib/react-query";

export const getCustomItems = (api: Api, params: CustomItemPageQuery) =>
  api.get<CustomItemPage>(`/api/tenants/authoring/items${toSearch(params)}`);

export const customItemsQueryOptions = (api: Api, params: CustomItemPageQuery) =>
  queryOptions({
    queryKey: queryKeys.customItems.list(params),
    queryFn: () => getCustomItems(api, params),
    placeholderData: keepPreviousData,
  });

/** Lists tenant-library items independently of server composition. */
export function useCustomItems(
  params: CustomItemPageQuery,
  config?: QueryConfig<typeof customItemsQueryOptions>,
) {
  const api = useApi();
  return useQuery({ ...customItemsQueryOptions(api, params), ...config });
}

export const getCustomItem = (api: Api, id: string) =>
  api.get<LibraryDefinitionDetail>(`/api/tenants/authoring/library-definitions/${id}`);

export const customItemQueryOptions = (api: Api, id: string) =>
  queryOptions({
    queryKey: queryKeys.customItems.detail(id),
    queryFn: () => getCustomItem(api, id),
  });

export function useCustomItem(id: string, config?: QueryConfig<typeof customItemQueryOptions>) {
  const api = useApi();
  return useQuery({ ...customItemQueryOptions(api, id), ...config });
}

export const createCustomItem = (api: Api, input: CreateCustomItemInput) =>
  api.post<LibraryDefinitionDetail>("/api/tenants/authoring/items", input);

export function useCreateCustomItem(config?: MutationConfig<typeof createCustomItem>) {
  const api = useApi();
  const queryClient = useQueryClient();
  const { onSuccess, ...rest } = config ?? {};
  return useMutation({
    meta: { silentError: true },
    onSuccess: andThen(async (_item, input) => {
      if (input.serverId) await invalidateServerItemRefs(queryClient, input.serverId);
      else await invalidateAuthoringWrite(queryClient, queryKeys.customItems.all);
    }, onSuccess),
    ...rest,
    mutationFn: (input: CreateCustomItemInput) => createCustomItem(api, input),
  });
}

export type UpdateCustomItemVariables = { id: string; input: UpdateCustomItemInput };

export const updateCustomItem = (api: Api, { id, input }: UpdateCustomItemVariables) =>
  api.patch<LibraryDefinitionDetail>(`/api/tenants/authoring/items/${id}`, input);

export function useUpdateCustomItem(config?: MutationConfig<typeof updateCustomItem>) {
  const api = useApi();
  const queryClient = useQueryClient();
  const { onSuccess, ...rest } = config ?? {};
  return useMutation({
    meta: { silentError: true },
    onSuccess: andThen(async (_item, { id }) => {
      await Promise.all([
        invalidateAuthoringWrite(queryClient, queryKeys.customItems.all),
        queryClient.invalidateQueries({ queryKey: queryKeys.customItems.detail(id) }),
      ]);
    }, onSuccess),
    ...rest,
    mutationFn: (variables: UpdateCustomItemVariables) => updateCustomItem(api, variables),
  });
}

export const importCustomItems = (api: Api, input: CreateCustomItemImportInput) =>
  api.post<CustomItemImportResult>("/api/tenants/authoring/items/import", input);

export function useImportCustomItems(config?: MutationConfig<typeof importCustomItems>) {
  const api = useApi();
  const queryClient = useQueryClient();
  const { onSuccess, ...rest } = config ?? {};
  return useMutation({
    meta: { silentError: true },
    onSuccess: andThen(async (_result, input) => {
      const serverIds = [...new Set(input.models.map(({ item }) => item.serverId).filter((id): id is string => !!id))];
      await Promise.all([
        invalidateAuthoringWrite(queryClient, queryKeys.customItems.all),
        ...serverIds.map((serverId) => invalidateServerItemRefs(queryClient, serverId)),
      ]);
    }, onSuccess),
    ...rest,
    mutationFn: (input: CreateCustomItemImportInput) => importCustomItems(api, input),
  });
}

"use client";

import {
  infiniteQueryOptions,
  keepPreviousData,
  queryOptions,
  useInfiniteQuery,
  useQuery,
} from "@tanstack/react-query";
import type { FlowVariableDetail, FlowVariablesCatalogProjection } from "@apeyron-engineering/shared-types";
import { useApi, type Api } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import type { QueryConfig } from "@/lib/react-query";

export type FlowVariablesCatalogParams = {
  search?: string;
  cursor?: string | null;
  type?: string;
};

export const getFlowVariablesCatalog = (
  api: Api,
  compositionId: string | undefined,
  params: FlowVariablesCatalogParams,
  signal?: AbortSignal,
) => {
  const query = new URLSearchParams({ limit: "30" });
  if (params.search) query.set("search", params.search);
  if (params.cursor) query.set("cursor", params.cursor);
  if (params.type) query.set("type", params.type);
  return api.get<FlowVariablesCatalogProjection>(
    `/api/tenants/authoring/compositions/${compositionId}/flow-book/variables?${query}`,
    { signal },
  );
};

const flowVariablesCatalogKey = (compositionId: string | undefined, params: FlowVariablesCatalogParams) =>
  queryKeys.composition.focused.flowVariables(
    compositionId ?? "",
    params.search ?? "",
    params.cursor ?? null,
    params.type ?? "",
  );

export const flowVariablesCatalogQueryOptions = (
  api: Api,
  compositionId: string | undefined,
  params: FlowVariablesCatalogParams,
) =>
  queryOptions({
    meta: { silentError: true },
    queryKey: flowVariablesCatalogKey(compositionId, params),
    queryFn: ({ signal }) => getFlowVariablesCatalog(api, compositionId, params, signal),
    enabled: !!compositionId,
  });

/** Cache all catalog pages under the first-page key so writes can patch them in place. */
export const flowVariablesCatalogPagesQueryOptions = (
  api: Api,
  compositionId: string | undefined,
  params: Pick<FlowVariablesCatalogParams, "search" | "type">,
) =>
  infiniteQueryOptions({
    meta: { silentError: true },
    queryKey: flowVariablesCatalogKey(compositionId, params),
    enabled: !!compositionId,
    initialPageParam: null as string | null,
    queryFn: ({ signal, pageParam }) =>
      getFlowVariablesCatalog(api, compositionId, { ...params, cursor: pageParam }, signal),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
  });

export function useFlowVariablesCatalog(
  compositionId: string | undefined,
  params: Pick<FlowVariablesCatalogParams, "search" | "type">,
  config?: QueryConfig<typeof flowVariablesCatalogPagesQueryOptions>,
) {
  const api = useApi();
  return useInfiniteQuery({ ...flowVariablesCatalogPagesQueryOptions(api, compositionId, params), ...config });
}

export const getFlowVariableDetail = (api: Api, variableId: string | null, signal?: AbortSignal) =>
  api.get<FlowVariableDetail>(`/api/tenants/authoring/components/${variableId}?focused=true`, { signal });

export const flowVariableDetailQueryOptions = (
  api: Api,
  compositionId: string | undefined,
  variableId: string | null,
) =>
  queryOptions({
    meta: { silentError: true },
    queryKey: queryKeys.composition.focused.flowVariable(compositionId ?? "", variableId ?? ""),
    queryFn: ({ signal }) => getFlowVariableDetail(api, variableId, signal),
    enabled: !!compositionId && !!variableId,
  });

export function useFlowVariableDetail(
  compositionId: string | undefined,
  variableId: string | null,
  config?: QueryConfig<typeof flowVariableDetailQueryOptions>,
) {
  const api = useApi();
  return useQuery({ ...flowVariableDetailQueryOptions(api, compositionId, variableId), ...config });
}

"use client";

import { keepPreviousData, queryOptions, useQuery } from "@tanstack/react-query";
import type { FlowBookNavigationProjection } from "@apeyron-engineering/shared-types";
import { useApi, type Api } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import type { QueryConfig } from "@/lib/react-query";

export const getFlowBookNavigation = (api: Api, compositionId: string | undefined, signal?: AbortSignal) =>
  api.get<FlowBookNavigationProjection>(
    `/api/tenants/authoring/compositions/${compositionId}/flow-book?navigation=1`,
    { signal },
  );

export const flowBookNavigationQueryOptions = (api: Api, compositionId: string | undefined) =>
  queryOptions({
    meta: { silentError: true },
    queryKey: queryKeys.composition.focused.flowBookNavigation(compositionId ?? ""),
    queryFn: ({ signal }) => getFlowBookNavigation(api, compositionId, signal),
    enabled: !!compositionId,
  });

/** The book's chapters and pages without their bodies; the previous book stays up while a server loads. */
export function useFlowBookNavigation(
  compositionId: string | undefined,
  config?: QueryConfig<typeof flowBookNavigationQueryOptions>,
) {
  const api = useApi();
  return useQuery({
    ...flowBookNavigationQueryOptions(api, compositionId),
    placeholderData: keepPreviousData,
    ...config,
  });
}

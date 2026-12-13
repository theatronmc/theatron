"use client";

import { queryOptions, useQuery } from "@tanstack/react-query";
import type { ScopedFlowAuthoringProjection } from "@apeyron-engineering/shared-types";
import { useApi, type Api } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import type { QueryConfig } from "@/lib/react-query";

export type ScopedFlowParams = { worldKey: string; scope?: string };

const scopedFlowSearch = (params: ScopedFlowParams) => {
  const query = new URLSearchParams({ worldKey: params.worldKey });
  if (params.scope) query.set("scope", params.scope);
  return query.toString();
};

export const getScopedFlowAuthoringProjection = (
  api: Api,
  compositionId: string | undefined,
  ownerHandle: string,
  params: ScopedFlowParams,
) =>
  api.get<ScopedFlowAuthoringProjection>(
    `/api/tenants/authoring/compositions/${compositionId}/scoped-flows/${encodeURIComponent(ownerHandle)}?${scopedFlowSearch(params)}`,
  );

export const scopedFlowAuthoringQueryOptions = (
  api: Api,
  compositionId: string | undefined,
  ownerHandle: string,
  params: ScopedFlowParams,
) =>
  queryOptions({
    meta: { silentError: true },
    queryKey: queryKeys.composition.focused.scopedFlow(compositionId ?? "", ownerHandle, scopedFlowSearch(params)),
    queryFn: () => getScopedFlowAuthoringProjection(api, compositionId, ownerHandle, params),
    enabled: !!compositionId && !!ownerHandle && !!params.worldKey,
  });

export function useScopedFlowAuthoringProjection(
  compositionId: string | undefined,
  ownerHandle: string,
  params: ScopedFlowParams,
  config?: QueryConfig<typeof scopedFlowAuthoringQueryOptions>,
) {
  const api = useApi();
  return useQuery({ ...scopedFlowAuthoringQueryOptions(api, compositionId, ownerHandle, params), ...config });
}

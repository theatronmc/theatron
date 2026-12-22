"use client";

import { queryOptions, useQuery } from "@tanstack/react-query";
import type { FlowBookAuthoringProjection } from "@apeyron-engineering/shared-types";
import { useApi, type Api } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import type { QueryConfig } from "@/lib/react-query";

export const getFlowBookAuthoringProjection = (api: Api, compositionId: string | undefined, pageId?: string) =>
  api.get<FlowBookAuthoringProjection>(
    `/api/tenants/authoring/compositions/${compositionId}/flow-book${pageQuery(pageId)}`,
  );

const pageQuery = (pageId: string | undefined) => (pageId ? "?pageId=" + encodeURIComponent(pageId) : "");

export const flowBookAuthoringQueryOptions = (
  api: Api,
  compositionId: string | undefined,
  pageId?: string,
  stagedPageId?: string | null,
) =>
  queryOptions({
    meta: { silentError: true },
    queryKey: queryKeys.composition.focused.flowBook(compositionId ?? "", pageId ?? ""),
    queryFn: () => getFlowBookAuthoringProjection(api, compositionId, pageId),
    enabled: !!compositionId && (!pageId || stagedPageId !== pageId),
  });

export function useFlowBookAuthoringProjection(
  compositionId: string | undefined,
  pageId?: string,
  stagedPageId?: string | null,
  config?: QueryConfig<typeof flowBookAuthoringQueryOptions>,
) {
  const api = useApi();
  return useQuery({ ...flowBookAuthoringQueryOptions(api, compositionId, pageId, stagedPageId), ...config });
}

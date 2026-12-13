"use client";

import { queryOptions, useQuery } from "@tanstack/react-query";
import type { CompositionAuthoringSnapshot } from "@apeyron-engineering/shared-types";
import { useApi, type Api } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import type { QueryConfig } from "@/lib/react-query";

export const getCompositionAuthoringSnapshot = (api: Api, compositionId: string | undefined) =>
  api.get<CompositionAuthoringSnapshot>(`/api/tenants/authoring/compositions/${compositionId}/snapshot`);

export const compositionAuthoringSnapshotQueryOptions = (api: Api, compositionId: string | undefined) =>
  queryOptions({
    meta: { silentError: true },
    queryKey: queryKeys.composition.snapshot(compositionId ?? ""),
    queryFn: () => getCompositionAuthoringSnapshot(api, compositionId),
    enabled: !!compositionId,
  });

export function useCompositionAuthoringSnapshot(
  compositionId: string | undefined,
  config?: QueryConfig<typeof compositionAuthoringSnapshotQueryOptions>,
) {
  const api = useApi();
  return useQuery({ ...compositionAuthoringSnapshotQueryOptions(api, compositionId), ...config });
}

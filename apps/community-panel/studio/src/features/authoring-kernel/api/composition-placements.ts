"use client";

import {
  infiniteQueryOptions,
  queryOptions,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import type {
  PlacementDetail,
  PlacementPickerPage,
  PlacementSummary,
  UpdatePlacementInput,
} from "@apeyron-engineering/shared-types";
import { useApi, type Api } from "@/lib/api-client";
import { toSearch } from "@/lib/api-paths";
import { queryKeys } from "@/lib/query-keys";
import { andThen, type MutationConfig, type QueryConfig } from "@/lib/react-query";
import { invalidateAuthoringWrite } from "./invalidate";

/** Fetches each placement in full with one detail request per list entry. */
export const getCompositionPlacements = async (api: Api, compositionId: string | undefined) => {
  const list = await api.get<PlacementSummary[]>(`/api/tenants/authoring/compositions/${compositionId}/placements`);
  return Promise.all(
    list.map((placement) => api.get<PlacementDetail>(`/api/tenants/authoring/placements/${placement.id}`)),
  );
};

export const compositionPlacementsQueryOptions = (api: Api, compositionId: string | undefined) =>
  queryOptions({
    queryKey: queryKeys.composition.placements(compositionId ?? ""),
    queryFn: () => getCompositionPlacements(api, compositionId),
    enabled: !!compositionId,
  });

export function useCompositionPlacements(
  compositionId: string | undefined,
  config?: QueryConfig<typeof compositionPlacementsQueryOptions>,
) {
  const api = useApi();
  return useQuery({ ...compositionPlacementsQueryOptions(api, compositionId), ...config });
}

export interface CompositionPlacementPageInput {
  compositionId?: string;
  kind?: "npc" | "region";
  kinds?: Array<"region" | "poi" | "spawn">;
  selectedKey?: string;
  search?: string;
  limit?: number;
  enabled?: boolean;
}

export const getCompositionPlacementPage = (
  api: Api,
  input: Omit<CompositionPlacementPageInput, "enabled" | "search" | "limit"> & { search: string; limit: number },
  cursor: string | null,
  signal?: AbortSignal,
) =>
  api.get<PlacementPickerPage>(
    `/api/tenants/authoring/compositions/${input.compositionId}/placements/page${toSearch({
      kind: input.kind,
      kinds: input.kinds?.join(","),
      selectedKey: input.selectedKey,
      search: input.search || undefined,
      limit: input.limit,
      cursor: cursor ?? undefined,
    })}`,
    { signal },
  );

export const compositionPlacementPageQueryOptions = (api: Api, input: CompositionPlacementPageInput) => {
  const { compositionId, kind, kinds, selectedKey } = input;
  const search = input.search?.trim() ?? "";
  const limit = input.limit ?? 30;
  return infiniteQueryOptions({
    queryKey: queryKeys.composition.placementPage(
      compositionId ?? "",
      kind ?? kinds?.join(",") ?? "",
      selectedKey ?? "",
      search,
      limit,
    ),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) =>
      getCompositionPlacementPage(api, { compositionId, kind, kinds, selectedKey, search, limit }, pageParam, signal),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled: !!compositionId && input.enabled !== false,
    staleTime: 60_000,
  });
};

/** Cursor-paginated placements with server-side search for compact pickers. */
export function useCompositionPlacementPage(
  input: CompositionPlacementPageInput,
  config?: QueryConfig<typeof compositionPlacementPageQueryOptions>,
) {
  const api = useApi();
  return useInfiniteQuery({ ...compositionPlacementPageQueryOptions(api, input), ...config });
}

export type UpdatePlacementVariables = { id: string; compositionId: string; input: UpdatePlacementInput };

export const updatePlacement = (api: Api, { id, input }: UpdatePlacementVariables) =>
  api.patch<PlacementDetail>(`/api/tenants/authoring/placements/${id}`, input);

export function useUpdatePlacement(config?: MutationConfig<typeof updatePlacement>) {
  const api = useApi();
  const queryClient = useQueryClient();
  const { onSuccess, ...rest } = config ?? {};
  return useMutation({
    meta: { silentError: true },
    onSuccess: andThen(
      (_res, vars) => invalidateAuthoringWrite(queryClient, queryKeys.composition.placements(vars.compositionId)),
      onSuccess,
    ),
    ...rest,
    mutationFn: (variables: UpdatePlacementVariables) => updatePlacement(api, variables),
  });
}

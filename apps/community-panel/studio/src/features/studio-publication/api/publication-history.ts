"use client";

import { infiniteQueryOptions, useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useApi, type Api } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { andThen, type MutationConfig, type QueryConfig } from "@/lib/react-query";
import { isDeliveryInProgress, type PublicationHistoryItem } from "@/lib/server-publication-state";

export type PublicationHistoryPage = { items: PublicationHistoryItem[]; nextOffset: number | null };

export const getPublicationHistory = (api: Api, serverId: string | undefined, offset: number) =>
  api.get<PublicationHistoryPage>(`/api/tenants/servers/${serverId}/publish/history?limit=10&offset=${offset}`);

export const publicationHistoryQueryOptions = (api: Api, serverId: string | undefined) =>
  infiniteQueryOptions({
    queryKey: queryKeys.publicationReview.history(serverId ?? ""),
    queryFn: ({ pageParam }) => getPublicationHistory(api, serverId, pageParam),
    initialPageParam: 0,
    getNextPageParam: (lastPage) => lastPage.nextOffset ?? undefined,
    enabled: !!serverId,
    refetchInterval: (query) =>
      query.state.data?.pages.some((page) => page.items.some((item) => isDeliveryInProgress(item.delivery?.status)))
        ? 5000
        : false,
  });

export function usePublicationHistory(
  serverId: string | undefined,
  config?: QueryConfig<typeof publicationHistoryQueryOptions>,
) {
  const api = useApi();
  return useInfiniteQuery({ ...publicationHistoryQueryOptions(api, serverId), ...config });
}

export type RetryPublicationDeliveryVariables = { serverId: string; publicationId: string };

export const retryPublicationDelivery = (api: Api, { serverId, publicationId }: RetryPublicationDeliveryVariables) =>
  api.post<unknown>(`/api/tenants/servers/${serverId}/publish/${publicationId}/retry`);

export function useRetryPublicationDelivery(config?: MutationConfig<typeof retryPublicationDelivery>) {
  const api = useApi();
  const queryClient = useQueryClient();
  const { onSuccess, ...rest } = config ?? {};
  return useMutation({
    onSuccess: andThen((_data, vars) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.publicationReview.detail(vars.serverId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.runtimePublish.detail(vars.serverId) });
    }, onSuccess),
    ...rest,
    mutationFn: (variables: RetryPublicationDeliveryVariables) => retryPublicationDelivery(api, variables),
  });
}

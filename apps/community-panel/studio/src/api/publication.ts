"use client";

import { queryOptions, useQuery } from "@tanstack/react-query";
import { useApi, type Api } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import type { QueryConfig } from "@/lib/react-query";
import { isDeliveryInProgress, type PublicationReviewResponse } from "@/lib/server-publication-state";

export const getPublicationReview = (api: Api, serverId: string | undefined) =>
  api.get<PublicationReviewResponse>(`/api/tenants/servers/${serverId}/publication-review`);

export const publicationReviewQueryOptions = (api: Api, serverId: string | undefined) =>
  queryOptions({
    queryKey: queryKeys.publicationReview.detail(serverId ?? ""),
    queryFn: () => getPublicationReview(api, serverId),
    enabled: !!serverId,
    refetchInterval: (query) =>
      isDeliveryInProgress(query.state.data?.pending?.delivery?.status) ? 5000 : false,
  });

export function usePublicationReview(
  serverId: string | undefined,
  config?: QueryConfig<typeof publicationReviewQueryOptions>,
) {
  const api = useApi();
  return useQuery({ ...publicationReviewQueryOptions(api, serverId), ...config });
}

export type RuntimePublishState = {
  publication: { status: "never_published" | "accepted" | "superseded" };
  runtime: { status: string; activeDeploymentId: string | null };
  delivery: {
    status:
      | "pending"
      | "superseded"
      | "delivering"
      | "staged"
      | "delivered"
      | "applied"
      | "failed";
    attemptCount: number;
    requestedAt: string;
    updatedAt: string;
    lastError: { message: string; code?: "server-restart-required" } | null;
  } | null;
  runtimeSnapshot: {
    contentHash: string;
    formatVersion: number;
    resourceCount: number;
    requiredCapabilities: string[];
    labels: Array<{ kind: string; label: string }>;
  } | null;
};

export const getRuntimePublishState = (api: Api, serverId: string | undefined) =>
  api.get<RuntimePublishState>(`/api/tenants/servers/${serverId}/publish`);

export const runtimePublishStateQueryOptions = (api: Api, serverId: string | undefined) =>
  queryOptions({
    queryKey: queryKeys.runtimePublish.detail(serverId ?? ""),
    queryFn: () => getRuntimePublishState(api, serverId),
    enabled: !!serverId,
    refetchInterval: (query) => {
      const status = query.state.data?.delivery?.status;
      return status === "pending" || status === "delivering" || status === "staged" ? 5000 : false;
    },
  });

export function useServerRuntimePublishState(
  serverId: string | undefined,
  config?: QueryConfig<typeof runtimePublishStateQueryOptions>,
) {
  const api = useApi();
  return useQuery({ ...runtimePublishStateQueryOptions(api, serverId), ...config });
}

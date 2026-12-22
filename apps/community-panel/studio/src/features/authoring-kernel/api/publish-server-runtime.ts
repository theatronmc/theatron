"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { PublicationReviewToken, PublicationScope } from "@apeyron-engineering/shared-types";
import { useApi, type Api } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { type MutationConfig, andThen } from "@/lib/react-query";

export type RuntimePublishResponse = {
  idempotent: boolean;
  sourceHash: string;
  publication: { status: "accepted"; scope?: PublicationScope };
  runtimeSnapshot: { contentHash: string; formatVersion: number };
  runtime: { status: string; activeDeploymentId: string | null };
  capabilityPreflight: { status: string };
  acquiredDeployment: {
    id: string;
    compilerVersion: string;
    createdAt: string;
  };
  delivery: { id: string; status: string; requestedAt: string };
};

export type PublishServerRuntimeVariables = {
  serverId: string;
  idempotencyKey: string;
  review: PublicationReviewToken;
  scope?: PublicationScope;
  message?: string | null;
};

export const publishServerRuntime = (
  api: Api,
  { serverId, idempotencyKey, review, message, scope }: PublishServerRuntimeVariables,
) =>
  api.post<RuntimePublishResponse>(`/api/tenants/servers/${serverId}/publish`, {
    idempotencyKey,
    review,
    scope,
    message,
  });

export function usePublishServerRuntime(config?: MutationConfig<typeof publishServerRuntime>) {
  const api = useApi();
  const queryClient = useQueryClient();
  const { onSuccess, ...rest } = config ?? {};
  return useMutation({
    onSuccess: andThen((_res, vars) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.serverLinks.link(vars.serverId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.runtimePublish.detail(vars.serverId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.publicationReview.detail(vars.serverId) });
    }, onSuccess),
    ...rest,
    mutationFn: (variables: PublishServerRuntimeVariables) => publishServerRuntime(api, variables),
  });
}

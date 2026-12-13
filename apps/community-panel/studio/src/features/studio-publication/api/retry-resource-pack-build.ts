"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useApi, type Api } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { type MutationConfig, andThen } from "@/lib/react-query";
import type { ResourcePackBuildView } from "@/features/authoring-kernel/public";

export type RetryResourcePackBuildVariables = { serverId: string; buildId: string };

export const retryResourcePackBuild = (api: Api, { serverId, buildId }: RetryResourcePackBuildVariables) =>
  api.post<ResourcePackBuildView>(`/api/tenants/servers/${serverId}/resource-pack-builds/${buildId}/retry`);

export function useRetryResourcePackBuild(config?: MutationConfig<typeof retryResourcePackBuild>) {
  const api = useApi();
  const queryClient = useQueryClient();
  const { onSuccess, ...rest } = config ?? {};
  return useMutation({
    onSuccess: andThen(
      (_result, variables) =>
        queryClient.invalidateQueries({ queryKey: queryKeys.resourcePackBuilds.detail(variables.serverId) }),
      onSuccess,
    ),
    ...rest,
    mutationFn: (variables: RetryResourcePackBuildVariables) => retryResourcePackBuild(api, variables),
  });
}

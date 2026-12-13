"use client";

import { mutationOptions, useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { CompositionItemRefSummary } from "@apeyron-engineering/shared-types";
import { useApi, type Api } from "@/lib/api-client";
import { andThen, type MutationConfig } from "@/lib/react-query";
import { invalidateServerItemRefs } from "@/features/authoring-kernel/public";

export type SetServerItemVariables = { serverId: string; itemId: string; included: boolean };

export const setServerItem = (api: Api, { serverId, itemId, included }: SetServerItemVariables) =>
  api<CompositionItemRefSummary | { deleted: true }>(`/api/tenants/authoring/servers/${serverId}/items/${itemId}`, {
    method: included ? "PUT" : "DELETE",
  });

export function setServerItemMutationOptions(api: Api, queryClient: QueryClient) {
  return mutationOptions({
    meta: { silentError: true },
    mutationFn: (variables: SetServerItemVariables) => setServerItem(api, variables),
    onSuccess: (_result, { serverId }) => invalidateServerItemRefs(queryClient, serverId),
  });
}

export function useSetServerItem(config?: MutationConfig<typeof setServerItem>) {
  const api = useApi();
  const queryClient = useQueryClient();
  const options = setServerItemMutationOptions(api, queryClient);
  const { onSuccess, ...rest } = config ?? {};
  return useMutation({ ...options, onSuccess: andThen(options.onSuccess, onSuccess), ...rest });
}

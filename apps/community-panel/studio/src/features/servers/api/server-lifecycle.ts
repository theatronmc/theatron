"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { CreateServerInput, ServerSummary } from "@apeyron-engineering/shared-types";
import { useApi, type Api } from "@/lib/api-client";
import { scopedPath } from "@/lib/api-paths";
import { queryKeys } from "@/lib/query-keys";
import { andThen, type MutationConfig } from "@/lib/react-query";

export type CreateServerVariables = CreateServerInput & { tenantId?: string };

export const createServer = (api: Api, { tenantId, ...input }: CreateServerVariables) =>
  api.post<ServerSummary>(scopedPath("servers", tenantId), input);

export function useCreateServer(config?: MutationConfig<typeof createServer>) {
  const api = useApi();
  const queryClient = useQueryClient();
  const { onSuccess, onError, ...rest } = config ?? {};
  const refreshFleet = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.servers.all }),
      queryClient.invalidateQueries({ queryKey: queryKeys.serverLinks.all }),
    ]);
  return useMutation({
    onError: andThen(
      () => Promise.all([refreshFleet(), queryClient.invalidateQueries({ queryKey: queryKeys.workspacePolicy.all })]),
      onError,
    ),
    onSuccess: andThen(refreshFleet, onSuccess),
    ...rest,
    mutationFn: (variables: CreateServerVariables) => createServer(api, variables),
  });
}

export type DeleteServerVariables = { id: string; tenantId?: string };

export const deleteServer = (api: Api, { id, tenantId }: DeleteServerVariables) =>
  api.delete<unknown>(scopedPath(`servers/${id}`, tenantId));

export function useDeleteServer(config?: MutationConfig<typeof deleteServer>) {
  const api = useApi();
  const queryClient = useQueryClient();
  const { onSuccess, ...rest } = config ?? {};
  return useMutation({
    // Removal also hides the server’s coins.
    onSuccess: andThen(
      () =>
        Promise.all([
          queryClient.invalidateQueries({ queryKey: queryKeys.servers.all }),
          queryClient.invalidateQueries({ queryKey: queryKeys.serverLinks.all }),
          queryClient.invalidateQueries({ queryKey: queryKeys.coins.all }),
        ]),
      onSuccess,
    ),
    ...rest,
    mutationFn: (variables: DeleteServerVariables) => deleteServer(api, variables),
  });
}

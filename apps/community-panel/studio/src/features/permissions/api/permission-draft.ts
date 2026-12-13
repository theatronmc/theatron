"use client";

import { mutationOptions, useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { PermissionDraft, ServerPermissionView } from "@apeyron-engineering/shared-types";
import { useApi, type Api } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { invalidatePublicationState } from "@/lib/server-publication-state";
import { andThen, type MutationConfig } from "@/lib/react-query";

export type SaveServerPermissionsVariables = {
  serverId: string;
  expectedLockVersion: number;
  draft: PermissionDraft;
};

export const saveServerPermissions = (api: Api, input: SaveServerPermissionsVariables) =>
  api<ServerPermissionView>(`/api/tenants/servers/${input.serverId}/permissions/draft`, {
    method: "PUT",
    body: JSON.stringify({ expectedLockVersion: input.expectedLockVersion, draft: input.draft }),
  });

export function saveServerPermissionsMutationOptions(api: Api, queryClient: QueryClient) {
  return mutationOptions({
    meta: { silentError: true },
    mutationFn: (input: SaveServerPermissionsVariables) => saveServerPermissions(api, input),
    onSuccess: (data, input) => {
      queryClient.setQueryData(queryKeys.permissions.detail(input.serverId), data);
      return invalidatePublicationState(queryClient, input.serverId);
    },
  });
}

export function useSaveServerPermissions(config?: MutationConfig<typeof saveServerPermissions>) {
  const api = useApi();
  const queryClient = useQueryClient();
  const options = saveServerPermissionsMutationOptions(api, queryClient);
  const { onSuccess, ...rest } = config ?? {};
  return useMutation({ ...options, onSuccess: andThen(options.onSuccess, onSuccess), ...rest });
}

export type ResolvePermissionConflictVariables = {
  serverId: string;
  kind: string;
  id: string;
  expectedLockVersion: number;
  choice: "draft" | "provider";
};

export const resolvePermissionConflict = (api: Api, input: ResolvePermissionConflictVariables) =>
  api.post<ServerPermissionView>(
    `/api/tenants/servers/${input.serverId}/permissions/conflicts/${encodeURIComponent(input.kind)}/${encodeURIComponent(input.id)}/resolve`,
    { expectedLockVersion: input.expectedLockVersion, choice: input.choice },
  );

export function resolvePermissionConflictMutationOptions(api: Api, queryClient: QueryClient) {
  return mutationOptions({
    meta: { silentError: true },
    mutationFn: (input: ResolvePermissionConflictVariables) => resolvePermissionConflict(api, input),
    onSuccess: (data, input) => {
      queryClient.setQueryData(queryKeys.permissions.detail(input.serverId), data);
      return invalidatePublicationState(queryClient, input.serverId);
    },
  });
}

export function useResolvePermissionConflict(config?: MutationConfig<typeof resolvePermissionConflict>) {
  const api = useApi();
  const queryClient = useQueryClient();
  const options = resolvePermissionConflictMutationOptions(api, queryClient);
  const { onSuccess, ...rest } = config ?? {};
  return useMutation({ ...options, onSuccess: andThen(options.onSuccess, onSuccess), ...rest });
}

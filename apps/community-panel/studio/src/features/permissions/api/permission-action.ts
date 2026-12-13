"use client";

import { mutationOptions, useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { PermissionOperationView, ServerPermissionView } from "@apeyron-engineering/shared-types";
import { useApi, type Api } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { invalidatePublicationState } from "@/lib/server-publication-state";
import { andThen, type MutationConfig } from "@/lib/react-query";

export type PermissionActionName = "enable" | "disable" | "import" | "refresh" | "repair" | "import-decision";

export type PermissionActionVariables = { serverId: string; decision?: "accepted" | "declined" };

export const permissionAction = (api: Api, action: PermissionActionName, input: PermissionActionVariables) =>
  api.post<ServerPermissionView | { operation: PermissionOperationView }>(
    `/api/tenants/servers/${input.serverId}/permissions/${action}`,
    input.decision ? { decision: input.decision } : {},
  );

export function permissionActionMutationOptions(api: Api, queryClient: QueryClient, action: PermissionActionName) {
  return mutationOptions({
    meta: { silentError: true },
    mutationFn: (input: PermissionActionVariables) => permissionAction(api, action, input),
    onSuccess: (_data, input) =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.permissions.detail(input.serverId) }),
        invalidatePublicationState(queryClient, input.serverId),
      ]),
  });
}

export function usePermissionAction(
  action: PermissionActionName,
  config?: MutationConfig<typeof permissionAction, PermissionActionVariables>,
) {
  const api = useApi();
  const queryClient = useQueryClient();
  const options = permissionActionMutationOptions(api, queryClient, action);
  const { onSuccess, ...rest } = config ?? {};
  return useMutation({ ...options, onSuccess: andThen(options.onSuccess, onSuccess), ...rest });
}

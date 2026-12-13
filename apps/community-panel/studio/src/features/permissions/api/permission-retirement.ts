"use client";

import { useMutation, mutationOptions, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useApi, type Api } from "@/lib/api-client";
import { type MutationConfig, andThen } from "@/lib/react-query";
import type { ServerPermissionView } from "@apeyron-engineering/shared-types";
import { queryKeys } from "@/lib/query-keys";
import { invalidatePublicationState } from "@/lib/server-publication-state";

export type PermissionRetirementImpactVariables = { serverId: string; roleId: string };

export interface PermissionRetirementImpact {
  role: { id: string; displayName: string };
  players: number;
  childRoles: Array<{ id: string; displayName: string }>;
  tracks: Array<{ id: string; displayName: string }>;
  isDefault: boolean;
}

export const getPermissionRetirementImpact = (api: Api, input: PermissionRetirementImpactVariables) =>
  api.get<PermissionRetirementImpact>(
    `/api/tenants/servers/${input.serverId}/permissions/roles/${encodeURIComponent(input.roleId)}/retirement-impact`,
  );

/** A read the dialog fires on demand and awaits, so it is a mutation, not a cached query. */
export function usePermissionRetirementImpact(config?: MutationConfig<typeof getPermissionRetirementImpact>) {
  const api = useApi();
  return useMutation({
    meta: { silentError: true },
    ...config,
    mutationFn: (input: PermissionRetirementImpactVariables) => getPermissionRetirementImpact(api, input),
  });
}

export type RetirePermissionRoleVariables = {
  serverId: string;
  roleId: string;
  expectedLockVersion: number;
  replacementRoleId: string | null;
  remove: boolean;
};

export const retirePermissionRole = (api: Api, input: RetirePermissionRoleVariables) =>
  api.post<ServerPermissionView>(
    `/api/tenants/servers/${input.serverId}/permissions/roles/${encodeURIComponent(input.roleId)}/retire`,
    {
      expectedLockVersion: input.expectedLockVersion,
      replacementRoleId: input.replacementRoleId,
      remove: input.remove,
    },
  );

export function retirePermissionRoleMutationOptions(api: Api, queryClient: QueryClient) {
  return mutationOptions({
    meta: { silentError: true },
    mutationFn: (input: RetirePermissionRoleVariables) => retirePermissionRole(api, input),
    onSuccess: (data, input) => {
      queryClient.setQueryData(queryKeys.permissions.detail(input.serverId), data);
      return invalidatePublicationState(queryClient, input.serverId);
    },
  });
}

export function useRetirePermissionRole(config?: MutationConfig<typeof retirePermissionRole>) {
  const api = useApi();
  const queryClient = useQueryClient();
  const options = retirePermissionRoleMutationOptions(api, queryClient);
  const { onSuccess, ...rest } = config ?? {};
  return useMutation({ ...options, onSuccess: andThen(options.onSuccess, onSuccess), ...rest });
}

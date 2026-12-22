"use client";

import { queryOptions, useQuery } from "@tanstack/react-query";
import type { ExtensionInstallationView } from "@apeyron-engineering/shared-types/extensions";
import { useApi, type Api } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import type { QueryConfig } from "@/lib/react-query";
import { useWorkspaceScope } from "@/lib/workspace-scope";
import { serverExtensionsPath } from "@/lib/server-extensions-path";

export const getExtensionInstallation = (api: Api, serverId: string, signal?: AbortSignal) =>
  api.get<ExtensionInstallationView>(`${serverExtensionsPath(serverId)}/installation`, { signal });

export const extensionInstallationQueryOptions = (api: Api, tenantId: string | null, serverId: string) =>
  queryOptions({
    queryKey: queryKeys.extensions.installation(tenantId, serverId),
    queryFn: ({ signal }) => getExtensionInstallation(api, serverId, signal),
    refetchInterval: 15000,
  });

/** The server's extension installation: what it runs, and whether the selection waits for a restart. */
export function useExtensionInstallation(
  serverId: string,
  config?: QueryConfig<typeof extensionInstallationQueryOptions>,
) {
  const api = useApi();
  const scope = useWorkspaceScope();
  return useQuery({ ...extensionInstallationQueryOptions(api, scope.tenantId, serverId), ...config });
}

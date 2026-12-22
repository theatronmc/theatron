"use client";

import { useQuery } from "@tanstack/react-query";
import type { FlowPageExtensionCatalog, FlowPageExtensionCatalogItem } from "@apeyron-engineering/shared-types";
import { queryKeys } from "@/lib/query-keys";
import { useApi } from "@/lib/api-client";
import { useWorkspaceScope } from "@/lib/workspace-scope";
import { useExtensionInstallation } from "@/api/extension-installation";

export function useFlowPageExtensionCatalog(serverId: string | undefined, enabled: boolean) {
  const api = useApi();
  const scope = useWorkspaceScope();
  const installation = useExtensionInstallation(serverId ?? "", { enabled: Boolean(serverId) && enabled });
  const desiredDigest = installation.data?.desired?.lockDigest;
  const reportedAt = installation.data?.local.reportedAt;
  const catalog = useQuery({
    queryKey: queryKeys.extensions.flowPageCatalog(scope.tenantId, serverId, desiredDigest, reportedAt),
    enabled: Boolean(serverId) && enabled && (installation.isSuccess || installation.isError),
    retry: false,
    queryFn: async ({ signal }) => {
      if (!serverId) throw new Error("A server is required to load the extension catalog");
      const endpoint = `/api/tenants/authoring/servers/${encodeURIComponent(serverId)}/flow-page-extension-catalog`;
      const first = await api.get<FlowPageExtensionCatalog>(endpoint, { signal });
      const entries: FlowPageExtensionCatalogItem[] = [...first.entries];
      let cursor = first.nextCursor;
      while (cursor) {
        const query = new URLSearchParams({ cursor, expectedLockDigest: first.lockDigest });
        const next = await api.get<FlowPageExtensionCatalog>(`${endpoint}?${query}`, { signal });
        if (next.nextCursor && next.nextCursor <= cursor) throw new Error("Extension catalog cursor did not advance");
        entries.push(...next.entries);
        cursor = next.nextCursor;
      }
      return entries;
    },
  });
  return {
    data: catalog.data,
    isPending: catalog.isPending,
    isError: catalog.isError,
    refetch: catalog.refetch,
    unavailable: installation.data?.local.extensions.filter((row) => row.state !== "active") ?? [],
  };
}

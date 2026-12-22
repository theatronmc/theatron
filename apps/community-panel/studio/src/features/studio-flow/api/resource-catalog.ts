"use client";

import { queryOptions, useQuery, useQueries } from "@tanstack/react-query";
import type { ExtensionResourceCatalog, ExtensionResourceNames } from "@apeyron-engineering/shared-types/extensions";
import { useApi, type Api } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import type { QueryConfig } from "@/lib/react-query";
import { useWorkspaceScope } from "@/lib/workspace-scope";

export const getResourceCatalog = (
  api: Api,
  serverId: string,
  kind: string,
  term: string,
  cursor: string | null,
  signal?: AbortSignal,
) => {
  const params = new URLSearchParams({ search: term });
  if (cursor) params.set("cursor", cursor);
  return api.get<ExtensionResourceCatalog>(
    `/api/tenants/servers/${serverId}/extensions/resources/${encodeURIComponent(kind)}?${params}`,
    { signal },
  );
};

export const resourceCatalogQueryOptions = (
  api: Api,
  tenantId: string | null,
  serverId: string,
  kind: string,
  term: string,
  cursor: string | null,
) =>
  queryOptions({
    queryKey: queryKeys.extensions.resourceCatalog(tenantId, serverId, kind, term, cursor),
    queryFn: ({ signal }) => getResourceCatalog(api, serverId, kind, term, cursor, signal),
    meta: { silentError: true },
    retry: false,
  });

export function useResourceCatalog(
  serverId: string,
  kind: string,
  term: string,
  cursor: string | null,
  config?: QueryConfig<typeof resourceCatalogQueryOptions>,
) {
  const api = useApi();
  const scope = useWorkspaceScope();
  return useQuery({ ...resourceCatalogQueryOptions(api, scope.tenantId, serverId, kind, term, cursor), ...config });
}

export type ResourceNameBatch = { kind: string; keys: string[] };

export const getResourceNames = (api: Api, serverId: string, { kind, keys }: ResourceNameBatch, signal?: AbortSignal) =>
  api.post<ExtensionResourceNames>(
    `/api/tenants/servers/${serverId}/extensions/resources/${encodeURIComponent(kind)}/names`,
    { keys },
    { signal },
  );

export const resourceNamesQueryOptions = (
  api: Api,
  tenantId: string | null,
  serverId: string,
  batch: ResourceNameBatch,
) =>
  queryOptions({
    queryKey: queryKeys.extensions.resourceNames(tenantId, serverId, batch.kind, batch.keys),
    queryFn: ({ signal }) => getResourceNames(api, serverId, { kind: batch.kind, keys: batch.keys }, signal),
    meta: { silentError: true },
    retry: false,
  });

export function useResourceNameBatches(serverId: string, batches: ResourceNameBatch[]) {
  const api = useApi();
  const scope = useWorkspaceScope();
  return useQueries({
    queries: batches.map((batch) => resourceNamesQueryOptions(api, scope.tenantId, serverId, batch)),
  });
}

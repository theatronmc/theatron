"use client";

import { queryOptions, useMutation, useQueries } from "@tanstack/react-query";
import type { AssetSummary } from "@apeyron-engineering/shared-types";
import { getAuthoringAssetContent } from "@/api/authoring-assets";
import { useApi, useApiRequest, type Api } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import type { MutationConfig } from "@/lib/react-query";
import { useWorkspaceScope } from "@/lib/workspace-scope";

export const authoringAssetJsonQueryOptions = (
  request: ReturnType<typeof useApiRequest>,
  tenantId: string | null,
  hash: string,
) =>
  queryOptions({
    queryKey: queryKeys.authoringAsset.json(tenantId, hash),
    queryFn: async ({ signal }): Promise<unknown> => (await getAuthoringAssetContent(request, hash, signal)).json(),
    enabled: !!hash,
    staleTime: Infinity,
  });

/** Returns available, parsed model files in input order. */
export function useAuthoringAssetJsons(hashes: readonly string[]): unknown[] {
  const request = useApiRequest();
  const scope = useWorkspaceScope();
  return useQueries({
    queries: hashes.map((hash) => authoringAssetJsonQueryOptions(request, scope.tenantId, hash)),
    combine: (results) => results.flatMap((result) => (result.data === undefined ? [] : [result.data])),
  });
}

export const uploadAuthoringAsset = (api: Api, file: Blob | File) => {
  const body = new FormData();
  body.append("file", file, file instanceof File ? file.name : "texture.png");
  return api.post<AssetSummary>("/api/tenants/authoring/assets", body);
};

/** Uploads a content-addressed authoring asset that the pack worker can resolve by hash. */
export function useUploadAuthoringAsset(config?: MutationConfig<typeof uploadAuthoringAsset>) {
  const api = useApi();
  return useMutation({
    meta: { silentError: true },
    ...config,
    mutationFn: (file: Blob | File) => uploadAuthoringAsset(api, file),
  });
}

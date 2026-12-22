"use client";

import { queryOptions, useMutation, useQueries, useQuery } from "@tanstack/react-query";
import { useApi, useApiRequest, type Api } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import type { MutationConfig, QueryConfig } from "@/lib/react-query";
import { useWorkspaceScope } from "@/lib/workspace-scope";

type ApiRequest = ReturnType<typeof useApiRequest>;

/** The raw response of one tenant asset's bytes; the caller decides how to read the body. */
export const getAuthoringAssetContent = (request: ApiRequest, hash: string | null | undefined, signal?: AbortSignal) =>
  request(`/api/tenants/authoring/assets/${hash}/content`, { signal });

export const authoringAssetContentQueryOptions = (
  request: ApiRequest,
  tenantId: string | null,
  hash: string | null | undefined,
) =>
  queryOptions({
    queryKey: queryKeys.authoringAsset.content(tenantId, hash),
    queryFn: async ({ signal }) => (await getAuthoringAssetContent(request, hash, signal)).blob(),
    enabled: !!hash,
    staleTime: Infinity,
  });

export function useAuthoringAssetContent(
  hash: string | null | undefined,
  config?: QueryConfig<typeof authoringAssetContentQueryOptions>,
) {
  const request = useApiRequest();
  const scope = useWorkspaceScope();
  return useQuery({ ...authoringAssetContentQueryOptions(request, scope.tenantId, hash), ...config });
}

export function useAuthoringAssetContents(
  hashes: readonly string[],
  config?: QueryConfig<typeof authoringAssetContentQueryOptions>,
) {
  const request = useApiRequest();
  const scope = useWorkspaceScope();
  return useQueries({
    queries: hashes.map((hash) => ({
      ...authoringAssetContentQueryOptions(request, scope.tenantId, hash),
      ...config,
    })),
  });
}

interface UploadedAsset {
  url: string;
  key: string;
  sha256: string;
  contentType: string;
  size: number;
}

/** @public */
export const uploadAsset = (api: Api, file: Blob | File) => {
  const body = new FormData();
  // The filename is ignored by the engine (the extension is derived from the sniffed
  // bytes) but a `File` part is what makes this a file part at all.
  body.append("file", file, file instanceof File ? file.name : "upload");
  return api.post<UploadedAsset>("/api/tenants/uploads", body);
};

/**
 * The browser sets the multipart boundary for the FormData body.
 *
 * @public
 */
export function useUploadAsset(config?: MutationConfig<typeof uploadAsset>) {
  const api = useApi();
  return useMutation({
    ...config,
    mutationFn: (file: Blob | File) => uploadAsset(api, file),
  });
}

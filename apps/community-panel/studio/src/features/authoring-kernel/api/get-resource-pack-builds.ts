"use client";

import { queryOptions, useQuery } from "@tanstack/react-query";
import type { ResourcePackBedrockOutcome } from "@apeyron-engineering/shared-types";
import { useApi, type Api } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import type { QueryConfig } from "@/lib/react-query";

export interface ResourcePackBuildView {
  id: string;
  status: "pending" | "running" | "succeeded" | "failed" | "superseded";
  exactTarget: string;
  presentationInputHash: string;
  attemptCount: number;
  maxAttempts: number;
  failureCode: string | null;
  diagnostics: Array<{ code: string; path: string; message: string; owner?: string }>;
  createdAt: string;
  updatedAt: string;
  artifact: { url: string; sha256: string; minecraftSha1: string; sizeBytes: number } | null;
  /** Null for servers without Bedrock Support. */
  bedrock: ResourcePackBedrockOutcome | null;
}

export const getResourcePackBuilds = (api: Api, serverId: string | undefined) =>
  api.get<ResourcePackBuildView[]>(`/api/tenants/servers/${serverId}/resource-pack-builds`);

export const resourcePackBuildsQueryOptions = (api: Api, serverId: string | undefined) =>
  queryOptions({
    queryKey: queryKeys.resourcePackBuilds.detail(serverId ?? ""),
    queryFn: () => getResourcePackBuilds(api, serverId),
    enabled: !!serverId,
    refetchInterval: (query) =>
      query.state.data?.some((build) => build.status === "pending" || build.status === "running") ? 5_000 : false,
  });

export function useResourcePackBuilds(
  serverId: string | undefined,
  config?: QueryConfig<typeof resourcePackBuildsQueryOptions>,
) {
  const api = useApi();
  return useQuery({ ...resourcePackBuildsQueryOptions(api, serverId), ...config });
}

/** Returns the most recent successful build, even while a newer build runs. */
export function useLatestResourcePackBuild(serverId: string | undefined): ResourcePackBuildView | undefined {
  return useResourcePackBuilds(serverId).data?.find((build) => build.status === "succeeded");
}

"use client";

import { queryOptions, useQuery } from "@tanstack/react-query";
import type { GestureClipAvailability } from "@apeyron-engineering/shared-types";
import { useApi, type Api } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { useAuth } from "@/lib/auth";
import { useWorkspaceScope } from "@/lib/workspace-scope";

export const getGestureClips = (api: Api) =>
  api.get<GestureClipAvailability[]>("/api/tenants/authoring/gesture-clips");

export const gestureClipsQueryOptions = (api: Api, userId: string | undefined, mode: string, tenantId: string | null) =>
  queryOptions({
    queryKey: queryKeys.gestureClips.detail(userId, mode, tenantId),
    queryFn: () => getGestureClips(api),
  });

export function useGestureClips() {
  const api = useApi();
  const { user, status } = useAuth();
  const { mode, tenantId } = useWorkspaceScope();
  return useQuery({
    ...gestureClipsQueryOptions(api, user?.id, mode, tenantId),
    enabled: status === "authenticated" && !!tenantId && !!user,
  });
}

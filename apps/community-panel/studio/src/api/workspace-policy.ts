"use client";

import { z } from "zod";
import { queryOptions, useQuery } from "@tanstack/react-query";
import type { WorkspacePolicy } from "@apeyron-engineering/shared-types";
import { useApi, type Api } from "@/lib/api-client";
import { useAuth } from "@/lib/auth";
import { queryKeys } from "@/lib/query-keys";
import { useWorkspaceScope } from "@/lib/workspace-scope";

const capacity = z.number().int().nonnegative().nullable();
const workspacePolicy = z.object({
  workspaceId: z.string(),
  source: z.enum(["hosted", "local"]),
  revision: z.string().min(1),
  values: z.object({
    "servers.max": capacity,
    "collaborators.max": capacity,
    "resource-pack.max-bytes": z.number().int().nonnegative(),
    "flow.node-tier": z.enum(["core", "advanced"]),
    "gesture.npc": z.boolean(),
    "gesture.player-emotes": z.boolean(),
    "npc.advanced-triggers": z.boolean(),
  }),
});

export function workspacePolicyOptions(api: Api, userId: string | undefined, mode: string, tenantId: string | null) {
  return queryOptions({
    queryKey: queryKeys.workspacePolicy.detail(userId, mode, tenantId),
    staleTime: 30_000,
    refetchOnWindowFocus: "always",
    meta: { silentError: true },
    queryFn: async () => {
      const policy: WorkspacePolicy = workspacePolicy.parse(
        await api.get(`/api/tenants/workspaces/${tenantId}/policy`),
      );
      if (policy.workspaceId !== tenantId) {
        throw new Error("Invalid workspace policy");
      }
      return policy;
    },
  });
}

function policyState(active: boolean, query: { isError: boolean; isPending: boolean }) {
  if (!active || query.isError) return "unavailable";
  return query.isPending ? "pending" : "ready";
}

export function useWorkspacePolicy(enabled = true) {
  const { user, status } = useAuth();
  const { mode, tenantId } = useWorkspaceScope();
  const api = useApi();
  const active = enabled && status === "authenticated" && !!tenantId && !!user;
  const query = useQuery({ ...workspacePolicyOptions(api, user?.id, mode, tenantId), enabled: active });
  const state = policyState(active, query);
  const policy = state === "ready" ? query.data : undefined;
  return { state, values: policy?.values, revision: policy?.revision } as const;
}

export function useServerCapacity(total: number | undefined, enabled = true) {
  const { state, values } = useWorkspacePolicy(enabled);
  if (!enabled) return "available";
  if (state !== "ready") return state;
  if (total === undefined) return "unavailable";
  const limit = values?.["servers.max"];
  if (limit === null) return "unlimited";
  if (typeof limit !== "number") return "unavailable";
  return total >= limit ? "exhausted" : "available";
}

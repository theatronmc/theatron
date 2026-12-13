import type { ServerCompositionSummary } from "@apeyron-engineering/shared-types";
import type { Api } from "@/lib/api-client";

const compositionPath = (serverId: string | undefined) =>
  `/api/tenants/authoring/servers/${serverId}/composition`;

export const getServerComposition = (api: Api, serverId: string | undefined, signal?: AbortSignal) =>
  api.get<ServerCompositionSummary | null>(compositionPath(serverId), signal ? { signal } : undefined);

export const ensureServerComposition = (api: Api, serverId: string) =>
  api.post<ServerCompositionSummary>(compositionPath(serverId));

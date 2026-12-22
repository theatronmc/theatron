"use client";

import { queryOptions, useQuery } from "@tanstack/react-query";
import type {
  ConversationAuthoringContextProjection,
  ConversationAuthoringProjection,
} from "@apeyron-engineering/shared-types";
import { useApi, type Api } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import type { QueryConfig } from "@/lib/react-query";

export const getConversationAuthoringContext = (api: Api, compositionId: string | undefined, worldKey: string) =>
  api.get<ConversationAuthoringContextProjection>(
    `/api/tenants/authoring/compositions/${compositionId}/conversation-context?worldKey=${encodeURIComponent(worldKey)}`,
  );

export const conversationAuthoringContextQueryOptions = (
  api: Api,
  compositionId: string | undefined,
  worldKey: string,
) =>
  queryOptions({
    meta: { silentError: true },
    queryKey: queryKeys.composition.focused.conversationContext(compositionId ?? "", worldKey),
    queryFn: () => getConversationAuthoringContext(api, compositionId, worldKey),
    enabled: !!compositionId,
  });

export function useConversationAuthoringContext(
  compositionId: string | undefined,
  worldKey: string,
  config?: QueryConfig<typeof conversationAuthoringContextQueryOptions>,
) {
  const api = useApi();
  return useQuery({ ...conversationAuthoringContextQueryOptions(api, compositionId, worldKey), ...config });
}

export const getConversationAuthoringProjection = (
  api: Api,
  compositionId: string | undefined,
  conversationId: string,
) =>
  api.get<ConversationAuthoringProjection>(
    `/api/tenants/authoring/compositions/${compositionId}/conversations/${encodeURIComponent(conversationId)}`,
  );

export const conversationAuthoringQueryOptions = (
  api: Api,
  compositionId: string | undefined,
  conversationId: string,
) =>
  queryOptions({
    meta: { silentError: true },
    queryKey: queryKeys.composition.focused.conversation(compositionId ?? "", conversationId),
    queryFn: () => getConversationAuthoringProjection(api, compositionId, conversationId),
    enabled: !!compositionId && !!conversationId,
  });

export function useConversationAuthoringProjection(
  compositionId: string | undefined,
  conversationId: string,
  config?: QueryConfig<typeof conversationAuthoringQueryOptions>,
) {
  const api = useApi();
  return useQuery({ ...conversationAuthoringQueryOptions(api, compositionId, conversationId), ...config });
}

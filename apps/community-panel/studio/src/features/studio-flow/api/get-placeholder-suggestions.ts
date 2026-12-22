"use client";

import { infiniteQueryOptions, useInfiniteQuery } from "@tanstack/react-query";
import type { PlaceholderSuggestionsView } from "@apeyron-engineering/shared-types";
import { useApi, type Api } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import type { QueryConfig } from "@/lib/react-query";

const POLL_MILLIS = 400;
const DEADLINE_MILLIS = 5_000;

export type PlaceholderSuggestionsInput = {
  serverId: string;
  liveConnectionToken: string;
  requestId: string;
  search: string;
};

/** Poll while the engine is waiting for the plugin to supply suggestions. */
export const getPlaceholderSuggestionsPage = async (
  api: Api,
  input: Omit<PlaceholderSuggestionsInput, "liveConnectionToken">,
  cursor: string | null,
) => {
  const deadline = Date.now() + DEADLINE_MILLIS;
  const params = new URLSearchParams({ requestId: input.requestId });
  if (input.search) params.set("search", input.search);
  if (cursor) params.set("cursor", cursor);
  do {
    const view = await api.get<PlaceholderSuggestionsView>(
      `/api/tenants/server-links/${input.serverId}/placeholder-suggestions?${params}`,
    );
    if (cursor && view.status === "unavailable") {
      throw new Error("placeholder continuation unavailable");
    }
    if (view.status !== "pending") return view;
    await new Promise((resolve) => setTimeout(resolve, POLL_MILLIS));
  } while (Date.now() < deadline);
  return { status: "unavailable" } as const;
};

export const placeholderSuggestionsQueryOptions = (api: Api, input: PlaceholderSuggestionsInput) =>
  infiniteQueryOptions({
    queryKey: queryKeys.placeholderSuggestions.page(
      input.serverId,
      input.liveConnectionToken,
      input.requestId,
      input.search,
    ),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) =>
      getPlaceholderSuggestionsPage(
        api,
        { serverId: input.serverId, requestId: input.requestId, search: input.search },
        pageParam,
      ),
    getNextPageParam: (page) => (page.status === "ready" ? (page.nextCursor ?? undefined) : undefined),
    meta: { silentError: true },
    retry: false,
  });

export function usePlaceholderSuggestions(
  input: PlaceholderSuggestionsInput,
  config?: QueryConfig<typeof placeholderSuggestionsQueryOptions>,
) {
  const api = useApi();
  return useInfiniteQuery({ ...placeholderSuggestionsQueryOptions(api, input), ...config });
}

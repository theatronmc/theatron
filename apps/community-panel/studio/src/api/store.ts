"use client";

import {
  infiniteQueryOptions,
  keepPreviousData,
  queryOptions,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  STORE_FAILURES,
  storeShelfSearch,
  type ProductKind,
  type StoreFailure,
  StoreProductPage,
  StoreShelfQuery,
  StoreStatus,
  type StoreLinkCompletion,
  type StoreLinkView,
  type StoreUnlinkResult,
} from "@apeyron-engineering/store-contract";
import { useApi, type Api } from "@/lib/api-client";
import { ApiError } from "@/lib/api-transport";
import { queryKeys } from "@/lib/query-keys";
import { useWorkspaceScope } from "@/lib/workspace-scope";

/** How many products a page of the shelf holds. */
export const STORE_PAGE_SIZE = 24;

export const getStoreStatus = (api: Api) => api.get<StoreStatus>("/api/tenants/store/status");
export const getStoreProducts = (api: Api, query: StoreShelfQuery) =>
  api.get<StoreProductPage>(`/api/tenants/store/products${storeShelfSearch(query)}`);
export const getStoreKinds = (api: Api) => api.get<ProductKind[]>("/api/tenants/store/kinds");

/**
 * Why the engine could not read its store, by the code it reports. Anything else (a bad query, a
 * lost session) is not the store's.
 */
export function storeFailure(error: unknown): StoreFailure | null {
  if (!(error instanceof ApiError)) return null;
  const code = (error.details as { error?: { code?: string } } | null)?.error?.code;
  return STORE_FAILURES.find((failure) => failure === code) ?? null;
}

/** Whether this engine has a store. A distribution binds it at boot, so one answer lasts the session. */
export function useStoreStatus() {
  const api = useApi();
  const { tenantId } = useWorkspaceScope();
  return useQuery(
    queryOptions({
      queryKey: queryKeys.store.status(tenantId),
      queryFn: () => getStoreStatus(api),
      enabled: Boolean(tenantId),
      staleTime: Infinity,
    }),
  );
}

/**
 * The shelf, page by page. A filter change keeps the products already on screen (the caller dims
 * them) instead of blanking the grid.
 */
export function useStoreShelf(query: Omit<StoreShelfQuery, "offset">) {
  const api = useApi();
  const { tenantId } = useWorkspaceScope();
  const shelf = { ...query, limit: query.limit ?? STORE_PAGE_SIZE };
  return useInfiniteQuery(
    infiniteQueryOptions({
      queryKey: queryKeys.store.shelf(tenantId, shelf),
      queryFn: ({ pageParam }) => getStoreProducts(api, { ...shelf, offset: pageParam }),
      initialPageParam: 0,
      getNextPageParam: (last, pages) => {
        const loaded = pages.reduce((sum, page) => sum + page.items.length, 0);
        // An empty page ends the shelf whatever the total says, so it never loops.
        return last.items.length && loaded < last.total ? loaded : undefined;
      },
      placeholderData: keepPreviousData,
    }),
  );
}

/** The kinds on sale now: the shelf's type filter. */
export function useStoreKinds() {
  const api = useApi();
  const { tenantId } = useWorkspaceScope();
  return useQuery(queryOptions({ queryKey: queryKeys.store.kinds(tenantId), queryFn: () => getStoreKinds(api) }));
}

const LINK = "/api/tenants/store/link";

/** The workspace's link to its store. The engine keeps the credential; Studio sees only this. */
export function useStoreLink() {
  const api = useApi();
  const { tenantId } = useWorkspaceScope();
  return useQuery(
    queryOptions({
      queryKey: queryKeys.store.link(tenantId),
      queryFn: () => api.get<StoreLinkView>(LINK),
      enabled: Boolean(tenantId),
      meta: { silentError: true },
    }),
  );
}

/**
 * Starting, finishing, checking and disconnecting a link. Each answer replaces the cached state,
 * so the header never shows a stale one. Starting sends no address: the engine knows Studio's
 * origin. Finishing sends only what the store's return address carried: the link's id and code.
 */
export function useStoreLinkActions() {
  const api = useApi();
  const client = useQueryClient();
  const { tenantId } = useWorkspaceScope();
  const key = queryKeys.store.link(tenantId);
  const settle = (next: StoreLinkView) => client.setQueryData(key, next);
  return {
    start: useMutation({ meta: { silentError: true }, mutationFn: () => api.post<StoreLinkView>(LINK), onSuccess: settle }),
    complete: useMutation({
      meta: { silentError: true },
      mutationFn: (returned: StoreLinkCompletion) => api.post<StoreLinkView>(`${LINK}/complete`, returned),
      onSuccess: settle,
    }),
    check: useMutation({
      meta: { silentError: true },
      mutationFn: () => api.post<StoreLinkView>(`${LINK}/check`),
      onSuccess: settle,
    }),
    disconnect: useMutation({
      meta: { silentError: true },
      mutationFn: () => api.delete<StoreUnlinkResult>(LINK),
      onSuccess: () => settle({ state: "unlinked" }),
    }),
  };
}

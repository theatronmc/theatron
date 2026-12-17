"use client";

import { infiniteQueryOptions, keepPreviousData, queryOptions, useInfiniteQuery, useQuery } from "@tanstack/react-query";
import type {
  OwnedProduct,
  ProductKind,
  StoreProductPage,
  StoreShelfQuery,
  StoreStatus,
} from "@apeyron-engineering/store-contract";
import { useApi, type Api } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { useWorkspaceScope } from "@/lib/workspace-scope";

/** How many products a page of the shelf holds. */
export const STORE_PAGE_SIZE = 24;

/** The query string the engine reads: arrays travel as CSV, empty values stay out. */
export function storeShelfSearch(query: StoreShelfQuery): string {
  const values: Record<string, string | number | boolean | undefined> = {
    kinds: query.kinds?.join(","),
    search: query.search?.trim(),
    minPrice: query.minPrice,
    maxPrice: query.maxPrice,
    currencies: query.currencies?.join(","),
    availability: query.availability,
    hideOwned: query.hideOwned || undefined,
    priceIds: query.priceIds?.join(","),
    sort: query.sort,
    currency: query.currency,
    limit: query.limit,
    offset: query.offset,
  };
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined && value !== "") search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : "";
}

export const getStoreStatus = (api: Api) => api.get<StoreStatus>("/api/tenants/store/status");
export const getStoreProducts = (api: Api, query: StoreShelfQuery) =>
  api.get<StoreProductPage>(`/api/tenants/store/products${storeShelfSearch(query)}`);
export const getStoreKinds = (api: Api) => api.get<ProductKind[]>("/api/tenants/store/kinds");
export const getOwnedProducts = (api: Api) => api.get<OwnedProduct[]>("/api/tenants/store/owned");

/** Whether this engine has a store. A distribution binds it at boot, so one answer lasts the session. */
export function useStoreStatus() {
  const api = useApi();
  const { tenantId } = useWorkspaceScope();
  return useQuery(
    queryOptions({
      queryKey: queryKeys.store.status(tenantId),
      queryFn: () => getStoreStatus(api),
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

/** The store content the workspace holds, bought or in a bundle. */
export function useOwnedProducts() {
  const api = useApi();
  const { tenantId } = useWorkspaceScope();
  return useQuery(queryOptions({ queryKey: queryKeys.store.owned(tenantId), queryFn: () => getOwnedProducts(api) }));
}

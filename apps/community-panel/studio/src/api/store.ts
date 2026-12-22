"use client";

import {
  infiniteQueryOptions,
  keepPreviousData,
  queryOptions,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import type { StoreProductPage, StoreShelfQuery, StoreStatus } from "@apeyron-engineering/store-contract";
import {
  STORE_FAILURES,
  storeShelfSearch,
  type ProductKind,
  type StoreFailure,
  type CheckoutSessionRequest,
  type CheckoutSessionResponse,
  type Order,
  type StoreErrorCode,
  type StoreInstallResult,
  type StoreLibrary,
  type StoreLinkCompletion,
  type StoreLinkView,
  type StoreUnlinkResult,
} from "@apeyron-engineering/store-contract";
import { STORE_ERROR_CODES } from "@apeyron-engineering/store-contract/schemas";
import { useApi, type Api } from "@/lib/api-client";
import { ApiError } from "@/lib/api-transport";
import { queryKeys } from "@/lib/query-keys";
import { useWorkspaceScope } from "@/lib/workspace-scope";

export const STORE_PAGE_SIZE = 24;

export const getStoreStatus = (api: Api) => api.get<StoreStatus>("/api/tenants/store/status");
export const getStoreProducts = (api: Api, query: StoreShelfQuery) =>
  api.get<StoreProductPage>(`/api/tenants/store/products${storeShelfSearch(query)}`);
export const getStoreKinds = (api: Api) => api.get<ProductKind[]>("/api/tenants/store/kinds");

export function errorCode(error: unknown): string | null {
  if (!(error instanceof ApiError)) return null;
  const code = (error.details as { error?: { code?: unknown } } | null)?.error?.code;
  return typeof code === "string" ? code : null;
}

export function storeFailure(error: unknown): StoreFailure | null {
  const code = errorCode(error);
  return STORE_FAILURES.find((failure) => failure === code) ?? null;
}

export function storeRefusal(error: unknown): StoreErrorCode | null {
  const code = errorCode(error);
  return STORE_ERROR_CODES.find((known) => known === code) ?? null;
}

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
        return last.items.length && loaded < last.total ? loaded : undefined;
      },
      placeholderData: keepPreviousData,
    }),
  );
}

export function useStoreKinds() {
  const api = useApi();
  const { tenantId } = useWorkspaceScope();
  return useQuery(queryOptions({ queryKey: queryKeys.store.kinds(tenantId), queryFn: () => getStoreKinds(api) }));
}

const LINK = "/api/tenants/store/link";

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
 * A check that resolves after Cancel request, Start again or Connect would put back the state they
 * replaced, and an older check's answer would overwrite a newer one's. A check takes a ticket when
 * it starts and its answer counts only if no link write started since and no later check's answer
 * was written.
 */
const linkOrder = new WeakMap<QueryClient, { writes: number; checks: number; written: number }>();

export interface LinkCheckTicket {
  writes: number;
  check: number;
}

export function useStoreLinkActions() {
  const api = useApi();
  const client = useQueryClient();
  const { tenantId } = useWorkspaceScope();
  const key = queryKeys.store.link(tenantId);
  const settle = (next: StoreLinkView) => {
    client.setQueryData(key, next);
    void client.invalidateQueries({ queryKey: queryKeys.store.library(tenantId) });
  };
  const order = () => {
    const known = linkOrder.get(client) ?? { writes: 0, checks: 0, written: 0 };
    linkOrder.set(client, known);
    return known;
  };
  const write = () => {
    order().writes += 1;
  };
  const ticket = (): LinkCheckTicket => ({ writes: order().writes, check: ++order().checks });
  const settleChecked = (next: StoreLinkView, since: LinkCheckTicket) => {
    const known = order();
    if (since.writes !== known.writes || since.check < known.written) return;
    known.written = since.check;
    settle(next);
  };
  const check = () => api.post<StoreLinkView>(`${LINK}/check`);
  return {
    start: useMutation({
      meta: { silentError: true },
      onMutate: write,
      mutationFn: () => api.post<StoreLinkView>(LINK),
      onSuccess: settle,
    }),
    complete: useMutation({
      meta: { silentError: true },
      onMutate: write,
      mutationFn: (returned: StoreLinkCompletion) => api.post<StoreLinkView>(`${LINK}/complete`, returned),
      onSuccess: settle,
    }),
    check: useMutation({
      meta: { silentError: true },
      onMutate: ticket,
      mutationFn: check,
      onSuccess: (next, _none, since) => settleChecked(next, since),
    }),
    poll: useMutation({ meta: { silentError: true }, mutationKey: ["store", "link", "poll"], mutationFn: check }),
    disconnect: useMutation({
      meta: { silentError: true },
      onMutate: write,
      mutationFn: () => api.delete<StoreUnlinkResult>(LINK),
      onSuccess: () => settle({ state: "unlinked" }),
    }),
    ticket,
    settleChecked,
  };
}

const CHECKOUT = "/api/tenants/store/checkout";

export function useStoreCheckout() {
  const api = useApi();
  return useMutation({
    meta: { silentError: true },
    mutationFn: (request: CheckoutSessionRequest) => api.post<CheckoutSessionResponse>(CHECKOUT, request),
  });
}

export const STORE_ORDER_POLL_MS = 3000;

export function useStoreOrder(sessionId: string) {
  const api = useApi();
  const { tenantId } = useWorkspaceScope();
  return useQuery(
    queryOptions({
      queryKey: queryKeys.store.order(tenantId, sessionId),
      queryFn: () => api.get<Order>(`${CHECKOUT}/${encodeURIComponent(sessionId)}`),
      enabled: Boolean(tenantId && sessionId),
      meta: { silentError: true },
      retry: false,
      refetchInterval: (query) =>
        query.state.status !== "error" && query.state.data?.state === "pending" ? STORE_ORDER_POLL_MS : false,
    }),
  );
}

const INSTALLS = "/api/tenants/store/installs";

export function useStoreLibrary(enabled = true) {
  const api = useApi();
  const { tenantId } = useWorkspaceScope();
  return useQuery(
    queryOptions({
      queryKey: queryKeys.store.library(tenantId),
      queryFn: () => api.get<StoreLibrary>(INSTALLS),
      enabled: Boolean(tenantId) && enabled,
      meta: { silentError: true },
    }),
  );
}

export function useStoreInstall() {
  const api = useApi();
  const client = useQueryClient();
  const { tenantId } = useWorkspaceScope();
  return useMutation({
    meta: { silentError: true },
    mutationFn: () => api.post<StoreInstallResult>(INSTALLS),
    onSuccess: ({ library }) => client.setQueryData(queryKeys.store.library(tenantId), library),
  });
}

export function useStoreUpdate() {
  const api = useApi();
  const client = useQueryClient();
  const { tenantId } = useWorkspaceScope();
  return useMutation({
    meta: { silentError: true },
    mutationFn: (productId: string) =>
      api.post<StoreInstallResult>(`${INSTALLS}/${encodeURIComponent(productId)}/update`),
    onSuccess: ({ library }) => client.setQueryData(queryKeys.store.library(tenantId), library),
  });
}

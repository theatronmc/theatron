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
import {
  STORE_FAILURES,
  storeShelfSearch,
  type ProductKind,
  type StoreFailure,
  StoreProductPage,
  StoreShelfQuery,
  StoreStatus,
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

/** How many products a page of the shelf holds. */
export const STORE_PAGE_SIZE = 24;

export const getStoreStatus = (api: Api) => api.get<StoreStatus>("/api/tenants/store/status");
export const getStoreProducts = (api: Api, query: StoreShelfQuery) =>
  api.get<StoreProductPage>(`/api/tenants/store/products${storeShelfSearch(query)}`);
export const getStoreKinds = (api: Api) => api.get<ProductKind[]>("/api/tenants/store/kinds");

/** The code an engine refusal carries (`{ error: { code } }`), or null. */
export function errorCode(error: unknown): string | null {
  if (!(error instanceof ApiError)) return null;
  const code = (error.details as { error?: { code?: unknown } } | null)?.error?.code;
  return typeof code === "string" ? code : null;
}

/**
 * Why the engine could not read its store, by the code it reports. Anything else (a bad query, a
 * lost session) is not the store's.
 */
export function storeFailure(error: unknown): StoreFailure | null {
  const code = errorCode(error);
  return STORE_FAILURES.find((failure) => failure === code) ?? null;
}

/**
 * The store contract's code on a refusal the engine passed on (an off-sale product, an expired
 * session, a connection the store no longer accepts), or null for anything else.
 */
export function storeRefusal(error: unknown): StoreErrorCode | null {
  const code = errorCode(error);
  return STORE_ERROR_CODES.find((known) => known === code) ?? null;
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
 * Per query client: how many link writes started (start, finish, disconnect), how many checks
 * started, and the newest check whose answer was written. A check takes a ticket when it starts
 * and its answer counts only if no write started since and no later check's answer was written:
 * a check that resolves after Cancel request, Start again or Connect would otherwise put back the
 * state they replaced, and an older check's answer would overwrite a newer one's.
 */
const linkOrder = new WeakMap<QueryClient, { writes: number; checks: number; written: number }>();

/** When a check started, in the order of its query client's link writes and checks. */
export interface LinkCheckTicket {
  writes: number;
  check: number;
}

/**
 * Starting, finishing, checking and disconnecting a link. Each answer replaces the cached state,
 * so the header never shows a stale one; a check's answer only while no write started after it.
 * Starting sends no address: the engine knows Studio's origin. Finishing sends only what the
 * store's return address carried: the link's id and code.
 *
 * `poll` is the check a page runs by itself: a mutation of its own, so its failures are not the
 * header's to announce, and it writes nothing. Its caller takes a `ticket()` before the request,
 * decides, then `settleChecked` writes the answer under that ticket.
 */
export function useStoreLinkActions() {
  const api = useApi();
  const client = useQueryClient();
  const { tenantId } = useWorkspaceScope();
  const key = queryKeys.store.link(tenantId);
  const settle = (next: StoreLinkView) => {
    client.setQueryData(key, next);
    // What may be installed or updated follows the link.
    void client.invalidateQueries({ queryKey: queryKeys.store.library(tenantId) });
  };
  const order = () => {
    let known = linkOrder.get(client);
    if (!known) linkOrder.set(client, (known = { writes: 0, checks: 0, written: 0 }));
    return known;
  };
  const write = () => void order().writes++;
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

/**
 * Opens a checkout at the linked store. Studio sends product references, the shelf's price and
 * quantities only; the engine answers the store's checkout page, where the person pays.
 */
export function useStoreCheckout() {
  const api = useApi();
  return useMutation({
    meta: { silentError: true },
    mutationFn: (request: CheckoutSessionRequest) => api.post<CheckoutSessionResponse>(CHECKOUT, request),
  });
}

/** How often the return page asks again while the store waits for the payment's confirmation. */
export const STORE_ORDER_POLL_MS = 3000;

/** A checkout session's order, read again while it is pending. */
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
      // Until the store settles it; a refusal (expired, unknown) ends the wait too.
      refetchInterval: (query) =>
        query.state.status !== "error" && query.state.data?.state === "pending" ? STORE_ORDER_POLL_MS : false,
    }),
  );
}

const INSTALLS = "/api/tenants/store/installs";

/**
 * What the workspace owns from its store and what of it is installed. The engine answers from its
 * own record when the store can't be reached, so installed products still show as installed.
 */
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

/**
 * Installs everything the workspace owns and hasn't installed (administrators only). The engine
 * verifies each delivery before it installs it; the answer replaces the cached library.
 */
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

/**
 * Updates one installed product to the newest version the store offers (administrators only).
 * The engine checks the new version as it checks an install, and keeps the installed one if it
 * fails; the answer replaces the cached library.
 */
export function useStoreUpdate() {
  const api = useApi();
  const client = useQueryClient();
  const { tenantId } = useWorkspaceScope();
  return useMutation({
    meta: { silentError: true },
    mutationFn: (productId: string) => api.post<StoreInstallResult>(`${INSTALLS}/${encodeURIComponent(productId)}/update`),
    onSuccess: ({ library }) => client.setQueryData(queryKeys.store.library(tenantId), library),
  });
}

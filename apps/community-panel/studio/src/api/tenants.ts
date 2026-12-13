"use client";

import { queryOptions, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { TenantSummary } from "@apeyron-engineering/shared-types";
import { useApi, type Api } from "@/lib/api-client";
import { membersPath, toSearch, type QueryParams } from "@/lib/api-paths";
import type { TenantRole } from "@/lib/authorization";
import { queryKeys } from "@/lib/query-keys";
import type { QueryConfig } from "@/lib/react-query";

export interface TenantPage {
  items: TenantSummary[];
  total: number;
  limit: number;
  offset: number;
}

export interface PageQuery {
  limit?: number;
  offset?: number;
  /**
   * Filtered IN THE ENGINE (name/slug for tenants, email/name for members) — never by
   * slicing the page already on screen. A box that filtered locally would report the
   * unfiltered total next to it.
   */
  search?: string;
}

/**
 * `GET /api/tenants` as the platform directory reads it — the engine's `TenantDirectoryQueryDto`.
 * Sort and filters are refused (400) on a member's own listing, so only the directory sends them.
 */
export interface TenantDirectoryQuery extends PageQuery {
  sort?: "name" | "createdAt" | "plan" | "status";
  order?: "asc" | "desc";
  status?: "active" | "inactive";
  /** Plan slugs, comma-joined; a tenant with no plan row is `free`. */
  plan?: string;
}

export const getTenants = (api: Api, params?: TenantDirectoryQuery) =>
  api.get<TenantPage>(`/api/tenants${toSearch(params as QueryParams | undefined)}`);

export const tenantsQueryOptions = (api: Api, params?: TenantDirectoryQuery) =>
  queryOptions({
    queryKey: queryKeys.tenants.list(params),
    queryFn: () => getTenants(api, params),
  });

/**
 * For a platform operator, the whole directory; for everyone else, the tenants they belong
 * to. Paginated and searched SERVER-SIDE — the engine caps `limit` at 100.
 */
export function useTenants(
  params?: TenantDirectoryQuery,
  config?: QueryConfig<typeof tenantsQueryOptions>,
) {
  const api = useApi();
  return useQuery({ ...tenantsQueryOptions(api, params), ...config });
}

export interface MemberSummary {
  userId: string;
  email: string;
  name: string | null;
  role: TenantRole;
  active: boolean;
  createdAt: string;
}

/** A page of members, mirroring the engine's `MemberPage`. */
export interface MemberPage {
  items: MemberSummary[];
  total: number;
  limit: number;
  offset: number;
}

export type TenantMembersParams = PageQuery & { tenantId?: string };

export const getTenantMembers = (api: Api, params?: TenantMembersParams) => {
  const { tenantId, ...query } = params ?? {};
  return api.get<MemberPage>(membersPath(tenantId) + toSearch(query as QueryParams));
};

export const tenantMembersQueryOptions = (api: Api, params?: TenantMembersParams) =>
  queryOptions({
    queryKey: queryKeys.tenants.members(params),
    queryFn: () => getTenantMembers(api, params),
  });

/**
 * Members of the tenant in the CURRENT frame, or of the named tenant for a platform
 * operator. Answers a PAGE — `{items,total,limit,offset}` — so the screen can show a count
 * and compute a page count instead of guessing from a full page of rows.
 */
export function useTenantMembers(
  params?: TenantMembersParams,
  config?: QueryConfig<typeof tenantMembersQueryOptions>,
) {
  const api = useApi();
  return useQuery({ ...tenantMembersQueryOptions(api, params), ...config });
}

interface TenantPageLike {
  items: TenantSummary[];
  total: number;
}

const PAGE = 100;
/** A directory this deep means the name is not worth another round-trip; the banner says "this tenant". */
const MAX_PAGES = 10;

/** Reuse cached directory pages before fetching more. The engine has no tenant detail endpoint. */
export const getTenantName = async (
  api: Api,
  queryClient: QueryClient,
  tenantId: string | null,
): Promise<string | null> => {
  for (const [, page] of queryClient.getQueriesData<TenantPageLike>({ queryKey: queryKeys.tenants.lists() })) {
    const hit = page?.items?.find((tenant) => tenant.id === tenantId);
    if (hit) return hit.name;
  }
  for (let offset = 0; offset < PAGE * MAX_PAGES; offset += PAGE) {
    const page = await api.get<TenantPageLike>(`/api/tenants?limit=${PAGE}&offset=${offset}`);
    const hit = page.items.find((tenant) => tenant.id === tenantId);
    if (hit) return hit.name;
    if (offset + PAGE >= page.total) break;
  }
  return null;
};

export const tenantNameQueryOptions = (api: Api, queryClient: QueryClient, tenantId: string | null) =>
  queryOptions({
    queryKey: queryKeys.tenants.name(tenantId),
    queryFn: () => getTenantName(api, queryClient, tenantId),
    enabled: Boolean(tenantId),
    staleTime: 5 * 60_000,
  });

/** `data` is `undefined` while the name is being read. */
export function useTenantName(tenantId: string | null, config?: QueryConfig<typeof tenantNameQueryOptions>) {
  const api = useApi();
  const queryClient = useQueryClient();
  return useQuery({ ...tenantNameQueryOptions(api, queryClient, tenantId), ...config });
}

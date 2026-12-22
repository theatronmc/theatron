"use client";

import { queryOptions, useQuery, type QueryClient } from "@tanstack/react-query";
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
  search?: string;
}

export interface TenantDirectoryQuery extends PageQuery {
  sort?: "name" | "createdAt" | "plan" | "status";
  order?: "asc" | "desc";
  status?: "active" | "inactive";
  plan?: string;
}

export const getTenants = (api: Api, params?: TenantDirectoryQuery) =>
  api.get<TenantPage>(`/api/tenants${toSearch(params as QueryParams | undefined)}`);

export const tenantsQueryOptions = (api: Api, params?: TenantDirectoryQuery) =>
  queryOptions({
    queryKey: queryKeys.tenants.list(params),
    queryFn: () => getTenants(api, params),
  });

export function useTenants(params?: TenantDirectoryQuery, config?: QueryConfig<typeof tenantsQueryOptions>) {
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

export interface MemberPage {
  items: MemberSummary[];
  total: number;
  limit: number;
  offset: number;
}

export type TenantMembersParams = PageQuery & { tenantId?: string };

export const getTenantMembers = (api: Api, params?: TenantMembersParams) => {
  const { tenantId, ...query } = params ?? {};
  return api.get<MemberPage>(membersPath(tenantId) + toSearch(query));
};

export const tenantMembersQueryOptions = (api: Api, params?: TenantMembersParams) =>
  queryOptions({
    queryKey: queryKeys.tenants.members(params),
    queryFn: () => getTenantMembers(api, params),
  });

export function useTenantMembers(params?: TenantMembersParams, config?: QueryConfig<typeof tenantMembersQueryOptions>) {
  const api = useApi();
  return useQuery({ ...tenantMembersQueryOptions(api, params), ...config });
}

interface TenantPageLike {
  items: TenantSummary[];
  total: number;
}

const PAGE = 100;
const MAX_PAGES = 10;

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

export const tenantNameQueryOptions = (api: Api, tenantId: string | null) =>
  queryOptions({
    queryKey: queryKeys.tenants.name(tenantId),
    queryFn: ({ client }) => getTenantName(api, client, tenantId),
    enabled: Boolean(tenantId),
    staleTime: 5 * 60_000,
  });

export function useTenantName(tenantId: string | null, config?: QueryConfig<typeof tenantNameQueryOptions>) {
  const api = useApi();
  return useQuery({ ...tenantNameQueryOptions(api, tenantId), ...config });
}

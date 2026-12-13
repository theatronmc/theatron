"use client";

import { queryOptions, useQuery } from "@tanstack/react-query";
import type { InterfaceLanguage } from "@apeyron-engineering/shared-types";
import { useApi, type Api } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import type { QueryConfig } from "@/lib/react-query";

export interface AccountProfile {
  id: string;
  email: string;
  name: string;
  role: string;
  verified: boolean;
  createdAt: string;
  avatarUrl: string | null;
  hasPassword: boolean;
  providers: string[];
  locale: InterfaceLanguage;
  /** Opt-out applies to Product Events recorded by the engine. */
  productEventsOptOut: boolean;
}

export const getProfile = (api: Api) => api.get<AccountProfile>("/auth/me/profile");

export const profileQueryOptions = (api: Api) =>
  queryOptions({
    queryKey: queryKeys.account.profile(),
    queryFn: () => getProfile(api),
    staleTime: 30_000,
  });

export function useProfile(config?: QueryConfig<typeof profileQueryOptions>) {
  const api = useApi();
  return useQuery({ ...profileQueryOptions(api), ...config });
}

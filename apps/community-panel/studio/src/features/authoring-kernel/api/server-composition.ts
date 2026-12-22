"use client";

import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ensureServerComposition, getServerComposition } from "@/api/authoring-compositions";
import { useApi, type Api } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { andThen, type MutationConfig, type QueryConfig } from "@/lib/react-query";

export const serverCompositionQueryOptions = (api: Api, serverId: string | undefined) =>
  queryOptions({
    queryKey: queryKeys.composition.server(serverId ?? ""),
    queryFn: () => getServerComposition(api, serverId),
    enabled: !!serverId,
  });

export function useServerComposition(
  serverId: string | undefined,
  config?: QueryConfig<typeof serverCompositionQueryOptions>,
) {
  const api = useApi();
  return useQuery({ ...serverCompositionQueryOptions(api, serverId), ...config });
}

export function useEnsureServerComposition(config?: MutationConfig<typeof ensureServerComposition>) {
  const api = useApi();
  const queryClient = useQueryClient();
  const { onSuccess, ...rest } = config ?? {};
  return useMutation({
    meta: { silentError: true },
    onSuccess: andThen((composition, serverId) => {
      queryClient.setQueryData(queryKeys.composition.server(serverId), composition);
      void queryClient.invalidateQueries({ queryKey: queryKeys.composition.components(composition.id) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.composition.placements(composition.id) });
    }, onSuccess),
    ...rest,
    mutationFn: (serverId: string) => ensureServerComposition(api, serverId),
  });
}

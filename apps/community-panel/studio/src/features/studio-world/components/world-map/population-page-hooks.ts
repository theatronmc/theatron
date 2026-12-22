"use client";

import { useQueryClient } from "@tanstack/react-query";
import {
  useAuthoringServer,
  useSaveCompositionUnit,
  useServerComposition,
  flowBookNavigationQueryOptions,
  populationPageOf,
  populationPageSaveInput,
} from "@/features/authoring-kernel/public";
import { useApi } from "@/lib/api-client";
import { useNpcPageSummaries } from "@/features/studio-world/api/get-npc-page-summaries";

export function usePopulationPage(regionKey: string | undefined, moduleId: string) {
  const { serverId } = useAuthoringServer();
  const compositionId = useServerComposition(serverId).data?.id;
  const pages = useNpcPageSummaries(regionKey ? compositionId : undefined);
  return {
    compositionId,
    loaded: pages.isSuccess,
    page: regionKey ? populationPageOf(pages.data, regionKey, moduleId) : undefined,
  };
}

export function useCreatePopulationPage() {
  const api = useApi();
  const queryClient = useQueryClient();
  const save = useSaveCompositionUnit();
  const create = async (target: {
    compositionId: string;
    label: string;
    region: string;
    module: string;
  }): Promise<string> => {
    const { queryKey, queryFn } = flowBookNavigationQueryOptions(api, target.compositionId);
    const navigation = await queryClient.fetchQuery({ queryKey, queryFn, staleTime: 0 });
    const pageId = globalThis.crypto.randomUUID();
    await save.mutateAsync({
      compositionId: target.compositionId,
      input: populationPageSaveInput({
        ...target,
        book: navigation.book ?? null,
        pageId,
        newId: () => globalThis.crypto.randomUUID(),
      }),
    });
    return pageId;
  };
  return { create, pending: save.isPending };
}

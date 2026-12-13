"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { LibraryChapterSummary } from "@apeyron-engineering/shared-types";
import { useApi, type Api } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import type { MutationConfig } from "@/lib/react-query";
import { LIBRARY } from "@/lib/library-path";

export interface ExportChapterInput {
  serverId: string;
  chapterId: string;
  label: string;
}

export const exportChapter = (api: Api, { serverId, chapterId }: ExportChapterInput) =>
  api.post<LibraryChapterSummary>(LIBRARY, { serverId, chapterId });

/** Run the caller’s callback before refreshing the library so it can check the previous cache. */
export function useExportChapter(config?: MutationConfig<typeof exportChapter>) {
  const api = useApi();
  const client = useQueryClient();
  const { onSuccess, ...rest } = config ?? {};
  return useMutation({
    onSuccess: async (...args: Parameters<NonNullable<typeof onSuccess>>) => {
      await onSuccess?.(...args);
      await client.invalidateQueries({ queryKey: queryKeys.library.all });
    },
    ...rest,
    mutationFn: (input: ExportChapterInput) => exportChapter(api, input),
  });
}

"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { LibraryChapterSummary } from "@apeyron-engineering/shared-types";
import { useExportChapter as useExportChapterMutation } from "@/features/studio-flow/api/export-chapter";
import { exportFailure } from "@/lib/library-copy";
import { queryKeys } from "@/lib/query-keys";
import { useWorkspaceScope } from "@/lib/workspace-scope";

export function useExportChapter() {
  const t = useTranslations("LibraryCopy");
  const client = useQueryClient();
  const { tenantId } = useWorkspaceScope();
  return useExportChapterMutation({
    onSuccess: (entry, { label }) => {
      const known = client
        .getQueryData<LibraryChapterSummary[]>(queryKeys.library.list({ tenantId }))
        ?.some((chapter) => chapter.id === entry.id);
      toast.success(known ? t("alreadyInLibrary", { label }) : t("exported", { label }));
    },
    onError: (error) => toast.error(exportFailure(error, t)),
  });
}

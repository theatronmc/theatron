"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { flowBookHref } from "@/features/authoring-kernel/public";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { useServerActionBarPlacement, useServerSave } from "@/components/navigation/server-save-guard";
import { UnsupportedHistoryGuardNotice } from "@/components/layouts/server-action-bar";
import { useFlowBookAuthoring } from "@/features/studio-flow/session/use-flow-book-authoring";
import { FlowBookWorkspace } from "./flow-book-workspace";
import {
  pendingStoryResourceInput,
  type PendingStoryResource,
} from "@/features/studio-flow/components/story/story-context-resource-creator";

const UNGROUPED_CHAPTER = "ungrouped";

export function FlowBookScreen({ serverId }: Readonly<{ serverId: string }>) {
  const t = useTranslations("FlowBookScreen");
  const discardT = useTranslations("FlowBook.discard");
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const requestedPageId = searchParams.get("pageId")?.trim() || undefined;
  const requestedChapterId = searchParams.get("chapterId")?.trim() || undefined;
  const requestedNodeId = searchParams.get("nodeId")?.trim() || undefined;
  const [stagedPageId, setStagedPageId] = useState<string | null>(null);
  const authoring = useFlowBookAuthoring(serverId, requestedPageId, stagedPageId);
  const { session, state } = authoring;
  const [pendingStoryResourcesByPage, setPendingStoryResourcesByPage] = useState<
    Record<string, PendingStoryResource[]>
  >({});
  const activePageId = state.page?.pageId;
  const pendingStoryResources = activePageId ? (pendingStoryResourcesByPage[activePageId] ?? []) : [];
  const hasPendingStoryResources = Object.values(pendingStoryResourcesByPage).some((resources) => resources.length > 0);
  const [historyDestination, setHistoryDestination] = useState<{ pageId: string; nodeId?: string } | null>(null);
  const localDestination = useRef<string | null>(null);
  const clearPendingStoryResources = useCallback((pageId?: string) => {
    if (!pageId) return;
    setPendingStoryResourcesByPage((current) => {
      if (!current[pageId]) return current;
      const next = { ...current };
      delete next[pageId];
      return next;
    });
  }, []);
  const stageStoryResource = useCallback(
    (resource: PendingStoryResource) => {
      if (!activePageId) return;
      setPendingStoryResourcesByPage((current) => ({
        ...current,
        [activePageId]: [...(current[activePageId] ?? []).filter((entry) => entry.key !== resource.key), resource],
      }));
    },
    [activePageId],
  );
  const save = useCallback(async () => {
    const previousPageIds = session.getState().snapshot?.book?.body.pages.map((page) => page.id) ?? [];
    const pageId = session.getState().page?.pageId;
    const pending = pageId ? (pendingStoryResourcesByPage[pageId] ?? []) : [];
    await session.save(pending.map(pendingStoryResourceInput));
    const saved = session.getState();
    if (!saved.dirty && saved.lifecycle !== "conflicted") {
      clearPendingStoryResources(pageId);
      for (const previousPageId of previousPageIds) {
        if (!saved.book?.pages.some((page) => page.id === previousPageId)) clearPendingStoryResources(previousPageId);
      }
    }
    setStagedPageId(null);
    const savedPageId = saved.page?.pageId;
    if (saved.book && savedPageId) router.replace(flowBookHref(pathname, saved.book, savedPageId, requestedNodeId));
    else router.replace(pathname);
  }, [clearPendingStoryResources, pathname, pendingStoryResourcesByPage, router, session, requestedNodeId]);
  const reload = useCallback(async () => {
    const discardedPageId = session.getState().page?.pageId;
    const destination =
      requestedPageId !== undefined && requestedPageId === stagedPageId
        ? (state.snapshot?.page?.body.pageId ?? null)
        : requestedPageId;
    await session.reload(destination);
    if (session.getState().dirty) return;
    clearPendingStoryResources(discardedPageId);
    setStagedPageId(null);
    const loaded = session.getState();
    const loadedPageId = loaded.page?.pageId;
    if (loaded.book && loadedPageId) router.replace(flowBookHref(pathname, loaded.book, loadedPageId, requestedNodeId));
    else router.replace(pathname);
  }, [
    clearPendingStoryResources,
    pathname,
    requestedPageId,
    requestedNodeId,
    router,
    session,
    stagedPageId,
    state.snapshot,
  ]);

  useServerActionBarPlacement("inline");
  const saveBeforeExit = useCallback(async () => {
    await save();
    const currentPageId = session.getState().page?.pageId;
    const hasOtherPendingResources = Object.entries(pendingStoryResourcesByPage).some(
      ([pageId, resources]) => pageId !== currentPageId && resources.length > 0,
    );
    if (session.getState().dirtyPageIds.length > 0 || hasOtherPendingResources) {
      throw new Error(t("otherPagesUnsaved"));
    }
  }, [pendingStoryResourcesByPage, save, session, t]);
  const otherUnsavedPageIds = new Set([
    ...state.dirtyPageIds.filter((pageId) => pageId !== activePageId),
    ...Object.entries(pendingStoryResourcesByPage)
      .filter(([pageId, resources]) => pageId !== activePageId && resources.length > 0)
      .map(([pageId]) => pageId),
  ]);
  const otherUnsavedPageCount = otherUnsavedPageIds.size;
  const historyGuardSupported = useServerSave({
    publicationScope: "studio:quests",
    dirty: state.dirty || state.dirtyPageIds.length > 0 || hasPendingStoryResources,
    saving: state.saving,
    canSave: state.lifecycle !== "conflicted",
    onSave: saveBeforeExit,
    onConflictReload: reload,
    navigationReview:
      otherUnsavedPageCount > 0
        ? {
            label: t("reviewPages"),
            description: t("reviewDescription", { count: otherUnsavedPageCount }),
          }
        : undefined,
  });

  const selectPage = useCallback(
    async (pageId: string, options?: { staged?: boolean; nodeId?: string }) => {
      const book = session.getState().book;
      if (!book) return;
      setStagedPageId(options?.staged ? pageId : null);
      localDestination.current = pageId;
      if (!options?.staged && !(await session.openPage(pageId))) {
        localDestination.current = null;
        return;
      }
      router.push(flowBookHref(pathname, book, pageId, options?.nodeId));
    },
    [pathname, router, session],
  );

  useEffect(() => {
    const activePageId = state.page?.pageId;
    if (!state.book || !activePageId) return;
    if (localDestination.current === activePageId) {
      if (requestedPageId === activePageId) localDestination.current = null;
      else return;
    }
    if (requestedPageId && requestedPageId !== activePageId) {
      if (state.dirty) {
        setHistoryDestination({ pageId: requestedPageId, nodeId: requestedNodeId });
        router.replace(flowBookHref(pathname, state.book, activePageId));
      }
      return;
    }
    const canonical = flowBookHref(pathname, state.book, activePageId, requestedNodeId);
    const current = `${pathname}?${searchParams.toString()}`;
    const selected = state.book.pages.find((entry) => entry.id === activePageId);
    const chapter = selected?.chapterId ?? UNGROUPED_CHAPTER;
    if (current !== canonical && (!requestedPageId || requestedChapterId !== chapter)) router.replace(canonical);
  }, [
    pathname,
    requestedChapterId,
    requestedPageId,
    requestedNodeId,
    router,
    searchParams,
    state.book,
    state.dirty,
    state.page?.pageId,
  ]);

  if (!historyGuardSupported) return <UnsupportedHistoryGuardNotice />;
  if (authoring.selectionError) {
    return (
      <div role="alert" className="text-destructive-text grid min-h-80 place-items-center p-6 text-sm">
        {t("pageNotFound")}
      </div>
    );
  }
  if (state.lifecycle === "initial" && (authoring.loadingSelection || authoring.loading)) {
    return <p className="text-muted-foreground p-6 text-sm">{t("loadingPage")}</p>;
  }
  if (authoring.loadError) {
    return (
      <p role="alert" className="text-destructive-text p-6 text-sm">
        {t("loadFailed")}
      </p>
    );
  }
  return (
    <>
      <div className="contents" inert={authoring.loadingSelection} aria-busy={authoring.loadingSelection}>
        <FlowBookWorkspace
          session={session}
          serverId={serverId}
          onSelectPage={selectPage}
          focusNodeId={requestedNodeId}
          pendingStoryResources={pendingStoryResources}
          onStageStoryResource={stageStoryResource}
          onDiscardCurrentPage={() => clearPendingStoryResources(state.page?.pageId)}
          onSave={save}
          onReload={reload}
        />
      </div>
      <ConfirmDialog
        open={historyDestination !== null}
        onOpenChange={(open) => {
          if (!open) setHistoryDestination(null);
        }}
        title={discardT("title")}
        description={t("historyDiscardDescription")}
        confirmLabel={discardT("confirm")}
        showCancel={false}
        alternateAction={
          state.dirtyUnit === "page"
            ? {
                label: discardT("keepDraft"),
                onClick: async () => {
                  if (historyDestination)
                    await selectPage(historyDestination.pageId, { nodeId: historyDestination.nodeId });
                },
              }
            : undefined
        }
        onConfirm={async () => {
          const destination = historyDestination;
          setHistoryDestination(null);
          if (!destination) return;
          clearPendingStoryResources(session.getState().page?.pageId);
          session.discardChanges();
          await selectPage(destination.pageId, { nodeId: destination.nodeId });
        }}
      />
    </>
  );
}

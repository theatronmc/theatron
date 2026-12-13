"use client";

import { describeBlockingReferences } from "@/features/studio-flow/domain/flow-book-session-error";
import { useTranslations } from "next-intl";
import { useState, useSyncExternalStore } from "react";
import { BookOpen, Plus, RotateCcw, Save, Trash2 } from "lucide-react";
import { CrossFade } from "@/components/motion/cross-fade";
import { Presence } from "@apeyron-engineering/shared-components/motion";
import { Button } from "@/components/ui/button";
import { SaveStatus, type SaveStatusState } from "@/components/ui/save-status";
import { EmptyState } from "@/components/ui/empty-state";
import { TourLayer } from "@/components/tour/guided-tour";
import { FLOW_TOUR, FLOW_TOUR_ZOOM_STEP, useFlowTourCopy } from "@/features/studio-flow/components/flow/book/flow-tour";
import { useGuidedTour } from "@/components/tour/use-guided-tour";
import { Input } from "@/components/ui/input";
import dynamic from "next/dynamic";
import { FlowEditorLoading } from "@/features/studio-flow/components/flow/flow-editor-loading";
import { inspectFlowBookGraph, type FlowPageBody } from "@apeyron-engineering/shared-types";
import { gameplayPageDetail } from "@/features/studio-flow/codec/flow-book-projection";
import { cn } from "@/components/ui/utils";
import { useAuthorization } from "@/components/auth/authorization";
import { useExportChapter } from "@/features/studio-flow/hooks/use-export-chapter";
import { exportBlockedReason } from "@/lib/library-copy";
import { isProductFeatureAvailable } from "@apeyron-engineering/product-features";
import { SectionErrorBoundary } from "@/components/errors/section-error-boundary";
import { flowBookSaveError } from "@/features/studio-flow/components/flow/book/flow-book-save-error";
import { FlowBookSidebar } from "@/features/studio-flow/components/flow/book/flow-book-sidebar";
import type { FlowBookWorkspaceProps } from "@/features/studio-flow/components/flow/book/flow-book-workspace-props";
import { FlowBookDialogs } from "@/features/studio-flow/components/flow/book/flow-book-dialogs";
import { useFlowBookNavigation } from "@/features/studio-flow/components/flow/book/use-flow-book-navigation";
import { useFlowBookOrganization } from "@/features/studio-flow/components/flow/book/use-flow-book-organization";

const FlowPageCanvas = dynamic(
  () => import("@/features/studio-flow/components/flow/canvas/flow-page-canvas").then((module) => module.FlowPageCanvas),
  { loading: FlowEditorLoading },
);

export function FlowBookWorkspace({
  session,
  serverId,
  onSelectPage,
  onSave,
  onReload,
  focusNodeId,
  pendingStoryResources = [],
  onStageStoryResource,
  onDiscardCurrentPage,
}: FlowBookWorkspaceProps) {
  const t = useTranslations("FlowBook");
  const libraryT = useTranslations("LibraryCopy");
  const state = useSyncExternalStore(
    session.subscribe,
    session.getState,
    session.getState,
  );
  const { isWorkspaceAdmin, isSupportMode } = useAuthorization();
  const canExport = isProductFeatureAvailable("chapterLibrary") && isWorkspaceAdmin;
  const exportChapter = useExportChapter();
  const referencePages = session.getReferencePages();
  const referencePageIds = new Set(referencePages.map((page) => page.pageId));
  const referenceNodeIndex = [
    ...(state.snapshot?.nodeIndex ?? []).filter((entry) => state.book?.pages.some((page) => page.id === entry.pageId) && !referencePageIds.has(entry.pageId)),
    ...(state.book ? inspectFlowBookGraph(state.book, referencePages).nodeIndex : []),
  ];
  const [mutationError, setMutationError] = useState<string | null>(null);
  const [editingPageTitle, setEditingPageTitle] = useState(false);
  const [chapterDelete, setChapterDelete] = useState<string | null>(null);
  const [discardLocalOpen, setDiscardLocalOpen] = useState(false);

  const tourCopy = useFlowTourCopy();
  const tour = useGuidedTour({
    definition: FLOW_TOUR,
    copy: tourCopy,
    serverId,
    canEdit: !isSupportMode && !!state.page,
  });
  const selectedPageId = state.page?.pageId ?? null;
  const gameplayPage = state.page as FlowPageBody | undefined;
  const savedGameplayPage = gameplayPageDetail(state.snapshot?.page)?.body;
  const pageStoryResources = [...(state.snapshot?.storyResources ?? []), ...pendingStoryResources];
  const selectedEntry = state.book?.pages.find(
    (entry) => entry.id === selectedPageId,
  );
  const hasPages = (state.book?.pages.length ?? 0) > 0;
  const blocksRemoval = (
    removedIds: Set<string>,
    candidate: FlowPageBody | null,
  ) => {
    const references = [
      ...(state.snapshot?.nodeReferences ?? []).filter(
        (reference) => reference.sourcePageId !== selectedPageId,
      ),
      ...(candidate
        ? inspectFlowBookGraph(state.book!, [candidate]).references
        : []),
    ];
    const impact = references.filter((reference) =>
      removedIds.has(reference.targetNodeId),
    );
    if (!impact.length) {
      setMutationError(null);
      return false;
    }
    setMutationError(
      t("deletionBlocked", { list: describeBlockingReferences(impact) }),
    );
    return true;
  };
  const navigation = useFlowBookNavigation({
    session, onSelectPage, state, selectedPageId, gameplayPage, setMutationError, t,
  });
  const { requestPage, expandObjective, focusRequest } = navigation;
  const organization = useFlowBookOrganization({
    session, onSave, onSelectPage, state, selectedPageId, blocksRemoval, setMutationError, t,
  });
  const {
    organizationTransition, createPage, deleteCurrentPage, runOrganizationMutation,
    prepareOrganizationEdit, commitOrganizationEdit,
  } = organization;
  const canvasT = useTranslations("FlowCanvas");

  if (state.lifecycle === "initial")
    return (
      <p className="text-muted-foreground bg-background p-6 text-sm">
        {t("loading")}
      </p>
    );
  if (state.lifecycle === "load-error")
    return (
      <p className="text-destructive-text bg-background p-6 text-sm">
        {t("loadFailed")}
      </p>
    );
  const organizationDisabled =
    state.saving ||
    organizationTransition ||
    state.lifecycle === "conflicted";
  const canvasBlockedByBook =
    state.dirtyUnit === "book" &&
    state.snapshot?.page?.body.pageId === selectedPageId;
  const pageEditingDisabled = state.saving || canvasBlockedByBook || state.lifecycle === "conflicted";
  const conflicted = state.lifecycle === "conflicted" || !!state.moveConflictPageId;
  const hasLocalChanges = state.dirty;
  const saveStatus: SaveStatusState = state.saving
    ? "saving"
    : conflicted || (mutationError && state.dirty)
      ? "error"
      : state.dirty
        ? "unsaved"
        : "saved";
  const reloadLatest = onReload ?? session.reload;
  const saveCurrent = async () => {
    setMutationError(null);
    try {
      await (onSave ?? session.save)();
    } catch (error) {
      setMutationError(flowBookSaveError(error, t));
    }
  };

  return (
    <div className="flex min-h-0 flex-1 overflow-hidden bg-background">
      <FlowBookSidebar
        book={state.book}
        serverId={serverId}
        selectedPageId={selectedPageId}
        dirtyPageIds={state.dirtyPageIds}
        session={session}
        editingDisabled={organizationDisabled}
        onSelect={requestPage}
        onCreate={createPage}
        onCreateChapter={() =>
          runOrganizationMutation(() => {
            session.createChapter(t("defaults.newChapter"));
          })
        }
        onDeleteChapter={setChapterDelete}
        onExportChapter={canExport ? (chapter) => exportChapter.mutate({ serverId, chapterId: chapter.id, label: chapter.label }) : undefined}
        exportBlockedReason={exportBlockedReason({ dirty: state.dirty, pending: exportChapter.isPending }, libraryT)}
        onMovePage={(pageId, chapterId, index) =>
          runOrganizationMutation(() => {
            session.movePage(pageId, chapterId, index);
          })
        }
        onPrepareEdit={prepareOrganizationEdit}
        onCommitEdit={commitOrganizationEdit}
        activeDestination="pages"
      />
      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
        {state.page ? (
          <header className="bg-surface-raised flex h-14 shrink-0 items-center justify-between gap-4 px-4 sm:px-5">
            <div className="min-w-0">
              <p className="text-muted-foreground text-[10px] font-semibold uppercase tracking-wider">
                {t("header.page")}
              </p>
              {editingPageTitle ? (
                <Input
                  autoFocus
                  aria-label={t("header.pageNameLabel")}
                  value={selectedEntry?.label ?? t("header.untitledPage")}
                  maxLength={160}
                  disabled={organizationDisabled}
                  onInput={(event) => {
                    if (selectedPageId)
                      session.renamePage(
                        selectedPageId,
                        event.currentTarget.value,
                      );
                  }}
                  onBlur={(event) => {
                    if (selectedPageId)
                      session.renamePage(
                        selectedPageId,
                        event.currentTarget.value.trim(),
                      );
                    setEditingPageTitle(false);
                    void commitOrganizationEdit();
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") event.currentTarget.blur();
                    if (event.key === "Escape") event.currentTarget.blur();
                  }}
                  className="h-8 min-w-40 border-x-0 border-t-0 bg-transparent px-0 text-base font-semibold shadow-none focus-visible:border-primary focus-visible:ring-0"
                />
              ) : (
                <button
                  type="button"
                  aria-label={t("header.renamePageLabel", { name: selectedEntry?.label ?? t("header.selectedPage") })}
                  className="block max-w-[45vw] cursor-text truncate text-left text-base font-semibold transition-colors hover:text-primary"
                  disabled={organizationDisabled}
                  onClick={async () => {
                    if (await prepareOrganizationEdit())
                      setEditingPageTitle(true);
                  }}
                  title={t("header.clickToRename")}
                >
                  {selectedEntry?.label ?? t("header.untitledPage")}
                </button>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <div data-tour="flow-save">
                <SaveStatus
                  status={saveStatus}
                  label={saveStatus === "error" && conflicted ? t("header.conflict") : undefined}
                  onRetry={conflicted ? undefined : () => void saveCurrent()}
                />
              </div>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t("header.deletePageLabel", { name: selectedEntry?.label ?? t("header.selectedPage") })}
                onClick={deleteCurrentPage}
                disabled={organizationDisabled}
              >
                <Trash2 />
              </Button>
              {(!hasLocalChanges || conflicted) && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => (hasLocalChanges ? setDiscardLocalOpen(true) : void reloadLatest())}
                  disabled={state.saving}
                >
                  <RotateCcw />{" "}
                  <span className="hidden sm:inline">
                    {conflicted
                      ? t("header.reloadLatest")
                      : t("header.reload")}
                  </span>
                </Button>
              )}
              <Presence show={state.dirty} enter="fade">
                <Button
                  size="sm"
                  onClick={() => void saveCurrent()}
                  disabled={
                    state.saving ||
                    state.lifecycle === "conflicted"
                  }
                >
                  <Save />{" "}
                  <span className="hidden sm:inline">
                    {state.dirtyUnit === "page"
                      ? t("header.savePage")
                      : t("header.saveStructure")}
                  </span>
                </Button>
              </Presence>
            </div>
          </header>
        ) : null}
        <TourLayer tour={tour} />
        <div
          className={cn(
            "pointer-events-none absolute right-5 left-5 z-30 grid max-w-3xl gap-1.5",
            state.page ? "top-[4.25rem]" : "top-4",
          )}
        >
          <Presence show={Boolean(mutationError)}>
            <p
              role="alert"
              className="text-destructive-text text-sm font-medium drop-shadow-sm"
            >
              {mutationError}
            </p>
          </Presence>
          <Presence show={(state.snapshot?.referenceDiagnostics?.length ?? 0) > 0}>
            <p className="text-status-warning text-xs font-medium drop-shadow-sm">
              {t("notices.invalidReferences")}
            </p>
          </Presence>
          <Presence show={state.lifecycle === "conflicted" || Boolean(state.moveConflictPageId)}>
            <p
              role="alert"
              className="text-destructive-text text-sm font-medium drop-shadow-sm"
            >
              {state.moveConflictPageId
                ? t("notices.conflictMoved")
                : t("notices.conflictNotSaved")}
            </p>
          </Presence>
        </div>
        <main className="bg-background/40 flex min-h-0 flex-1">
          {gameplayPage ? (
            <CrossFade contentKey={gameplayPage.pageId} className="flex min-w-0 flex-1">
              <SectionErrorBoundary key={gameplayPage.pageId} name={canvasT("editorName")}>
                <FlowPageCanvas
                  serverId={serverId}
                  compositionId={state.snapshot?.compositionId}
                  key={gameplayPage.pageId}
                  page={gameplayPage}
                  savedPage={savedGameplayPage}
                  isDirty={state.dirty}
                  referencePages={referencePages}
                  nodeIndex={referenceNodeIndex}
                  storyResources={pageStoryResources}
                  onStageStoryResource={onStageStoryResource}
                  focusNodeId={focusNodeId}
                  focusRequest={focusRequest}
                  tourZoom={tour.activeStep === FLOW_TOUR_ZOOM_STEP}
                  onOpenNode={requestPage}
                  disabled={pageEditingDisabled}
                  onChange={(page) => {
                    const removed = new Set(
                      state
                        .page!.nodes.filter(
                          (node) =>
                            !page.nodes.some(
                              (candidate) => candidate.id === node.id,
                            ),
                        )
                        .map((node) => node.id),
                    );
                    return (
                      !blocksRemoval(removed, page) && session.updatePage(page)
                    );
                  }}
                  onExpandObjective={expandObjective}
                  onReorderObjective={(nodeId, position) => runOrganizationMutation(() => session.reorderObjective(nodeId, position))}
                />
              </SectionErrorBoundary>
            </CrossFade>
          ) : (
            <EmptyState
              icon={BookOpen}
              title={
                hasPages ? t("empty.selectPage") : t("empty.emptyBook")
              }
              description={
                hasPages
                  ? t("empty.chooseFromSidebar")
                  : t("empty.createFreePage")
              }
              variant="muted"
              className="h-full bg-surface/30"
              action={
                <Button
                  onClick={() => void createPage(null)}
                  disabled={organizationDisabled}
                >
                  <Plus />{" "}
                  {hasPages ? t("empty.addPage") : t("empty.createFirstPage")}
                </Button>
              }
            />
          )}
        </main>
      </div>
      <FlowBookDialogs
        session={session}
        onSelectPage={onSelectPage}
        onDiscardCurrentPage={onDiscardCurrentPage}
        state={state}
        reloadLatest={reloadLatest}
        discardLocalOpen={discardLocalOpen}
        setDiscardLocalOpen={setDiscardLocalOpen}
        chapterDelete={chapterDelete}
        setChapterDelete={setChapterDelete}
        navigation={navigation}
        organization={organization}
      />
    </div>
  );
}

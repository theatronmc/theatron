"use client";

import { describeBlockingReferences } from "@/features/studio-flow/domain/flow-book-session-error";
import { useTranslations } from "next-intl";
import { useState, useSyncExternalStore } from "react";
import { BookOpen, PanelLeftOpen, Plus } from "lucide-react";
import { CrossFade } from "@/components/motion/cross-fade";
import { Presence } from "@apeyron-engineering/shared-components/motion";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { EmptyState } from "@/components/ui/empty-state";
import { TourLayer } from "@/components/tour/guided-tour";
import { FLOW_TOUR, FLOW_TOUR_ZOOM_STEP, useFlowTourCopy } from "@/features/studio-flow/components/flow/book/flow-tour";
import { useGuidedTour } from "@/components/tour/use-guided-tour";
import dynamic from "next/dynamic";
import { FlowEditorLoading } from "@/features/studio-flow/components/flow/flow-editor-loading";
import { inspectFlowBookGraph, type FlowPageBody } from "@apeyron-engineering/shared-types";
import { gameplayPageDetail } from "@/features/studio-flow/codec/flow-book-projection";
import { useAuthorization } from "@/components/auth/authorization";
import { SectionErrorBoundary } from "@/components/errors/section-error-boundary";
import { flowBookSaveError } from "@/features/studio-flow/components/flow/book/flow-book-save-error";
import { FlowBookSidebar } from "@/features/studio-flow/components/flow/book/flow-book-sidebar";
import type { FlowBookWorkspaceProps } from "@/features/studio-flow/components/flow/book/flow-book-workspace-props";
import { FlowBookPageHeader } from "@/features/studio-flow/components/flow/book/flow-book-page-header";
import { FlowBookDialogs } from "@/features/studio-flow/components/flow/book/flow-book-dialogs";
import { useFlowBookNavigation } from "@/features/studio-flow/components/flow/book/use-flow-book-navigation";
import { useFlowBookOrganization } from "@/features/studio-flow/components/flow/book/use-flow-book-organization";
import { FlowPagesFrame } from "@/features/studio-flow/components/flow/book/flow-pages-frame";
import { useFlowPagesPanel } from "@/features/studio-flow/components/flow/book/use-flow-pages-panel";

const FlowPageCanvas = dynamic(
  () =>
    import("@/features/studio-flow/components/flow/canvas/flow-page-canvas").then((module) => module.FlowPageCanvas),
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
}: Readonly<FlowBookWorkspaceProps>) {
  const t = useTranslations("FlowBook");
  const state = useSyncExternalStore(session.subscribe, session.getState, session.getState);
  const { isSupportMode } = useAuthorization();
  const referencePages = session.getReferencePages();
  const referencePageIds = new Set(referencePages.map((page) => page.pageId));
  const referenceNodeIndex = [
    ...(state.snapshot?.nodeIndex ?? []).filter(
      (entry) => state.book?.pages.some((page) => page.id === entry.pageId) && !referencePageIds.has(entry.pageId),
    ),
    ...(state.book ? inspectFlowBookGraph(state.book, referencePages).nodeIndex : []),
  ];
  const [mutationError, setMutationError] = useState<string | null>(null);
  const [chapterDelete, setChapterDelete] = useState<string | null>(null);
  const [discardLocalOpen, setDiscardLocalOpen] = useState(false);

  const tourCopy = useFlowTourCopy();
  const tour = useGuidedTour({
    definition: FLOW_TOUR,
    copy: tourCopy,
    serverId,
    canEdit: !isSupportMode && !!state.page,
  });
  const pages = useFlowPagesPanel(tour.steps !== null);
  const selectedPageId = state.page?.pageId ?? null;
  const gameplayPage = state.page as FlowPageBody | undefined;
  const savedGameplayPage = gameplayPageDetail(state.snapshot?.page)?.body;
  const pageStoryResources = [...(state.snapshot?.storyResources ?? []), ...pendingStoryResources];
  const hasPages = (state.book?.pages.length ?? 0) > 0;
  const blocksRemoval = (removedIds: Set<string>, candidate: FlowPageBody | null) => {
    const references = [
      ...(state.snapshot?.nodeReferences ?? []).filter((reference) => reference.sourcePageId !== selectedPageId),
      ...(candidate && state.book ? inspectFlowBookGraph(state.book, [candidate]).references : []),
    ];
    const impact = references.filter((reference) => removedIds.has(reference.targetNodeId));
    if (!impact.length) {
      setMutationError(null);
      return false;
    }
    setMutationError(t("deletionBlocked", { list: describeBlockingReferences(impact) }));
    return true;
  };
  const navigation = useFlowBookNavigation({
    session,
    onSelectPage,
    state,
    selectedPageId,
    gameplayPage,
    setMutationError,
    t,
  });
  const { requestPage, expandObjective, focusRequest } = navigation;
  const organization = useFlowBookOrganization({
    session,
    onSave,
    onSelectPage,
    state,
    selectedPageId,
    blocksRemoval,
    setMutationError,
    t,
  });
  const {
    organizationTransition,
    createPage,
    deleteCurrentPage,
    runOrganizationMutation,
    prepareOrganizationEdit,
    commitOrganizationEdit,
  } = organization;
  const canvasT = useTranslations("FlowCanvas");

  if (state.lifecycle === "initial")
    return <p className="text-muted-foreground bg-background p-6 text-sm">{t("loading")}</p>;
  if (state.lifecycle === "load-error")
    return <p className="text-destructive-text bg-background p-6 text-sm">{t("loadFailed")}</p>;
  const organizationDisabled = state.saving || organizationTransition || state.lifecycle === "conflicted";
  const canvasBlockedByBook =
    state.dirtyUnit === "book" && selectedPageId !== null && state.snapshot?.page?.body.pageId === selectedPageId;
  const pageEditingDisabled = state.saving || canvasBlockedByBook || state.lifecycle === "conflicted";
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
    <div className="relative mb-[calc(4.5rem+env(safe-area-inset-bottom))] flex min-h-0 flex-1 overflow-hidden bg-background lg:mb-0">
      <FlowPagesFrame panel={pages}>
        <FlowBookSidebar
          id={pages.id}
          narrow={pages.narrow}
          onClose={pages.hide}
          book={state.book}
          serverId={serverId}
          selectedPageId={selectedPageId}
          dirtyPageIds={state.dirtyPageIds}
          session={session}
          editingDisabled={organizationDisabled}
          onSelect={(pageId) => {
            requestPage(pageId);
            pages.hideDrawer();
          }}
          onCreate={async (chapterId) => {
            const created = await createPage(chapterId);
            if (created) pages.hideDrawer();
            return created;
          }}
          onCreateChapter={() =>
            runOrganizationMutation(() => {
              session.createChapter(t("defaults.newChapter"));
            })
          }
          onDeleteChapter={setChapterDelete}
          onDeleteSelectedPage={deleteCurrentPage}
          onMovePage={(pageId, chapterId, index) =>
            runOrganizationMutation(() => {
              session.movePage(pageId, chapterId, index);
            })
          }
          onPrepareEdit={prepareOrganizationEdit}
          onCommitEdit={commitOrganizationEdit}
          activeDestination="pages"
        />
      </FlowPagesFrame>
      <div
        className="relative flex min-h-0 min-w-0 flex-1 flex-col [--workspace-header-height:4rem]"
        inert={pages.narrow && pages.open}
      >
        <FlowBookPageHeader
          leading={
            pages.open ? null : (
              <IconButton
                ref={pages.trigger}
                size="sm"
                variant="secondary"
                aria-label={t("sidebar.open")}
                aria-controls={pages.id}
                aria-expanded={false}
                onClick={pages.show}
              >
                <PanelLeftOpen />
              </IconButton>
            )
          }
          session={session}
          state={state}
          organizationDisabled={organizationDisabled}
          onPrepareEdit={prepareOrganizationEdit}
          onCommitEdit={commitOrganizationEdit}
          onSave={saveCurrent}
          onReload={reloadLatest}
          onRequestDiscardLocal={() => setDiscardLocalOpen(true)}
        />
        <TourLayer tour={tour} />
        <div className="pointer-events-none absolute top-[calc(var(--workspace-header-height)+0.25rem)] right-5 left-5 z-30 grid max-w-3xl gap-1.5">
          <Presence show={Boolean(mutationError)}>
            <p role="alert" className="text-destructive-text text-sm font-medium drop-shadow-sm">
              {mutationError}
            </p>
          </Presence>
          <Presence show={(state.snapshot?.referenceDiagnostics?.length ?? 0) > 0}>
            <p className="text-status-warning text-xs font-medium drop-shadow-sm">{t("notices.invalidReferences")}</p>
          </Presence>
          <Presence show={state.lifecycle === "conflicted" || Boolean(state.moveConflictPageId)}>
            <p role="alert" className="text-destructive-text text-sm font-medium drop-shadow-sm">
              {state.moveConflictPageId ? t("notices.conflictMoved") : t("notices.conflictNotSaved")}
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
                      gameplayPage.nodes
                        .filter((node) => !page.nodes.some((candidate) => candidate.id === node.id))
                        .map((node) => node.id),
                    );
                    return !blocksRemoval(removed, page) && session.updatePage(page);
                  }}
                  onExpandObjective={expandObjective}
                  onReorderObjective={(nodeId, position) =>
                    runOrganizationMutation(() => session.reorderObjective(nodeId, position))
                  }
                />
              </SectionErrorBoundary>
            </CrossFade>
          ) : (
            <EmptyState
              icon={BookOpen}
              title={hasPages ? t("empty.selectPage") : t("empty.emptyBook")}
              description={hasPages ? t("empty.chooseFromSidebar") : t("empty.createFreePage")}
              tone="neutral"
              className="h-full bg-surface/30 pt-[var(--workspace-header-height)]"
              action={
                <Button onClick={() => void createPage(null)} disabled={organizationDisabled}>
                  <Plus /> {hasPages ? t("empty.addPage") : t("empty.createFirstPage")}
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

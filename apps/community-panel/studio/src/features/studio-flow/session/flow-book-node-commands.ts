import type { FlowPageBody } from "@apeyron-engineering/shared-types";
import { reorderQuestObjectives } from "@apeyron-engineering/shared-types";
import { flowNodeMoveInput, gameplayPageDetail } from "@/features/studio-flow/codec/flow-book-projection";
import type { FlowBookAuthoringSnapshot } from "@/features/studio-flow/codec/flow-book-projection";
import { flowQuestImpact } from "@/features/studio-flow/codec/flow-quest-impact";
import { FlowBookSessionError } from "@/features/studio-flow/domain/flow-book-session-error";
import { readErrorResourceKey, readErrorStatus } from "@/features/studio-flow/session/flow-book-error-status";
import type {
  FlowBookAuthoringSession,
  FlowBookSessionAdapter,
} from "@/features/studio-flow/session/flow-book-authoring-session";
import type { FlowBookSessionStore } from "@/features/studio-flow/session/flow-book-session-store";

type NodeCommands = Pick<FlowBookAuthoringSession, "reorderObjective" | "moveNode">;

function moveImpactSource(
  source: FlowBookAuthoringSnapshot,
  destination: FlowBookAuthoringSnapshot,
  destinationPageId: string,
): FlowBookAuthoringSnapshot {
  const destinationDetail = gameplayPageDetail(destination.page);
  return {
    ...source,
    questProjection: {
      book: source.book,
      quests: source.questProjection?.quests ?? [],
      storyResources: source.questProjection?.storyResources ?? [],
      characterPages: source.questProjection?.characterPages ?? [],
      pages: [
        ...(source.questProjection?.pages ?? []).filter((page) => page.body.pageId !== destinationPageId),
        ...(destinationDetail ? [destinationDetail] : []),
      ],
    },
  };
}

export function createFlowBookNodeCommands(store: FlowBookSessionStore, adapter: FlowBookSessionAdapter): NodeCommands {
  const hasUnsavedDraft = (pageId: string): boolean => {
    const cached = store.pageSessions.get(pageId);
    return Boolean(cached?.dirty) || cached?.lifecycle === "conflicted";
  };
  const recordMoveFailure = (
    error: unknown,
    source: FlowBookAuthoringSnapshot,
    destination: FlowBookAuthoringSnapshot,
    destinationPageId: string,
  ) => {
    const status = readErrorStatus(error);
    if (status === 409 && destination.page && readErrorResourceKey(error) === destination.page.key) {
      store.pageSessions.set(destinationPageId, {
        baseline: destination.page,
        page: destination.page.body,
        dirty: false,
        lifecycle: "conflicted",
      });
      store.set({ saving: false, lifecycle: "clean", moveConflictPageId: destinationPageId });
    } else {
      store.set({
        saving: false,
        lifecycle: status === 409 ? "conflicted" : "save-error",
        moveConflictPageId: status === 409 ? (source.page?.body.pageId ?? null) : null,
      });
    }
  };

  return {
    async reorderObjective(nodeId, position) {
      const { state } = store;
      const baseline = state.snapshot;
      const rows = baseline?.questProjection?.pages;
      if (!store.canEditBook() || state.dirty || !baseline || !rows || !adapter.reorderObjectives) return;
      const pages = reorderQuestObjectives(
        rows.map((entry) => entry.body),
        nodeId,
        position,
      );
      const changed = pages.filter(
        (page) => JSON.stringify(page) !== JSON.stringify(rows.find((row) => row.body.pageId === page.pageId)?.body),
      );
      if (!changed.length) return;
      if (changed.some((page) => hasUnsavedDraft(page.pageId)))
        throw new FlowBookSessionError(
          "sequenceDraftsPending",
          "Save or discard the drafts of the pages involved in the sequence first.",
        );
      const objective = pages.flatMap((page) => page.nodes).find((node) => node.id === nodeId);
      const quest = pages
        .flatMap((page) => page.nodes)
        .find((node) => node.id === objective?.config.questRef && node.nodeType === "quest");
      if (!quest) throw new FlowBookSessionError("questNotFound", "Quest not found.");
      const impact = flowQuestImpact(baseline, changed);
      store.set({ saving: true, lifecycle: "saving" });
      try {
        const remote = await adapter.reorderObjectives(
          changed,
          String(quest.config.questKey),
          baseline,
          impact.confirmations,
        );
        for (const page of changed) store.pageSessions.delete(page.pageId);
        store.replace(remote);
      } catch (error) {
        store.set({ saving: false, lifecycle: "save-error" });
        throw error;
      }
    },
    async moveNode(nodeId, destinationPageId) {
      const { state } = store;
      if (
        !adapter.move ||
        !state.snapshot?.page ||
        state.dirty ||
        state.saving ||
        state.lifecycle === "conflicted" ||
        destinationPageId === state.page?.pageId ||
        !state.book?.pages.some((page) => page.id === destinationPageId)
      ) {
        throw new FlowBookSessionError("saveBeforeMove", "Save or reload the pages before moving a node.");
      }
      if (hasUnsavedDraft(destinationPageId))
        throw new FlowBookSessionError(
          "destinationHasChanges",
          "The destination page has changes or conflicts to resolve.",
        );
      const source = state.snapshot;
      const sourcePageId = state.snapshot.page.body.pageId;
      const destination = await adapter.load(destinationPageId);
      if (store.state.snapshot !== source || store.state.dirty || store.state.saving) return;
      const move = flowNodeMoveInput(nodeId, source, destination);
      const impact = flowQuestImpact(
        moveImpactSource(source, destination, destinationPageId),
        move.updateComponents.map((entry) => entry.input.body as FlowPageBody),
      );
      store.set({ saving: true, lifecycle: "saving" });
      try {
        const [nextSource, nextDestination] = await adapter.move(nodeId, source, destination, impact.confirmations);
        store.pageSessions.delete(destinationPageId);
        store.pageSessions.delete(sourcePageId);
        if (nextDestination.page)
          store.pageSessions.set(destinationPageId, {
            baseline: nextDestination.page,
            page: nextDestination.page.body,
            dirty: false,
            lifecycle: "clean",
          });
        store.replace(nextSource);
      } catch (error) {
        recordMoveFailure(error, source, destination, destinationPageId);
        throw error;
      }
    },
  };
}

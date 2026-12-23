import type { BookPageBody } from "@apeyron-engineering/shared-types";
import { partitionBookPages } from "@apeyron-engineering/shared-types";
import { flowQuestImpact } from "@/features/studio-flow/codec/flow-quest-impact";
import type {
  FlowBookAuthoringSession,
  FlowBookSessionAdapter,
} from "@/features/studio-flow/session/flow-book-authoring-session";
import { readErrorStatus } from "@/features/studio-flow/session/flow-book-error-status";
import type { FlowBookSessionStore } from "@/features/studio-flow/session/flow-book-session-store";

type PersistenceCommands = Pick<
  FlowBookAuthoringSession,
  "getReferencePages" | "load" | "acceptRemote" | "openPage" | "save" | "discardChanges" | "reload"
>;

export function createFlowBookPersistenceCommands(
  store: FlowBookSessionStore,
  adapter: FlowBookSessionAdapter,
): PersistenceCommands {
  const reloadMoveConflict = async (conflictPageId: string) => {
    const latest = await adapter.load(conflictPageId);
    if (latest.page)
      store.pageSessions.set(conflictPageId, {
        baseline: latest.page,
        page: latest.page.body,
        dirty: false,
        lifecycle: "clean",
      });
    store.set({ moveConflictPageId: null });
  };

  return {
    getReferencePages() {
      const { state } = store;
      const pages = new Map<string, BookPageBody>(
        state.snapshot?.questProjection?.pages.map((entry) => [entry.body.pageId, entry.body]) ?? [],
      );
      if (state.snapshot?.page) pages.set(state.snapshot.page.body.pageId, state.snapshot.page.body);
      for (const [id, cached] of store.pageSessions)
        if (cached.page && (cached.dirty || !pages.has(id))) pages.set(id, cached.page);
      for (const [id, page] of store.createdPages) pages.set(id, page);
      if (state.page) pages.set(state.page.pageId, state.page);
      const visible = new Set(state.book?.pages.map((page) => page.id) ?? []);
      return partitionBookPages(
        [...pages.values()].filter((page) => visible.has(page.pageId) && !store.deletedPages.has(page.pageId)),
      ).flowPages;
    },
    async load() {
      try {
        store.replace(await adapter.load());
      } catch (error) {
        store.set({ lifecycle: "load-error" });
        throw error;
      }
    },
    acceptRemote(snapshot) {
      const { state } = store;
      if (
        !state.dirty &&
        !state.saving &&
        (state.lifecycle !== "conflicted" || snapshot.page?.body.pageId !== state.page?.pageId)
      )
        store.activate(snapshot);
    },
    async openPage(pageId) {
      if (store.state.saving || store.state.dirtyUnit === "book") return false;
      const request = ++store.selectionRequest;
      const before = store.state;
      const snapshot = await adapter.load(pageId);
      if (request !== store.selectionRequest || store.state !== before) return false;
      store.activate(snapshot);
      return true;
    },
    async save(createdStoryComponents = []) {
      const { state } = store;
      if (!state.snapshot || !state.book || !state.dirty || state.saving || state.lifecycle === "conflicted") return;
      const book = structuredClone(state.book);
      const page = state.page ? structuredClone(state.page) : null;
      const baseline = state.snapshot;
      const impact = flowQuestImpact(
        baseline,
        partitionBookPages(store.dirtyUnit === "page" && page ? [page] : [...store.createdPages.values()]).flowPages,
        [...store.deletedPages.values()].map((entry) => entry.body.pageId),
      );
      store.set({ saving: true, lifecycle: "saving" });
      try {
        const removedPageIds = [...store.deletedPages.values()].map((entry) => entry.body.pageId);
        store.replace(
          await adapter.save(book, page, baseline, {
            save: store.dirtyUnit,
            renamedPageIds: [...store.renamedPageIds],
            questTransitions: impact.confirmations,
            createdStoryComponents: structuredClone(createdStoryComponents),
            createdPages: [...store.createdPages.values()].map((value) => structuredClone(value)),
            deletedPages: [...store.deletedPages.values()].map((value) => structuredClone(value)),
          }),
        );
        for (const pageId of removedPageIds) store.pageSessions.delete(pageId);
        if (removedPageIds.length) store.set({});
      } catch (error) {
        store.set({
          saving: false,
          dirty: true,
          lifecycle: readErrorStatus(error) === 409 ? "conflicted" : "save-error",
        });
        throw error;
      }
    },
    discardChanges() {
      const { state } = store;
      if (state.saving || !state.snapshot) return;
      if (state.page) {
        store.pageSessions.delete(state.page.pageId);
      }
      store.replace(state.snapshot);
    },
    async reload(pageId) {
      if (store.state.saving) return;
      const conflictPageId = store.state.moveConflictPageId;
      if (
        conflictPageId &&
        conflictPageId !== store.state.page?.pageId &&
        (!pageId || pageId === store.state.page?.pageId)
      ) {
        await reloadMoveConflict(conflictPageId);
        return;
      }
      const destination = pageId === undefined ? store.state.snapshot?.page?.body.pageId : pageId;
      const { dirty } = store.state;
      const latest = await adapter.load(destination);
      if (!dirty && store.state.dirty) return;
      if (latest.page?.body.pageId !== store.state.page?.pageId) store.rememberPage();
      if (latest.page) store.pageSessions.delete(latest.page.body.pageId);
      store.replace(latest);
    },
  };
}

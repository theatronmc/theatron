import type { BookPageBody, BookPageComponentDetail } from "@apeyron-engineering/shared-types";
import type { FlowBookAuthoringSnapshot } from "@/features/studio-flow/codec/flow-book-projection";
import type { FlowBookSessionState } from "@/features/studio-flow/session/flow-book-authoring-session";

export type FlowBookPageSessionEntry = Pick<FlowBookSessionState, "page" | "lifecycle" | "dirty"> & {
  baseline: BookPageComponentDetail;
};

export interface FlowBookSessionStore {
  state: FlowBookSessionState;
  dirtyUnit: "book" | "page";
  selectionRequest: number;
  readonly listeners: Set<() => void>;
  readonly createdPages: Map<string, BookPageBody>;
  readonly deletedPages: Map<string, BookPageComponentDetail>;
  readonly renamedPageIds: Set<string>;
  // Cache page drafts independently of book organization.
  readonly pageSessions: Map<string, FlowBookPageSessionEntry>;
  set(patch: Partial<FlowBookSessionState>): void;
  stageBookEdit(patch: Partial<FlowBookSessionState>): void;
  replace(snapshot: FlowBookAuthoringSnapshot): void;
  canEditBook(): boolean;
  rememberPage(): void;
  activate(snapshot: FlowBookAuthoringSnapshot): void;
}

export function createFlowBookSessionStore(): FlowBookSessionStore {
  const store: FlowBookSessionStore = {
    state: {
      snapshot: null,
      book: null,
      page: null,
      lifecycle: "initial",
      dirty: false,
      dirtyUnit: null,
      saving: false,
      moveConflictPageId: null,
      dirtyPageIds: [],
    },
    dirtyUnit: "book",
    selectionRequest: 0,
    listeners: new Set(),
    createdPages: new Map(),
    deletedPages: new Map(),
    renamedPageIds: new Set(),
    pageSessions: new Map(),
    set(patch) {
      store.state = {
        ...store.state,
        ...patch,
        dirtyUnit: (patch.dirty ?? store.state.dirty) ? store.dirtyUnit : null,
      };
      store.state.dirtyPageIds = [
        ...[...store.pageSessions.entries()]
          .filter(([id, page]) => id !== store.state.page?.pageId && page.dirty)
          .map(([id]) => id),
        ...(store.state.dirtyUnit === "page" && store.state.page ? [store.state.page.pageId] : []),
      ];
      store.listeners.forEach((listener) => listener());
    },
    stageBookEdit(patch) {
      store.dirtyUnit = "book";
      store.set({ ...patch, lifecycle: "dirty", dirty: true });
    },
    replace(snapshot) {
      const { state } = store;
      const pendingDestination =
        state.moveConflictPageId &&
        state.moveConflictPageId !== state.page?.pageId &&
        snapshot.page?.body.pageId === state.page?.pageId &&
        store.pageSessions.get(state.moveConflictPageId)?.lifecycle === "conflicted"
          ? state.moveConflictPageId
          : null;
      store.createdPages.clear();
      store.deletedPages.clear();
      store.renamedPageIds.clear();
      store.dirtyUnit = "book";
      store.set({
        snapshot,
        book: snapshot.book ? structuredClone(snapshot.book.body) : null,
        page: snapshot.page ? structuredClone(snapshot.page.body) : null,
        lifecycle: snapshot.book ? "clean" : "empty",
        dirty: false,
        saving: false,
        moveConflictPageId: pendingDestination,
      });
    },
    canEditBook() {
      const { state } = store;
      return !state.saving && state.lifecycle !== "conflicted" && !(state.dirty && store.dirtyUnit === "page");
    },
    rememberPage() {
      const { state } = store;
      if (state.page && state.snapshot?.page?.body.pageId === state.page.pageId && state.dirtyUnit !== "book") {
        store.pageSessions.set(state.page.pageId, {
          page: state.page,
          lifecycle: state.lifecycle,
          dirty: state.dirty,
          baseline: state.snapshot.page,
        });
      }
    },
    activate(snapshot) {
      store.rememberPage();
      const cached = snapshot.page && store.pageSessions.get(snapshot.page.body.pageId);
      store.replace(snapshot);
      if (cached?.dirty || cached?.lifecycle === "conflicted") {
        store.dirtyUnit = "page";
        store.set({
          page: cached.page,
          lifecycle: cached.lifecycle,
          dirty: cached.dirty,
          snapshot: { ...snapshot, page: cached.baseline },
        });
      }
    },
  };
  return store;
}

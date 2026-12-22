import type { BookPageBody, FlowPageBody } from "@apeyron-engineering/shared-types";
import { FLOW_BOOK_MAX_ALL_PAGES, validateCompositionPage } from "@apeyron-engineering/shared-types";
import type { FlowBookAuthoringSession } from "@/features/studio-flow/session/flow-book-authoring-session";
import type { FlowBookSessionStore } from "@/features/studio-flow/session/flow-book-session-store";

type PageCommands = Pick<
  FlowBookAuthoringSession,
  | "createFirstPage"
  | "createPage"
  | "renamePage"
  | "canMovePage"
  | "movePage"
  | "deletePage"
  | "confirmDeletePage"
  | "updatePage"
>;

export function createFlowBookPageCommands(store: FlowBookSessionStore, createPageId: () => string): PageCommands {
  const canMovePage = (pageId: string, chapterId: string | null): boolean => {
    const { book } = store.state;
    if (!book?.pages.some((entry) => entry.id === pageId)) return false;
    const chapter = chapterId === null ? null : book.chapters.find((entry) => entry.id === chapterId);
    if (chapter === undefined) return false;
    return true;
  };
  const stagePageDeletion = (pageId: string): boolean => {
    const { state } = store;
    if (!store.canEditBook() || !state.book || state.page?.pageId !== pageId) return false;
    if (!store.createdPages.delete(pageId) && state.snapshot?.page?.body.pageId === pageId) {
      store.deletedPages.set(pageId, state.snapshot.page);
    }
    store.stageBookEdit({
      book: {
        ...state.book,
        pages: state.book.pages.filter((entry) => entry.id !== pageId),
      },
      page: null,
    });
    return true;
  };

  return {
    createFirstPage(label: string) {
      const { state } = store;
      if (!store.canEditBook() || !state.snapshot || state.book || state.page) return null;
      const pageId = createPageId();
      const page: FlowPageBody = {
        schemaVersion: 1,
        pageId,
        nodes: [],
        edges: [],
        viewport: { x: 0, y: 0, zoom: 1 },
      };
      store.stageBookEdit({
        book: {
          schemaVersion: 1,
          chapters: [],
          pages: [{ id: pageId, label, chapterId: null }],
        },
        page,
      });
      store.createdPages.set(pageId, page);
      return pageId;
    },
    createPage(chapterId = null, label = "New page", content) {
      const { book } = store.state;
      if (
        !store.canEditBook() ||
        !book ||
        book.pages.length >= FLOW_BOOK_MAX_ALL_PAGES ||
        (chapterId !== null && !book.chapters.some((entry) => entry.id === chapterId))
      )
        return null;
      const pageId = createPageId();
      if (book.pages.some((entry) => entry.id === pageId)) return null;
      const page: BookPageBody = {
        schemaVersion: 1,
        pageId,
        nodes: [],
        edges: [],
        viewport: { x: 0, y: 0, zoom: 1 },
        ...(content ? structuredClone(content) : {}),
      };
      if (validateCompositionPage(page).length) return null;
      store.createdPages.set(pageId, page);
      store.stageBookEdit({
        book: {
          ...book,
          pages: [...book.pages, { id: pageId, label, chapterId }],
        },
        page,
      });
      return pageId;
    },
    renamePage(pageId, label) {
      const { state } = store;
      if (!store.canEditBook() || !state.book || !label.trim()) return false;
      const index = state.book.pages.findIndex((entry) => entry.id === pageId);
      const page = state.book.pages[index];
      if (!page) return false;
      if (page.label === label) return true;
      const pages = [...state.book.pages];
      pages[index] = { ...page, label };
      if (state.snapshot?.book?.body.pages.find((entry) => entry.id === pageId)?.label === label)
        store.renamedPageIds.delete(pageId);
      else store.renamedPageIds.add(pageId);
      store.stageBookEdit({ book: { ...state.book, pages } });
      return true;
    },
    canMovePage,
    movePage(pageId, chapterId, index) {
      const { book } = store.state;
      if (!store.canEditBook() || !book || !canMovePage(pageId, chapterId)) return false;
      const page = book.pages.find((entry) => entry.id === pageId);
      if (!page) return false;
      const remaining = book.pages.filter((entry) => entry.id !== pageId);
      const target = remaining.filter((entry) => entry.chapterId === chapterId);
      target.splice(Math.max(0, Math.min(index, target.length)), 0, {
        ...page,
        chapterId,
      });
      const byChapter = new Map<string | null, typeof target>([[chapterId, target]]);
      const group = (id: string | null) => {
        const cached = byChapter.get(id);
        if (cached) return cached;
        const entries = remaining.filter((entry) => entry.chapterId === id);
        byChapter.set(id, entries);
        return entries;
      };
      const pages = [...group(null), ...book.chapters.flatMap((chapter) => group(chapter.id))];
      store.stageBookEdit({ book: { ...book, pages } });
      return true;
    },
    deletePage(pageId) {
      const { state } = store;
      if (!store.canEditBook() || !state.book || state.page?.pageId !== pageId) return null;
      const nodeCount = state.page.nodes.length;
      if (nodeCount > 0) return { deleted: false, impact: { nodeCount } };
      stagePageDeletion(pageId);
      return { deleted: true, impact: null };
    },
    confirmDeletePage(pageId) {
      return stagePageDeletion(pageId);
    },
    updatePage(page) {
      const { state } = store;
      if (
        !state.page ||
        state.saving ||
        state.lifecycle === "conflicted" ||
        (state.dirty && store.dirtyUnit === "book" && !store.createdPages.has(page.pageId)) ||
        page.pageId !== state.page.pageId ||
        validateCompositionPage(page).length > 0
      )
        return false;
      if (!state.dirty) store.dirtyUnit = "page";
      if (store.createdPages.has(page.pageId)) {
        store.createdPages.set(page.pageId, structuredClone(page));
      }
      store.set({
        page: structuredClone(page),
        lifecycle: "dirty",
        dirty: true,
      });
      return true;
    },
  };
}

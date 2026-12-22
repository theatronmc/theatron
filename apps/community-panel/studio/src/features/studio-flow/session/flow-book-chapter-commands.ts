import type { BookPageComponentDetail } from "@apeyron-engineering/shared-types";
import { DEFAULT_CHAPTER_ICON, FLOW_BOOK_MAX_CHAPTERS, withChapterColors } from "@apeyron-engineering/shared-types";
import {
  describeBlockingReferences,
  FlowBookSessionError,
} from "@/features/studio-flow/domain/flow-book-session-error";
import type { FlowBookAuthoringSession } from "@/features/studio-flow/session/flow-book-authoring-session";
import type { FlowBookSessionStore } from "@/features/studio-flow/session/flow-book-session-store";

type ChapterCommands = Pick<
  FlowBookAuthoringSession,
  "createChapter" | "renameChapter" | "setChapterStyle" | "reorderChapter" | "deleteChapter" | "confirmDeleteChapter"
>;

export function createFlowBookChapterCommands(
  store: FlowBookSessionStore,
  createChapterId: () => string,
): ChapterCommands {
  const removeChapter = (chapterId: string): boolean => {
    const { state } = store;
    if (!store.canEditBook() || !state.book || !state.book.chapters.some((entry) => entry.id === chapterId)) {
      return false;
    }
    const pageIds = new Set(state.book.pages.filter((entry) => entry.chapterId === chapterId).map((entry) => entry.id));
    const savedPages = new Map<string, BookPageComponentDetail>(
      [
        ...(state.snapshot?.questProjection?.pages ?? []),
        ...(state.snapshot?.questProjection?.characterPages ?? []),
      ].map((entry) => [entry.body.pageId, entry]),
    );
    if (state.snapshot?.page) savedPages.set(state.snapshot.page.body.pageId, state.snapshot.page);
    for (const pageId of pageIds) {
      if (!store.createdPages.has(pageId) && !savedPages.has(pageId)) {
        throw new FlowBookSessionError(
          "chapterPagesNotLoaded",
          "Couldn't load all of the chapter's pages. Reload and try again.",
        );
      }
    }
    const removedNodeIds = new Set(
      [...pageIds].flatMap(
        (pageId) =>
          (store.createdPages.get(pageId) ?? savedPages.get(pageId)?.body)?.nodes.map((node) => node.id) ?? [],
      ),
    );
    const references = (state.snapshot?.nodeReferences ?? []).filter(
      (reference) => !pageIds.has(reference.sourcePageId) && removedNodeIds.has(reference.targetNodeId),
    );
    if (references.length) {
      const list = describeBlockingReferences(references);
      throw new FlowBookSessionError("deleteBlocked", `Delete blocked. Fix and save the references first: ${list}.`, {
        list,
      });
    }
    for (const pageId of pageIds) {
      if (!store.createdPages.delete(pageId)) {
        const saved = savedPages.get(pageId);
        if (saved) store.deletedPages.set(pageId, saved);
      }
      store.renamedPageIds.delete(pageId);
    }
    store.stageBookEdit({
      book: {
        ...state.book,
        chapters: state.book.chapters.filter((entry) => entry.id !== chapterId),
        pages: state.book.pages.filter((entry) => !pageIds.has(entry.id)),
      },
      page: state.page && pageIds.has(state.page.pageId) ? null : state.page,
    });
    return true;
  };

  return {
    createChapter(label = "New chapter") {
      const { book } = store.state;
      if (!store.canEditBook() || !book || book.chapters.length >= FLOW_BOOK_MAX_CHAPTERS) return null;
      const chapterId = createChapterId();
      // Persist fallback colours before adding a chapter so existing colours stay stable.
      const chapters = withChapterColors([...book.chapters, { id: chapterId, label, icon: DEFAULT_CHAPTER_ICON }]);
      store.stageBookEdit({ book: { ...book, chapters } });
      return chapterId;
    },
    renameChapter(chapterId, label) {
      const { book } = store.state;
      if (!store.canEditBook() || !book || !label.trim()) return false;
      const index = book.chapters.findIndex((entry) => entry.id === chapterId);
      const chapter = book.chapters[index];
      if (!chapter) return false;
      const chapters = [...book.chapters];
      chapters[index] = { ...chapter, label };
      store.stageBookEdit({ book: { ...book, chapters } });
      return true;
    },
    setChapterStyle(chapterId, style) {
      const { book } = store.state;
      if (!store.canEditBook() || !book) return false;
      const index = book.chapters.findIndex((entry) => entry.id === chapterId);
      const target = book.chapters[index];
      if (!target || target.reserved) return false;
      const chapters = withChapterColors(book.chapters);
      const colored = chapters[index];
      if (!colored) return false;
      chapters[index] = { ...colored, ...style };
      store.stageBookEdit({ book: { ...book, chapters } });
      return true;
    },
    reorderChapter(chapterId, index) {
      const { book } = store.state;
      if (!store.canEditBook() || !book) return false;
      const current = book.chapters.findIndex((entry) => entry.id === chapterId);
      if (current < 0) return false;
      const chapters = [...book.chapters];
      const removed = chapters.splice(current, 1);
      chapters.splice(Math.max(0, Math.min(index, chapters.length)), 0, ...removed);
      store.stageBookEdit({ book: { ...book, chapters } });
      return true;
    },
    deleteChapter(chapterId) {
      const { book } = store.state;
      if (!store.canEditBook() || !book) return null;
      const pages = book.pages.filter((entry) => entry.chapterId === chapterId);
      if (!book.chapters.some((entry) => entry.id === chapterId)) return null;
      if (pages.length > 0) {
        return {
          deleted: false,
          impact: {
            pageCount: pages.length,
            pageLabels: pages.map((entry) => entry.label),
          },
        };
      }
      removeChapter(chapterId);
      return { deleted: true, impact: null };
    },
    confirmDeleteChapter(chapterId) {
      return removeChapter(chapterId);
    },
  };
}

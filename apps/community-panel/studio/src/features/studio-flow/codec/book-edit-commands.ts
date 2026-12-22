import {
  applyBookCommands,
  canonicalJson,
  chapterStyleOf,
  pageDraftAllocationCommands,
  type BookCommand,
  type BookPageBody,
  type FlowBookBody,
  type PageNodeCommandBatchRequest,
} from "@apeyron-engineering/shared-types";
import type { FlowBookAuthoringSnapshot } from "./flow-book-projection";

/** Translate organization and page creation into an atomic command batch. */
export function bookEditCommands(
  snapshot: FlowBookAuthoringSnapshot,
  book: FlowBookBody,
  createdPages: BookPageBody[],
  deletedPages: readonly { body: BookPageBody; lockVersion: number }[] = [],
): Omit<PageNodeCommandBatchRequest, "requestId"> | null {
  const previousBook = snapshot.book?.body ?? { schemaVersion: 1 as const, chapters: [], pages: [] };
  const ids = new Set(createdPages.map((page) => page.pageId));
  const target = { ...book, pages: book.pages.filter((entry) => !ids.has(entry.id)) };
  const bookCommands: BookCommand[] = [];
  let prospective = structuredClone(previousBook);
  const append = (command: BookCommand) => {
    bookCommands.push(command);
    prospective = applyBookCommands(prospective, [command], () =>
      command.type === "chapter.create" ? command.temporaryId : "",
    ).book;
  };
  for (const page of deletedPages) {
    if (
      target.pages.some((entry) => entry.id === page.body.pageId) ||
      !prospective.pages.some((entry) => entry.id === page.body.pageId)
    )
      return null;
    append({ type: "page.remove", pageId: page.body.pageId, expectedPageRevision: page.lockVersion });
  }
  for (const chapter of target.chapters) {
    const old = prospective.chapters.find((entry) => entry.id === chapter.id);
    if (!old) {
      if (chapter.reserved) return null;
      append({ type: "chapter.create", temporaryId: chapter.id, label: chapter.label, ...chapterStyleOf(chapter) });
    } else {
      if (old.reserved !== chapter.reserved) return null;
      if (old.label !== chapter.label) append({ type: "chapter.rename", chapterId: chapter.id, label: chapter.label });
      if (old.color !== chapter.color || old.icon !== chapter.icon)
        append({ type: "chapter.style", chapterId: chapter.id, ...chapterStyleOf(chapter) });
    }
  }
  for (const [index, chapter] of target.chapters.entries()) {
    if (prospective.chapters[index]?.id !== chapter.id) append({ type: "chapter.move", chapterId: chapter.id, index });
  }
  if (
    prospective.pages.length !== target.pages.length ||
    target.pages.some((page) => !prospective.pages.some((entry) => entry.id === page.id))
  )
    return null;
  const knownPages = [
    snapshot.page,
    ...(snapshot.questProjection?.pages ?? []),
    ...(snapshot.questProjection?.characterPages ?? []),
  ];
  for (const page of target.pages)
    if (prospective.pages.find((entry) => entry.id === page.id)!.label !== page.label) {
      const row = knownPages.find((row) => row?.body.pageId === page.id);
      if (!row) return null;
      append({ type: "page.rename", pageId: page.id, label: page.label, expectedPageRevision: row.lockVersion });
    }
  for (const chapterId of [null, ...target.chapters.map((chapter) => chapter.id)]) {
    for (const [index, page] of target.pages.filter((page) => page.chapterId === chapterId).entries()) {
      if (prospective.pages.filter((entry) => entry.chapterId === chapterId)[index]?.id !== page.id)
        append({ type: "page.move", pageId: page.id, chapterId, index });
    }
  }
  for (const chapter of prospective.chapters.filter(
    (entry) => !target.chapters.some((chapter) => chapter.id === entry.id),
  )) {
    if (prospective.pages.some((page) => page.chapterId === chapter.id)) return null;
    append({ type: "chapter.remove", chapterId: chapter.id });
  }
  if (canonicalJson(prospective) !== canonicalJson(target)) return null;
  if (!createdPages.length && !bookCommands.length) return null;
  const createPages: NonNullable<PageNodeCommandBatchRequest["createPages"]> = [];
  for (const page of createdPages) {
    const entry = book.pages.find((entry) => entry.id === page.pageId);
    if (!entry) return null;
    createPages.push({
      temporaryId: page.pageId,
      label: entry.label,
      chapterId: entry.chapterId,
      commands: pageDraftAllocationCommands({ ...page, viewport: { x: 0, y: 0, zoom: 1 }, nodes: [], edges: [] }, page),
    });
  }
  return {
    expectedBookRevision: snapshot.book?.lockVersion ?? 0,
    pages: [],
    ...(bookCommands.length ? { bookCommands } : {}),
    ...(createPages.length ? { createPages } : {}),
  };
}

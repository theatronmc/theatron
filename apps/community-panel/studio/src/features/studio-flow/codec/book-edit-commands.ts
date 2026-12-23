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

type CreatePages = NonNullable<PageNodeCommandBatchRequest["createPages"]>;
type KnownPage = { body: BookPageBody; lockVersion: number } | null | undefined;

interface BookCommandPlanner {
  readonly commands: BookCommand[];
  current(): FlowBookBody;
  append(command: BookCommand): void;
}

function createBookCommandPlanner(previousBook: FlowBookBody): BookCommandPlanner {
  const commands: BookCommand[] = [];
  let prospective = structuredClone(previousBook);
  return {
    commands,
    current: () => prospective,
    append(command) {
      commands.push(command);
      prospective = applyBookCommands(prospective, [command], () =>
        command.type === "chapter.create" ? command.temporaryId : "",
      ).book;
    },
  };
}

function planPageRemovals(
  planner: BookCommandPlanner,
  target: FlowBookBody,
  deletedPages: readonly { body: BookPageBody; lockVersion: number }[],
): boolean {
  for (const page of deletedPages) {
    if (
      target.pages.some((entry) => entry.id === page.body.pageId) ||
      !planner.current().pages.some((entry) => entry.id === page.body.pageId)
    )
      return false;
    planner.append({ type: "page.remove", pageId: page.body.pageId, expectedPageRevision: page.lockVersion });
  }
  return true;
}

function planChapterEdits(planner: BookCommandPlanner, target: FlowBookBody): boolean {
  for (const chapter of target.chapters) {
    const old = planner.current().chapters.find((entry) => entry.id === chapter.id);
    if (!old) {
      if (chapter.reserved) return false;
      planner.append({
        type: "chapter.create",
        temporaryId: chapter.id,
        label: chapter.label,
        ...chapterStyleOf(chapter),
      });
    } else {
      if (old.reserved !== chapter.reserved) return false;
      if (old.label !== chapter.label)
        planner.append({ type: "chapter.rename", chapterId: chapter.id, label: chapter.label });
      if (old.color !== chapter.color || old.icon !== chapter.icon)
        planner.append({ type: "chapter.style", chapterId: chapter.id, ...chapterStyleOf(chapter) });
    }
  }
  for (const [index, chapter] of target.chapters.entries()) {
    if (planner.current().chapters[index]?.id !== chapter.id)
      planner.append({ type: "chapter.move", chapterId: chapter.id, index });
  }
  return true;
}

function planPageEdits(planner: BookCommandPlanner, target: FlowBookBody, knownPages: readonly KnownPage[]): boolean {
  const before = planner.current();
  if (
    before.pages.length !== target.pages.length ||
    target.pages.some((page) => !before.pages.some((entry) => entry.id === page.id))
  )
    return false;
  for (const page of target.pages)
    if (planner.current().pages.find((entry) => entry.id === page.id)?.label !== page.label) {
      const row = knownPages.find((row) => row?.body.pageId === page.id);
      if (!row) return false;
      planner.append({
        type: "page.rename",
        pageId: page.id,
        label: page.label,
        expectedPageRevision: row.lockVersion,
      });
    }
  for (const chapterId of [null, ...target.chapters.map((chapter) => chapter.id)]) {
    for (const [index, page] of target.pages.filter((page) => page.chapterId === chapterId).entries()) {
      if (planner.current().pages.filter((entry) => entry.chapterId === chapterId)[index]?.id !== page.id)
        planner.append({ type: "page.move", pageId: page.id, chapterId, index });
    }
  }
  return true;
}

function planChapterRemovals(planner: BookCommandPlanner, target: FlowBookBody): boolean {
  for (const chapter of planner
    .current()
    .chapters.filter((entry) => !target.chapters.some((chapter) => chapter.id === entry.id))) {
    if (planner.current().pages.some((page) => page.chapterId === chapter.id)) return false;
    planner.append({ type: "chapter.remove", chapterId: chapter.id });
  }
  return true;
}

function indexBeforeSavedPage(
  pages: FlowBookBody["pages"],
  entry: FlowBookBody["pages"][number],
  created: ReadonlyMap<string, BookPageBody>,
): number | undefined {
  const chapter = pages.filter((page) => page.chapterId === entry.chapterId);
  const position = chapter.indexOf(entry);
  return chapter.slice(position + 1).some((page) => !created.has(page.id)) ? position : undefined;
}

function createPageCommands(book: FlowBookBody, createdPages: BookPageBody[]): CreatePages | null {
  const drafts = new Map(createdPages.map((page) => [page.pageId, page]));
  const createPages: CreatePages = [];
  for (const entry of book.pages) {
    const page = drafts.get(entry.id);
    if (!page) continue;
    const index = indexBeforeSavedPage(book.pages, entry, drafts);
    createPages.push({
      temporaryId: page.pageId,
      label: entry.label,
      chapterId: entry.chapterId,
      ...(index === undefined ? {} : { index }),
      commands: pageDraftAllocationCommands({ ...page, viewport: { x: 0, y: 0, zoom: 1 }, nodes: [], edges: [] }, page),
    });
  }
  return createPages.length === createdPages.length ? createPages : null;
}

export function bookEditCommands(
  snapshot: FlowBookAuthoringSnapshot,
  book: FlowBookBody,
  createdPages: BookPageBody[],
  deletedPages: readonly { body: BookPageBody; lockVersion: number }[] = [],
): Omit<PageNodeCommandBatchRequest, "requestId"> | null {
  const previousBook = snapshot.book?.body ?? { schemaVersion: 1 as const, chapters: [], pages: [] };
  const ids = new Set(createdPages.map((page) => page.pageId));
  const target = { ...book, pages: book.pages.filter((entry) => !ids.has(entry.id)) };
  const planner = createBookCommandPlanner(previousBook);
  const knownPages = [
    snapshot.page,
    ...(snapshot.questProjection?.pages ?? []),
    ...(snapshot.questProjection?.characterPages ?? []),
  ];
  if (
    !planPageRemovals(planner, target, deletedPages) ||
    !planChapterEdits(planner, target) ||
    !planPageEdits(planner, target, knownPages) ||
    !planChapterRemovals(planner, target)
  )
    return null;
  if (canonicalJson(planner.current()) !== canonicalJson(target)) return null;
  const bookCommands = planner.commands;
  if (!createdPages.length && !bookCommands.length) return null;
  const createPages = createPageCommands(book, createdPages);
  if (!createPages) return null;
  return {
    expectedBookRevision: snapshot.book?.lockVersion ?? 0,
    pages: [],
    ...(bookCommands.length ? { bookCommands } : {}),
    ...(createPages.length ? { createPages } : {}),
  };
}

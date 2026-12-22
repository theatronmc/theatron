import { chapterStyleOf, type ChapterStyle, type FlowBookBody } from "../authoring";

/** Organization changes carry no node payload and never change a page's meaning. */
export type BookCommand =
  | ({ type: "chapter.create"; temporaryId: string; label: string } & ChapterStyle)
  | { type: "chapter.rename"; chapterId: string; label: string }
  | ({ type: "chapter.style"; chapterId: string } & ChapterStyle)
  | { type: "chapter.move"; chapterId: string; index: number }
  | { type: "chapter.remove"; chapterId: string }
  | { type: "page.remove"; pageId: string; expectedPageRevision: number }
  | { type: "page.rename"; pageId: string; label: string; expectedPageRevision: number }
  | { type: "page.move"; pageId: string; chapterId: string | null; index: number };

export class BookCommandError extends Error {
  constructor(
    public readonly commandIndex: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

type Fail = (code: string, message: string) => never;

interface BookCommandState {
  book: FlowBookBody;
  createdChapters: Array<{ temporaryId: string; chapterId: string }>;
  resolveChapter: (id: string) => string;
  newId: () => string;
}

type ChapterTargetCommand = Extract<
  BookCommand,
  { type: "page.move" | "chapter.rename" | "chapter.style" | "chapter.move" | "chapter.remove" }
>;

function createChapter(
  { book, createdChapters, newId }: BookCommandState,
  command: Extract<BookCommand, { type: "chapter.create" }>,
  fail: Fail,
) {
  if (
    createdChapters.some((entry) => entry.temporaryId === command.temporaryId) ||
    book.chapters.some((chapter) => chapter.id === command.temporaryId)
  )
    fail("temporary-id-reused", "The chapter's temporary name must be unique.");
  const chapterId = newId();
  createdChapters.push({ temporaryId: command.temporaryId, chapterId });
  book.chapters.push({ id: chapterId, label: command.label.trim(), ...chapterStyleOf(command) });
}

function removePage(book: FlowBookBody, command: Extract<BookCommand, { type: "page.remove" }>, fail: Fail) {
  if (!book.pages.some((page) => page.id === command.pageId)) fail("page-missing", "Page not found.");
  book.pages = book.pages.filter((page) => page.id !== command.pageId);
}

function renamePage(book: FlowBookBody, command: Extract<BookCommand, { type: "page.rename" }>, fail: Fail) {
  const page = book.pages.find((entry) => entry.id === command.pageId);
  if (!page) fail("page-missing", "Page not found.");
  page.label = command.label.trim();
}

function movePage(
  book: FlowBookBody,
  command: Extract<BookCommand, { type: "page.move" }>,
  chapterId: string | null,
  fail: Fail,
) {
  const page = book.pages.find((page) => page.id === command.pageId);
  if (!page) fail("page-missing", "Page not found.");
  const remaining = book.pages.filter((page) => page.id !== command.pageId);
  const target = remaining.filter((page) => page.chapterId === chapterId);
  target.splice(Math.min(command.index, target.length), 0, { ...page, chapterId });
  const group = (id: string | null) => (id === chapterId ? target : remaining.filter((page) => page.chapterId === id));
  book.pages = [...group(null), ...book.chapters.flatMap((chapter) => group(chapter.id))];
}

function applyChapterTargetCommand(
  { book, resolveChapter }: BookCommandState,
  command: ChapterTargetCommand,
  fail: Fail,
) {
  const chapterId = command.chapterId === null ? null : resolveChapter(command.chapterId);
  const chapterIndex = book.chapters.findIndex((chapter) => chapter.id === chapterId);
  const chapter = book.chapters[chapterIndex];
  if (chapterId !== null && !chapter) fail("chapter-missing", "Chapter not found.");
  if (command.type === "page.move") {
    movePage(book, command, chapterId, fail);
    return;
  }
  if (!chapter) fail("chapter-missing", "Chapter not found.");
  if (command.type === "chapter.rename") chapter.label = command.label.trim();
  else if (command.type === "chapter.style") {
    if (chapter.reserved) fail("chapter-reserved", "A reserved chapter has a fixed colour and icon.");
    Object.assign(chapter, chapterStyleOf(command));
  } else if (command.type === "chapter.move") {
    book.chapters.splice(chapterIndex, 1);
    book.chapters.splice(Math.min(command.index, book.chapters.length), 0, chapter);
  } else {
    if (book.pages.some((page) => page.chapterId === chapterId))
      fail("chapter-not-empty", "Move the pages before deleting the chapter.");
    book.chapters.splice(chapterIndex, 1);
  }
}

/** Called after receipt lookup. A chapter can be removed only after its pages have been moved out. */
export function applyBookCommands(input: FlowBookBody, commands: readonly BookCommand[], newId: () => string) {
  const book = structuredClone(input);
  const createdChapters: BookCommandState["createdChapters"] = [];
  const resolveChapter = (id: string) => createdChapters.find((entry) => entry.temporaryId === id)?.chapterId ?? id;
  const state: BookCommandState = { book, createdChapters, resolveChapter, newId };
  for (const [index, command] of commands.entries()) {
    const fail: Fail = (code, message) => {
      throw new BookCommandError(index, code, message);
    };
    if (command.type === "chapter.create") createChapter(state, command, fail);
    else if (command.type === "page.remove") removePage(book, command, fail);
    else if (command.type === "page.rename") renamePage(book, command, fail);
    else applyChapterTargetCommand(state, command, fail);
  }
  return { book, createdChapters, resolveChapter };
}

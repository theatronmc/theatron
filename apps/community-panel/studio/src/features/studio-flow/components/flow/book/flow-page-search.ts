import type { BookState } from "@/features/studio-flow/components/flow/book/flow-book-view-model";

export function searchFlowPages(book: BookState, query: string, keptChapterId: string | null) {
  const needle = query.trim().toLocaleLowerCase();
  const matches = (label: string) => label.toLocaleLowerCase().includes(needle);
  const named = new Set(
    book.chapters.filter((chapter) => chapter.id === keptChapterId || matches(chapter.label)).map((entry) => entry.id),
  );
  const pages = book.pages.filter(
    (page) => matches(page.label) || (page.chapterId !== null && named.has(page.chapterId)),
  );
  const chapters = book.chapters.filter(
    (chapter) => named.has(chapter.id) || pages.some((page) => page.chapterId === chapter.id),
  );
  return { searching: needle !== "", pages, chapters, noMatches: !pages.length && !chapters.length && needle !== "" };
}

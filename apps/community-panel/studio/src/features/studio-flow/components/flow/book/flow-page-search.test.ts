import { expect, test } from "bun:test";
import type { FlowBookBody } from "@apeyron-engineering/shared-types";
import { searchFlowPages } from "./flow-page-search";

const book: FlowBookBody = {
  schemaVersion: 1,
  chapters: [
    { id: "harbour", label: "Harbour" },
    { id: "mines", label: "Mines" },
    { id: "empty", label: "Lighthouse" },
  ],
  pages: [
    { id: "docks", label: "Docks", chapterId: "harbour" },
    { id: "shaft", label: "Deep shaft", chapterId: "mines" },
    { id: "intro", label: "Intro", chapterId: null },
  ],
};
const found = (query: string, keptChapterId: string | null = null) => {
  const result = searchFlowPages(book, query, keptChapterId);
  return {
    chapters: result.chapters.map((chapter) => chapter.id),
    pages: result.pages.map((page) => page.id),
    noMatches: result.noMatches,
  };
};

test("an empty search shows the whole book", () => {
  expect(searchFlowPages(book, "  ", null).searching).toBe(false);
  expect(found("  ")).toEqual({
    chapters: ["harbour", "mines", "empty"],
    pages: ["docks", "shaft", "intro"],
    noMatches: false,
  });
});

test("search matches page and chapter names without case", () => {
  expect(found("SHAFT")).toEqual({ chapters: ["mines"], pages: ["shaft"], noMatches: false });
  expect(found("harb")).toEqual({ chapters: ["harbour"], pages: ["docks"], noMatches: false });
  expect(found("intro")).toEqual({ chapters: [], pages: ["intro"], noMatches: false });
  expect(found("light")).toEqual({ chapters: ["empty"], pages: [], noMatches: false });
});

test("search says when nothing matches", () => {
  expect(found("castle")).toEqual({ chapters: [], pages: [], noMatches: true });
});

test("the chapter being renamed stays listed with its pages", () => {
  expect(found("shaft", "harbour")).toEqual({
    chapters: ["harbour", "mines"],
    pages: ["docks", "shaft"],
    noMatches: false,
  });
});

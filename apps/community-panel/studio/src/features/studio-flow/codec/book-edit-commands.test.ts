import { describe, expect, test } from "bun:test";
import type { BookPageBody, FlowBookBody } from "@apeyron-engineering/shared-types";
import { bookEditCommands } from "./book-edit-commands";
import type { FlowBookAuthoringSnapshot } from "./flow-book-projection";

const chapters = [
  { id: "intro", label: "Intro" },
  { id: "finale", label: "Finale" },
];

const entry = (id: string, chapterId: string | null) => ({ id, label: id, chapterId });

const emptyPage = (pageId: string): BookPageBody => ({
  schemaVersion: 1,
  pageId,
  viewport: { x: 0, y: 0, zoom: 1 },
  nodes: [],
  edges: [],
});

function snapshotOf(pages: FlowBookBody["pages"]): FlowBookAuthoringSnapshot {
  const body: FlowBookBody = { schemaVersion: 1, chapters, pages };
  return {
    compositionId: "composition",
    revision: "1",
    book: { lockVersion: 3, body } as FlowBookAuthoringSnapshot["book"],
    page: null,
  };
}

function creations(saved: FlowBookBody["pages"], edited: FlowBookBody["pages"], created: string[]) {
  const commands = bookEditCommands(
    snapshotOf(saved),
    { schemaVersion: 1, chapters, pages: edited },
    created.map(emptyPage),
  );
  return commands?.createPages?.map(({ temporaryId, index }) => ({ temporaryId, index }));
}

describe("bookEditCommands places new pages", () => {
  const loose = entry("loose", null);
  const opening = entry("opening", "intro");
  const ending = entry("ending", "intro");
  const credits = entry("credits", "finale");
  const saved = [loose, opening, ending, credits];

  test("with their position in the chapter when a saved page of that chapter follows", () => {
    const edited = [loose, entry("first", "intro"), opening, entry("middle", "intro"), ending, credits];

    expect(creations(saved, edited, ["first", "middle"])).toEqual([
      { temporaryId: "first", index: 0 },
      { temporaryId: "middle", index: 2 },
    ]);
  });

  test("without a position when only new pages or other chapters follow", () => {
    const edited = [loose, opening, ending, entry("fourth", "intro"), entry("fifth", "intro"), credits];
    const commands = bookEditCommands(snapshotOf(saved), { schemaVersion: 1, chapters, pages: edited }, [
      emptyPage("fourth"),
      emptyPage("fifth"),
    ]);

    expect(commands?.createPages).toEqual([
      { temporaryId: "fourth", label: "fourth", chapterId: "intro", commands: [] },
      { temporaryId: "fifth", label: "fifth", chapterId: "intro", commands: [] },
    ]);
  });

  test("among the unfiled pages when they have no chapter", () => {
    const edited = [entry("note", null), loose, entry("memo", null), opening, ending, credits];

    expect(creations(saved, edited, ["note", "memo"])).toEqual([
      { temporaryId: "note", index: 0 },
      { temporaryId: "memo", index: undefined },
    ]);
  });

  test("in the order of the Book, whatever order they were created in", () => {
    const edited = [loose, entry("first", "intro"), entry("second", "intro"), opening, ending, credits];

    expect(creations(saved, edited, ["second", "first"])).toEqual([
      { temporaryId: "first", index: 0 },
      { temporaryId: "second", index: 1 },
    ]);
  });

  test("counting the pages reordered in the same save", () => {
    const edited = [loose, ending, entry("between", "intro"), opening, credits];

    expect(creations(saved, edited, ["between"])).toEqual([{ temporaryId: "between", index: 1 }]);
  });
});

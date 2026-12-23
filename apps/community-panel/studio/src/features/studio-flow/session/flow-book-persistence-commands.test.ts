import { expect, test } from "bun:test";
import type { FlowBookAuthoringSnapshot } from "@/features/studio-flow/codec/flow-book-projection";
import { createFlowBookAuthoringSession } from "./flow-book-authoring-session";

const empty: FlowBookAuthoringSnapshot = { compositionId: "composition", revision: "1", book: null, page: null };

test("an edit made while a plain reload is loading is kept", async () => {
  let release = () => {};
  let loads = 0;
  const session = createFlowBookAuthoringSession({
    adapter: {
      load: async () => {
        loads += 1;
        if (loads > 1) await new Promise<void>((resolve) => (release = resolve));
        return empty;
      },
      save: async () => empty,
    },
    createPageId: () => "page-1",
  });
  await session.load();
  const reloading = session.reload();
  session.createFirstPage("Arrival");
  release();
  await reloading;
  expect(session.getState().dirty).toBe(true);
  expect(session.getState().book?.pages.map((page) => page.label)).toEqual(["Arrival"]);
});

test("a reload the author confirmed discards the draft", async () => {
  const session = createFlowBookAuthoringSession({
    adapter: { load: async () => empty, save: async () => empty },
    createPageId: () => "page-1",
  });
  await session.load();
  session.createFirstPage("Arrival");
  await session.reload();
  expect(session.getState()).toMatchObject({ dirty: false, book: null });
});

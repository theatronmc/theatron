import { expect, test } from "bun:test";
import { FLOW_BOOK_CANVAS_LIMITS, newNpcPage, type FlowPageBody } from "@apeyron-engineering/shared-types";
import type { FlowBookAuthoringSnapshot } from "@/features/studio-flow/codec/flow-book-projection";
import { link, node, pageOf } from "@/features/studio-flow/utils/page-test-support";
import { present } from "@/lib/test-support";
import { createFlowBookAuthoringSession } from "./flow-book-authoring-session";

async function emptySession() {
  const snapshot = { compositionId: "composition", revision: "1", book: null, page: null };
  let id = 0;
  const session = createFlowBookAuthoringSession({
    adapter: { load: async () => snapshot, save: async () => snapshot },
    createPageId: () => `page-${++id}`,
    createChapterId: () => "chapter-1",
  });
  await session.load();
  return session;
}

test("a new page goes to the top of its chapter and leaves the other pages in place", async () => {
  const session = await emptySession();
  session.createFirstPage("Unfiled");
  session.createChapter("Harbour");
  session.createPage("chapter-1", "Older");
  session.createPage(null, "Loose");
  session.createPage("chapter-1", "Newest");
  expect(session.getState().book?.pages.map((page) => page.label)).toEqual(["Unfiled", "Newest", "Older", "Loose"]);
  expect(session.getState().page?.pageId).toBe("page-4");
});

async function sessionHolding(body: FlowPageBody) {
  const component = { id: "component", lockVersion: 1, label: "Page" };
  const snapshot = {
    compositionId: "composition",
    revision: "1",
    book: {
      ...component,
      body: { schemaVersion: 1, chapters: [], pages: [{ id: body.pageId, label: "Page", chapterId: null }] },
    },
    page: { ...component, body },
  } as unknown as FlowBookAuthoringSnapshot;
  const session = createFlowBookAuthoringSession({
    adapter: { load: async () => snapshot, save: async () => snapshot },
  });
  await session.load();
  return session;
}

const loop = [link("a", "b"), link("b", "a")];
const looping = pageOf(
  [node("join", "event.player-join"), ...["a", "b", "c"].map((id) => node(id, "action.message"))],
  loop,
);

test("a page that already holds a loop can still be connected elsewhere and repaired", async () => {
  const session = await sessionHolding(looping);
  expect(session.updatePage({ ...looping, edges: [...loop, link("join", "c")] })).toBe(true);
  expect(session.updatePage({ ...looping, edges: [link("a", "b"), link("join", "c")] })).toBe(true);
});

test("an edit that adds a problem is refused, on a sound page and on one that already has another", async () => {
  const sound = { ...looping, edges: [link("a", "b")] };
  expect((await sessionHolding(sound)).updatePage({ ...sound, edges: loop })).toBe(false);
  const missing = link("join", "nowhere");
  expect((await sessionHolding(looping)).updatePage({ ...looping, edges: [...loop, missing] })).toBe(false);
});

function npcPage(): FlowPageBody {
  let ids = 0;
  const content = newNpcPage({
    label: "Mira",
    key: "npc:mira",
    newId: () => `npc-${++ids}`,
    placement: { world: "minecraft:overworld", position: { x: 0, y: 64, z: 0 } },
  });
  return { ...pageOf([]), ...content } as unknown as FlowPageBody;
}

test("a page with two problems can be repaired one at a time", async () => {
  const sound = npcPage();
  expect(sound.edges).toHaveLength(2);
  for (const edge of sound.edges) {
    const session = await sessionHolding({ ...sound, edges: [] });
    expect(session.updatePage({ ...sound, edges: [edge] })).toBe(true);
    expect(session.updatePage(sound)).toBe(true);
  }
});

test("a loop on the page does not hide that an edit cuts an NPC off from its trigger", async () => {
  const sound = npcPage();
  const messages = [node("a", "action.message"), node("b", "action.message")];
  const page = { ...sound, nodes: [...sound.nodes, ...messages], edges: [...sound.edges, ...loop] };
  expect((await sessionHolding(page)).updatePage({ ...page, edges: loop })).toBe(false);
});

test("an edit that closes no loop is accepted on a page with overlapping loops", async () => {
  const nodes = [node("j", "event.player-join"), ...["c", "a", "b"].map((id) => node(id, "action.message"))];
  const loops = [link("a", "b"), link("b", "c"), link("c", "a"), link("c", "b")];
  const page = pageOf(nodes, loops);
  expect((await sessionHolding(page)).updatePage({ ...page, edges: [...loops, link("j", "a")] })).toBe(true);
});

test("an edit that swaps one problem for another of the same kind is refused", async () => {
  const sound = npcPage();
  const trigger = present(sound.nodes.find((entry) => entry.nodeType === "event.npc-right-click"));
  const bound = present(sound.edges.find((edge) => edge.target === trigger.id));
  const spare = { ...trigger, id: "spare" };
  const page = { ...sound, nodes: [...sound.nodes, spare] };
  const twice = { ...page, edges: [...page.edges, { ...bound, id: "spare-bound", target: "spare" }] };
  expect((await sessionHolding(page)).updatePage(twice)).toBe(false);
  const swapped = { ...sound, edges: sound.edges.filter((edge) => edge !== bound) };
  expect((await sessionHolding(page)).updatePage(swapped)).toBe(false);
  expect((await sessionHolding(page)).updatePage(sound)).toBe(true);
});

test("a loop can be opened when a path too long hides behind it", async () => {
  const chain = Array.from({ length: FLOW_BOOK_CANVAS_LIMITS.graphDepth + 2 }, (_, index) =>
    node(`m${index}`, "action.message"),
  );
  const links = chain.slice(1).map((entry, index) => link(`m${index}`, entry.id));
  const page = pageOf(
    [node("a", "action.message"), node("b", "action.message"), ...chain],
    [...loop, link("b", "m0"), ...links],
  );
  const opened = { ...page, edges: page.edges.filter((edge) => edge.id !== "b-a") };
  expect((await sessionHolding(page)).updatePage(opened)).toBe(true);
  expect((await sessionHolding(opened)).updatePage({ ...opened, edges: opened.edges.slice(1) })).toBe(true);
});

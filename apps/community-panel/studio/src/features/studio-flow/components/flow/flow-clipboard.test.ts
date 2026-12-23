import { expect, test } from "bun:test";
import { newNpcPage, npcTrigger, type FlowPageBody } from "@apeyron-engineering/shared-types";
import { link, node, pageOf } from "@/features/studio-flow/utils/page-test-support";
import { compareStrings } from "@/lib/compare-strings";
import { present } from "@/lib/test-support";
import { copyFlowSelection, pasteFlowSelection } from "./flow-clipboard";

function pasted(source: FlowPageBody, into: FlowPageBody): FlowPageBody {
  const text = copyFlowSelection(source, new Set(source.nodes.map((entry) => entry.id)), "composition");
  return present(pasteFlowSelection(text, into, "composition", { x: 40, y: 40 }));
}

test("a pasted trigger and its Quest reward both stay and the connection that cannot work is dropped", () => {
  const source = pageOf(
    [node("trigger", "event.region-enter"), node("reward", "action.quest-reward-item")],
    [link("trigger", "reward")],
  );
  const next = pasted(source, pageOf([]));
  expect(next.nodes.map((entry) => entry.nodeType).sort(compareStrings)).toEqual([
    "action.quest-reward-item",
    "event.region-enter",
  ]);
  expect(next.edges).toEqual([]);
});

test("a pasted connection that can work is kept", () => {
  const source = pageOf(
    [node("trigger", "event.region-enter"), node("message", "action.message")],
    [link("trigger", "message")],
  );
  const next = pasted(source, pageOf([]));
  expect(next.nodes).toHaveLength(2);
  expect(next.edges).toHaveLength(1);
});

test("a pasted node joins the connections already on the page without disturbing them", () => {
  const existing = pageOf(
    [node("old-trigger", "event.region-enter"), node("old-message", "action.message")],
    [link("old-trigger", "old-message")],
  );
  const source = pageOf(
    [node("reward", "action.quest-reward-item"), node("message", "action.message")],
    [link("reward", "message")],
  );
  const next = pasted(source, existing);
  expect(next.nodes).toHaveLength(4);
  expect(next.edges).toHaveLength(2);
});

const newId = () => crypto.randomUUID();
const npcPage = (label: string) =>
  newNpcPage({ label, key: `npc:${label.toLowerCase()}`, newId }) as unknown as FlowPageBody;

test("a chain copied from an NPC page keeps every node on another NPC page, drops the refused connection and joins the NPC there", () => {
  const source = npcPage("Mira");
  const trigger = {
    ...node("trigger", "event.npc-left-click"),
    config: { ...npcTrigger("event.npc-left-click")?.defaultConfig },
  };
  const chain = pageOf(
    [trigger, node("message", "action.message"), node("reward", "action.quest-reward-item")],
    [link("trigger", "message"), link("message", "reward")],
  );
  const into = npcPage("Bruno");
  const next = pasted({ ...source, ...chain }, into);
  const added = next.nodes.slice(into.nodes.length);
  expect(added.map((entry) => entry.nodeType)).toEqual(chain.nodes.map((entry) => entry.nodeType));
  const copiedTrigger = present(added[0]);
  const copiedMessage = present(added[1]);
  const npc = present(into.nodes.find((entry) => entry.nodeType === "npc"));
  expect(next.edges.slice(into.edges.length).map((edge) => [edge.source, edge.target])).toEqual([
    [npc.id, copiedTrigger.id],
    [copiedTrigger.id, copiedMessage.id],
  ]);
});

test("a pasted NPC becomes an NPC of its own", () => {
  const page = npcPage("Mira");
  const next = pasted(page, page);
  const keys = next.nodes.filter((entry) => entry.nodeType === "npc").map((entry) => entry.config.key);
  expect(new Set(keys).size).toBe(2);
});

test("a second trigger of the same kind for one NPC is refused with the reason", () => {
  const page = npcPage("Mira");
  const trigger = present(page.nodes.find((entry) => entry.nodeType.startsWith("event.npc-")));
  const text = copyFlowSelection(page, new Set([trigger.id]), "composition");
  expect(() => pasteFlowSelection(text, page, "composition", { x: 0, y: 0 })).toThrow("already has");
});

test("an event copied with the Quest it listens to listens to the copy", () => {
  const quest = node("quest", "quest");
  const started = node("started", "event.quest-started");
  const source = pageOf([
    { ...quest, config: { ...quest.config, questKey: "quest:original", publicAlias: "original" } },
    { ...started, config: { ...started.config, questKey: "quest:original" } },
  ]);
  const [copiedQuest, copiedEvent] = pasted(source, pageOf([])).nodes;
  expect(copiedQuest?.config.questKey).not.toBe("quest:original");
  expect(copiedEvent?.config.questKey).toBe(present(copiedQuest).config.questKey);
});

test("a pasted If / Else keeps one of the two conditions an old page wired to it", () => {
  const source = pageOf(
    [node("gate", "condition.gate"), node("first", "condition.comparison"), node("second", "condition.comparison")],
    [link("first", "gate"), link("second", "gate")],
  );
  const next = pasted(source, pageOf([]));
  expect(next.nodes).toHaveLength(3);
  expect(next.edges).toHaveLength(1);
});

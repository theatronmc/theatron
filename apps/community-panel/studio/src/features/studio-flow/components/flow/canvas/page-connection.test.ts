import { expect, test } from "bun:test";
import { FLOW_BOOK_CANVAS_LIMITS, type FlowPageEdge } from "@apeyron-engineering/shared-types";
import { link, node, pageOf } from "@/features/studio-flow/utils/page-test-support";
import { compatibleHandles, handleKey } from "./page-connection";

const nodes = [
  node("trigger", "event.npc-right-click"),
  node("message", "action.message"),
  node("reward", "action.quest-reward-item"),
  node("join", "event.player-join"),
];

test("a connection dragged from an NPC trigger highlights the inputs that can run under it and no others", () => {
  const targets = compatibleHandles(pageOf(nodes), { nodeId: "trigger", handleId: "out", handleType: "source" });
  expect([...targets]).toEqual([handleKey("message", "target", "in")]);
});

test("a connection dragged from an input highlights the outputs that can feed it", () => {
  const sources = compatibleHandles(pageOf(nodes), { nodeId: "message", handleId: "in", handleType: "target" });
  expect(sources.has(handleKey("trigger", "source", "out"))).toBe(true);
  expect(sources.has(handleKey("join", "source", "out"))).toBe(true);
  expect(sources.has(handleKey("message", "source", "out"))).toBe(false);
});

test("a problem elsewhere on the page does not remove a compatible handle", () => {
  const stray: FlowPageEdge = { id: "stray", source: "join", sourcePort: "out", target: "trigger", targetPort: "in" };
  const targets = compatibleHandles(pageOf(nodes, [stray]), {
    nodeId: "trigger",
    handleId: "out",
    handleType: "source",
  });
  expect(targets.has(handleKey("message", "target", "in"))).toBe(true);
});

test("a connection the page would refuse is not highlighted, so no lit port ignores the drop", () => {
  const pickup = node("pickup", "event.item-pickup");
  const heal = node("heal", "action.heal");
  const fromEvent = { ...heal, config: { ...heal.config, amount: { kind: "event", key: "amount" } } };
  const breaking = node("break", "event.block-break");
  const page = pageOf([pickup, fromEvent, breaking], [link("pickup", "heal")]);
  const lit = compatibleHandles(page, { nodeId: "break", handleId: "out", handleType: "source" });
  expect(lit.has(handleKey("heal", "target", "in"))).toBe(false);
});

test("a path that would grow past the depth limit is not highlighted", () => {
  const chain = Array.from({ length: FLOW_BOOK_CANVAS_LIMITS.graphDepth }, (_, index) =>
    node(`m${index}`, "action.message"),
  );
  const links = chain.slice(1).map((entry, index) => link(`m${index}`, entry.id));
  const lit = compatibleHandles(pageOf([node("join", "event.player-join"), ...chain], links), {
    nodeId: "join",
    handleId: "out",
    handleType: "source",
  });
  expect(lit.has(handleKey("m0", "target", "in"))).toBe(false);
  expect(lit.has(handleKey("m1", "target", "in"))).toBe(true);
});

test("an If / Else that already reads a condition does not take a second one", () => {
  const gate = node("gate", "condition.gate");
  const [first, second] = [node("first", "condition.comparison"), node("second", "condition.comparison")];
  const from = { nodeId: "second", handleId: "out", handleType: "source" } as const;
  const input = handleKey("gate", "target", "in");
  expect(compatibleHandles(pageOf([gate, first, second]), from).has(input)).toBe(true);
  expect(compatibleHandles(pageOf([gate, first, second], [link("first", "gate")]), from).has(input)).toBe(false);
});

import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { ReactFlowProvider, type Connection } from "@xyflow/react";
import { type FlowPageBody } from "@apeyron-engineering/shared-types";
import { link, node, pageOf } from "@/features/studio-flow/utils/page-test-support";
import { present } from "@/lib/test-support";
import { usePageCanvasConnection } from "./use-page-canvas-connection";

function run(source: string, target: string): Connection {
  return { source, sourceHandle: "out", target, targetHandle: "in" };
}

function mount(page: FlowPageBody) {
  const changes: FlowPageBody[] = [];
  let hook: ReturnType<typeof usePageCanvasConnection> | undefined;
  function Probe() {
    hook = usePageCanvasConnection({
      page,
      onChange: (next) => {
        changes.push(next);
        return true;
      },
      setConnectionError: () => undefined,
    });
    return null;
  }
  renderToStaticMarkup(
    <ReactFlowProvider>
      <Probe />
    </ReactFlowProvider>,
  );
  return { changes, connection: present(hook) };
}

const trigger = node("trigger", "event.npc-right-click");
const message = node("message", "action.message");
const reward = node("reward", "action.quest-reward-item");

test("a connection to a node the Root can run is valid and is added", () => {
  const { changes, connection } = mount(pageOf([trigger, message]));
  expect(connection.isValidConnection(run("trigger", "message"))).toBe(true);
  connection.connect(run("trigger", "message"));
  expect(changes).toHaveLength(1);
  expect(changes[0]?.edges.map((edge) => [edge.source, edge.target])).toEqual([["trigger", "message"]]);
});

test("an NPC trigger to a Quest reward is invalid and creates nothing", () => {
  const { changes, connection } = mount(pageOf([trigger, reward]));
  expect(connection.isValidConnection(run("trigger", "reward"))).toBe(false);
  connection.connect(run("trigger", "reward"));
  expect(changes).toHaveLength(0);
});

test("a problem elsewhere on the page does not block a valid connection", () => {
  const brokenElsewhere = [node("join", "event.player-join"), node("quit", "event.player-quit")];
  const page = pageOf([trigger, message, ...brokenElsewhere], [link("join", "quit")]);
  const { changes, connection } = mount(page);
  expect(connection.isValidConnection(run("trigger", "message"))).toBe(true);
  connection.connect(run("trigger", "message"));
  expect(changes).toHaveLength(1);
});

test("ports that cannot meet are refused", () => {
  const { connection } = mount(pageOf([trigger, message]));
  expect(
    connection.isValidConnection({ source: "trigger", sourceHandle: "out", target: "message", targetHandle: "out" }),
  ).toBe(false);
  expect(
    connection.isValidConnection({ source: "message", sourceHandle: "in", target: "trigger", targetHandle: "in" }),
  ).toBe(false);
});

test("a single-connection port refuses a second connection", () => {
  const quest = node("quest", "quest");
  const first = node("first", "condition.comparison");
  const second = node("second", "condition.comparison");
  const wire = (source: string): Connection => ({
    source,
    sourceHandle: "condition",
    target: "quest",
    targetHandle: "activeWhen",
  });
  const existing = { id: "e", source: "first", sourcePort: "condition", target: "quest", targetPort: "activeWhen" };
  expect(mount(pageOf([quest, first, second])).connection.isValidConnection(wire("second"))).toBe(true);
  expect(mount(pageOf([quest, first, second], [existing])).connection.isValidConnection(wire("second"))).toBe(false);
});

test("a connection that would close a loop is refused", () => {
  const next = node("next", "action.message");
  const { connection } = mount(pageOf([trigger, message, next], [link("message", "next")]));
  expect(connection.isValidConnection(run("next", "message"))).toBe(false);
  expect(connection.isValidConnection(run("message", "message"))).toBe(false);
});

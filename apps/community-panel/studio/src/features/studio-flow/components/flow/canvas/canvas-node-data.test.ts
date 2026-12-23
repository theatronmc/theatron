import { expect, test } from "bun:test";
import {
  EXTENSION_ENTRY_NODE_TYPE,
  extensionEntryNodeConfigFromCatalogItem,
  type FlowPageEdge,
  type FlowPageExtensionCatalogItem,
  type FlowPageNode,
} from "@apeyron-engineering/shared-types";
import { present } from "@/lib/test-support";
import { toReactNodes } from "./canvas-model";
import {
  actionNeedsSetup,
  createStableNodeDecorator,
  nodesWithExtensionStatus,
  keepUnchangedNodeData,
} from "./canvas-node-data";

const saved: FlowPageNode[] = [
  { id: "a", nodeType: "action.message", config: { label: "Greet", message: "Welcome" }, x: 10, y: 20 },
  { id: "b", nodeType: "action.heal", config: { amount: 4 }, x: 400, y: 20 },
];

test("moving one node leaves the other nodes and their data as they were", () => {
  const decorate = createStableNodeDecorator();
  const [first, second] = toReactNodes(saved);
  const moving = present(first);
  const still = present(second);
  const before = [moving, still].map((node) => decorate(node, { summary: undefined }));
  const after = [{ ...moving, position: { x: 50, y: 60 } }, still].map((node) =>
    decorate(node, { summary: undefined }),
  );
  expect(after[1]).toBe(present(before[1]));
  expect(present(after[0]).data).toBe(present(before[0]).data);
  expect(present(after[0]).position).toEqual({ x: 50, y: 60 });
  expect(decorate(still, { summary: "Changed" }).data).not.toBe(still.data);
});

test("a copy of the page keeps the data of every node that did not change", () => {
  const previous = toReactNodes(saved);
  const moved = structuredClone(saved).map((node) => (node.id === "a" ? { ...node, x: 99 } : node));
  const next = toReactNodes(moved).map((node, index) => keepUnchangedNodeData(previous[index], node));
  expect(present(next[1]).data).toBe(present(previous[1]).data);
  expect(present(next[0]).data.node.x).toBe(99);
});

test("building the canvas nodes leaves the saved page as it was", () => {
  const page = structuredClone(saved);
  const decorate = createStableNodeDecorator();
  const drawn = toReactNodes(page).map((node) => decorate(node, { incomplete: true, summary: "Shown only" }));
  expect(page).toEqual(saved);
  expect(drawn.map(({ data }) => data.node)).toEqual(saved);
  expect(drawn.map(({ position }) => position)).toEqual(saved.map(({ x, y }) => ({ x, y })));
});

test("an action is incomplete while a setting it needs is empty", () => {
  const action = (config: Record<string, unknown>) => ({
    id: "a",
    nodeType: "action.message",
    config,
    x: 0,
    y: 0,
  });
  expect(actionNeedsSetup(action({ message: "" }))).toBe(true);
  expect(actionNeedsSetup(action({ message: "Welcome" }))).toBe(false);
});

const item: FlowPageExtensionCatalogItem = {
  extensionId: "example:kit",
  extensionTitle: "Kit",
  extensionVersion: "1.0.0",
  origin: "local",
  releaseId: null,
  entryId: "example:kit.grant",
  label: "Grant kit",
  description: "Gives the starter kit",
  revision: 2,
  entrySha256: "a".repeat(64),
  role: "action",
  scopes: ["player"],
  requiresPlayerEvent: true,
  ports: [
    { id: "run", direction: "input", channel: "execution", label: "Run" },
    {
      id: "amount",
      direction: "input",
      channel: "value",
      type: { kind: "integer" },
      literalField: "amount",
      label: "Amount",
    },
  ],
  configuration: {
    root: "root",
    nodes: [
      { id: "root", kind: "object", fields: [{ key: "amount", schema: "count", required: true }] },
      { id: "count", kind: "integer" },
    ],
  },
  presentation: { label: "Grant kit", description: "Gives the starter kit", controls: [] },
};

function status(
  catalog: FlowPageExtensionCatalogItem[] | undefined,
  configuration: Record<string, unknown> = {},
  edges: FlowPageEdge[] = [],
) {
  const config = { ...extensionEntryNodeConfigFromCatalogItem(item), configuration };
  const nodes = toReactNodes([{ id: "x", nodeType: EXTENSION_ENTRY_NODE_TYPE, config, x: 0, y: 0 }]);
  return present(nodesWithExtensionStatus(nodes, edges, catalog, createStableNodeDecorator())[0]).data;
}

test("nothing is marked before the catalog has loaded", () => {
  expect(status(undefined).unavailable).toBeUndefined();
});

test("a pinned entry the server no longer offers, or offers changed, is unavailable", () => {
  expect(status([]).unavailable).toBe(true);
  expect(status([{ ...item, revision: 3 }]).unavailable).toBe(true);
  expect(status([item], { amount: 1 })).toMatchObject({ unavailable: false, summary: "Gives the starter kit" });
});

test("a required extension setting is missing until it is typed or wired", () => {
  expect(status([item]).incomplete).toBe(true);
  expect(status([item], { amount: 1 }).incomplete).toBe(false);
  const wire = { id: "w", source: "s", sourcePort: "value", target: "x", targetPort: "amount" };
  expect(status([item], {}, [wire]).incomplete).toBe(false);
});

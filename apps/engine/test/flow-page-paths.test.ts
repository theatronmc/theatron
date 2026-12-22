import { describe, expect, test } from "bun:test";
import { flowPageGraphPath, type ExtensionPageNodes } from "engine/modules/authoring/ports/flow-page-paths.port.ts";

const nodes = {
  graph1: {
    pageId: "page-a",
    nodeId: "node-a",
    label: "Page A",
    node: { label: "Entry" },
  },
  "a\nb": {
    pageId: "page-b",
    nodeId: "node-b",
    label: "Page B",
    node: { label: "Entry" },
  },
} as unknown as ExtensionPageNodes;

describe("flowPageGraphPath", () => {
  test("maps a compiled node path back to its saved page node", () => {
    expect(flowPageGraphPath("flow", "nodes.graph1", nodes)).toBe("pages.page-a.nodes.node-a");
    expect(flowPageGraphPath("flow", "nodes.graph1.config.label", nodes)).toBe(
      "pages.page-a.nodes.node-a.config.label",
    );
    expect(flowPageGraphPath("flow", "nodes.graph1.", nodes)).toBe("pages.page-a.nodes.node-a.");
  });

  test("keeps the key prefix when the node is unknown or the path is not a node path", () => {
    expect(flowPageGraphPath("flow", "nodes.missing.x", nodes)).toBe("flow.nodes.missing.x");
    expect(flowPageGraphPath("flow", "nodes.graph1.x")).toBe("flow.nodes.graph1.x");
    expect(flowPageGraphPath("flow", "nodes.", nodes)).toBe("flow.nodes.");
    expect(flowPageGraphPath("flow", "nodes..x", nodes)).toBe("flow.nodes..x");
    expect(flowPageGraphPath("flow", "edges.graph1", nodes)).toBe("flow.edges.graph1");
    expect(flowPageGraphPath("flow", "xnodes.graph1", nodes)).toBe("flow.xnodes.graph1");
  });

  test("a line break after the node id refuses the mapping, one inside it does not", () => {
    expect(flowPageGraphPath("flow", "nodes.graph1.x\ny", nodes)).toBe("flow.nodes.graph1.x\ny");
    expect(flowPageGraphPath("flow", "nodes.a\nb.x", nodes)).toBe("pages.page-b.nodes.node-b.x");
  });

  test("a long path without a separator finishes fast", () => {
    const path = `nodes.${"a".repeat(100_000)}\n`;
    const started = performance.now();
    expect(flowPageGraphPath("flow", path, nodes)).toBe(`flow.${path}`);
    expect(performance.now() - started).toBeLessThan(1000);
  });
});

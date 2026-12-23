import { describe, expect, test } from "bun:test";
import { NPC_PAGE_TRIGGERS, incompatibleConnections, type FlowPageBody } from "@apeyron-engineering/shared-types";
import { attachedToSubject, npcTemplateAt } from "./canvas-node-factory";

const empty: FlowPageBody = {
  schemaVersion: 1,
  pageId: "page",
  nodes: [],
  edges: [],
  viewport: { x: 0, y: 0, zoom: 1 },
};

describe("the content the canvas adds", () => {
  test("an NPC template holds no incompatible connection", () => {
    const added = npcTemplateAt(empty, 0, 0, "Guard");
    expect(added.edges.length).toBeGreaterThan(0);
    expect(incompatibleConnections(added)).toEqual([]);
  });

  test.each(NPC_PAGE_TRIGGERS.map((trigger) => [trigger.spec.type, trigger] as const))(
    "%s attached to its NPC holds no incompatible connection",
    (_type, trigger) => {
      const template = npcTemplateAt(empty, 0, 0, "Guard");
      const [subject] = template.nodes.filter((node) => node.nodeType === "npc");
      if (!subject) throw new Error("The NPC template has no NPC node");
      const node = { id: "trigger", nodeType: trigger.spec.type, config: { ...trigger.defaultConfig }, x: 0, y: 0 };
      const attached = attachedToSubject(node, subject);
      const page = {
        nodes: [...template.nodes, ...attached.nodes],
        edges: [...template.edges, ...attached.edges],
      };
      expect(incompatibleConnections(page)).toEqual([]);
    },
  );
});

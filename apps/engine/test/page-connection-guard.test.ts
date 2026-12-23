import { describe, expect, test } from "bun:test";
import { UnprocessableEntityException } from "@nestjs/common";
import {
  flowPageNodeSpec,
  type BookPageBody,
  type FlowPageEdge,
  type FlowPageNode,
} from "@apeyron-engineering/shared-types";
import { assertNoIncompatibleNewConnection } from "engine/modules/authoring/database/repositories/page-connection-guard.ts";

function node(id: string, nodeType: string, config?: Record<string, unknown>): FlowPageNode {
  return {
    id,
    nodeType,
    x: 0,
    y: 0,
    config: config ?? structuredClone(flowPageNodeSpec(nodeType)?.defaultConfig ?? {}),
  };
}

function edge(source: string, sourcePort: string, target: string, targetPort: string): FlowPageEdge {
  return { id: "new-edge", source, sourcePort, target, targetPort };
}

function refusalOf(nodes: FlowPageNode[], ...added: FlowPageEdge[]) {
  const body: BookPageBody = {
    schemaVersion: 1,
    pageId: "page",
    viewport: { x: 0, y: 0, zoom: 1 },
    nodes,
    edges: added,
  };
  try {
    assertNoIncompatibleNewConnection(null, body);
  } catch (error) {
    if (error instanceof UnprocessableEntityException)
      return error.getResponse() as { code: string; message: string; pageId: string; edgeId: string; reason: object };
    throw error;
  }
  throw new Error("The connection was accepted");
}

describe("the refusal of an incompatible new connection", () => {
  const reward = node("reward", "action.quest-reward-item");

  test("names a Root in words, after a trigger", () => {
    const cases: Array<[string, string, string]> = [
      ["event.npc-right-click", "npc-trigger", "an NPC trigger"],
      ["event.region-enter", "global-event", "a global event"],
    ];
    for (const [nodeType, rootKind, words] of cases) {
      const refusal = refusalOf([node("start", nodeType), reward], edge("start", "out", "reward", "in"));
      expect(refusal).toMatchObject({
        code: "flow-page.connection-incompatible",
        pageId: "page",
        edgeId: "new-edge",
        reason: { nodeId: "reward", nodeType: "action.quest-reward-item", rootId: "start", rootKind },
      });
      expect(refusal.message).toContain(`cannot run under ${words}.`);
      expect(refusal.message).not.toContain(rootKind);
    }
  });

  test("names a Region trigger of a page", () => {
    const refusal = refusalOf(
      [node("region", "region"), node("enter", "event.region-player-enter"), reward],
      edge("enter", "out", "reward", "in"),
    );
    expect(refusal.message).toContain("cannot run under a region trigger.");
  });

  test("says what fits in the conditions of a Quest", () => {
    const outside = node("outside", "extension.entry", {
      label: "Outside",
      extensionId: "example:extension",
      entryId: "example:entry",
      revision: 1,
      entrySha256: "a".repeat(64),
      origin: "local",
      scopes: ["player"],
      configuration: {},
      ports: [{ id: "result", direction: "output", channel: "condition", label: "Result" }],
    });
    const refusal = refusalOf([node("quest", "quest"), outside], edge("outside", "result", "quest", "activeWhen"));
    expect(refusal.message).toContain("cannot be used in a Quest's Active when / Completed when");
    expect(refusal.message).toContain("only Story conditions fit there");
    expect(refusal.message).not.toContain("quest-condition");
    expect(refusal).toMatchObject({ reason: { rootKind: "quest-condition", rootId: "quest" } });
  });

  test("tells how to join a second condition on an If / Else", () => {
    const conditions = [node("first", "condition.comparison"), node("second", "condition.comparison")];
    const refusal = refusalOf(
      [node("gate", "condition.gate"), ...conditions],
      { ...edge("first", "condition", "gate", "condition"), id: "first-edge" },
      edge("second", "condition", "gate", "in"),
    );
    expect(refusal).toMatchObject({ code: "flow-page.connection-incompatible", pageId: "page", edgeId: "new-edge" });
    expect(refusal.message).toContain("The If / Else gate already reads a condition");
    expect(refusal.message).toContain("Join the conditions with All or Any");
  });
});

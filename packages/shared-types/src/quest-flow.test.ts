import { describe, expect, test } from "bun:test";
import { resolveObjectiveProgress } from "./quest-flow";

describe("resolveObjectiveProgress", () => {
  test("names the numeric target limits with thousands separators", () => {
    const page = {
      pageId: "page",
      nodes: [
        { id: "objective", nodeType: "objective.generic", config: {} },
        {
          id: "requirement",
          nodeType: "condition.comparison",
          config: {
            condition: {
              op: "gte",
              left: { kind: "variable", variableKey: "test:count" },
              right: { kind: "literal", value: 0 },
            },
          },
        },
      ],
      edges: [
        {
          id: "edge",
          source: "requirement",
          sourcePort: "condition",
          target: "objective",
          targetPort: "requirements",
        },
      ],
    };
    const resolution = resolveObjectiveProgress(page, "objective", "requirement");
    expect(resolution).toEqual({
      ok: false,
      reason: "target-out-of-range",
      message: "The Progress numeric target must be an integer between 1 and 1,000,000.",
    });
  });
});

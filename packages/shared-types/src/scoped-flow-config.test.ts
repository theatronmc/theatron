import { describe, expect, test } from "bun:test";
import { flowPageNodeSpec, scopedFlowNodeConfigIssues } from "./flow";

function issuesOf(nodeType: string, config: Record<string, unknown>) {
  return scopedFlowNodeConfigIssues({ id: "node", nodeType, config, x: 0, y: 0 }).map((issue) => issue.path);
}

describe("the checks a scoped Flow runs on each player action", () => {
  test.each(["action.visual-lightning", "action.projectile", "action.player-checkpoint"])(
    "%s accepts its own default configuration",
    (type) => {
      expect(issuesOf(type, flowPageNodeSpec(type)?.defaultConfig ?? {})).toEqual([]);
    },
  );

  test("lightning refuses a point key that is not namespaced", () => {
    expect(issuesOf("action.visual-lightning", { label: "Lightning", pointKey: "bare" })).toEqual(["pointKey"]);
    expect(issuesOf("action.visual-lightning", { label: "Lightning", pointKey: "point:strike" })).toEqual([]);
    expect(issuesOf("action.visual-lightning", { label: "Lightning" })).toEqual([]);
  });

  test("a checkpoint needs a namespaced point key", () => {
    expect(issuesOf("action.player-checkpoint", { label: "Checkpoint" })).toEqual(["pointKey"]);
    expect(issuesOf("action.player-checkpoint", { label: "Checkpoint", pointKey: "bare" })).toEqual(["pointKey"]);
    expect(issuesOf("action.player-checkpoint", { label: "Checkpoint", pointKey: "point:checkpoint" })).toEqual([]);
  });

  test("a projectile refuses a name that is not text or longer than 96 characters", () => {
    expect(issuesOf("action.projectile", { label: "Projectile", projectile: 3 })).toEqual(["projectile"]);
    expect(issuesOf("action.projectile", { label: "Projectile", projectile: "a".repeat(97) })).toEqual(["projectile"]);
    expect(issuesOf("action.projectile", { label: "Projectile", projectile: "arrow" })).toEqual([]);
    expect(issuesOf("action.projectile", { label: "Projectile" })).toEqual([]);
  });
});

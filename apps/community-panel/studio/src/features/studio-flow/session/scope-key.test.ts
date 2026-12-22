import { describe, expect, test } from "bun:test";
import { conversationScopeKey } from "./conversation-authoring-session";
import { scopedFlowScopeKey } from "./scoped-flow-authoring-session";

describe("conversationScopeKey", () => {
  test("changes with the composition, so the session starts again", () => {
    expect(conversationScopeKey("server", "composition-a", "intro")).not.toBe(
      conversationScopeKey("server", "composition-b", "intro"),
    );
  });
  test("changes when the composition is not loaded yet", () => {
    expect(conversationScopeKey("server", undefined, "intro")).not.toBe(
      conversationScopeKey("server", "composition-a", "intro"),
    );
  });
  test("stays the same for the same server, composition and conversation", () => {
    expect(conversationScopeKey("server", "composition-a", "intro")).toBe(
      conversationScopeKey("server", "composition-a", "intro"),
    );
  });
});

describe("scopedFlowScopeKey", () => {
  const scope = {
    serverId: "server",
    compositionId: "composition-a",
    worldKey: "world",
    requestedScope: "region",
    ownerHandle: "spawn",
  };
  test("changes with the composition, so the session starts again", () => {
    expect(scopedFlowScopeKey(scope)).not.toBe(scopedFlowScopeKey({ ...scope, compositionId: "composition-b" }));
  });
  test("changes with the owner and the scope", () => {
    expect(scopedFlowScopeKey(scope)).not.toBe(scopedFlowScopeKey({ ...scope, ownerHandle: "market" }));
    expect(scopedFlowScopeKey(scope)).not.toBe(scopedFlowScopeKey({ ...scope, requestedScope: "point-like" }));
  });
});

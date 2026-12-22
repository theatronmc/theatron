import { describe, expect, test } from "bun:test";
import {
  CONVERSATION_SCHEMA_VERSION,
  RETIRED_REPLY_CONDITION_FIELD,
  createConversationId,
  validateConversationDraft,
  type ConversationDefinition,
} from "./conversation";

describe("createConversationId", () => {
  test("keeps portable characters and joins the rest with single underscores", () => {
    expect(createConversationId("Shop Keeper-1")).toBe("conversation_shop_keeper_1");
  });

  test("trims leading and trailing underscores from the seed", () => {
    expect(createConversationId("__a__b__")).toBe("conversation_a__b");
    expect(createConversationId("--a--")).toBe("conversation_a");
  });

  test("falls back when the seed has no portable characters", () => {
    expect(createConversationId("___")).toBe("conversation_new");
    expect(createConversationId("")).toBe("conversation_new");
  });

  test("handles a very long run of underscores in linear time", () => {
    const run = "_".repeat(100_000);
    const started = performance.now();
    expect(createConversationId(`${run}a`)).toBe("conversation_a");
    expect(createConversationId(`a${run}`)).toBe("conversation_a");
    expect(createConversationId(`${run}!`)).toBe("conversation_new");
    expect(performance.now() - started).toBeLessThan(1000);
  });
});

describe("a reply that still carries the retired condition field", () => {
  function conversationWithReplyField(field: string): ConversationDefinition {
    const reply = { id: "reply", kind: "reply", text: "Hello", [field]: "stored" };
    return {
      schemaVersion: CONVERSATION_SCHEMA_VERSION,
      id: "conversation_a",
      title: "A",
      rootMessageId: "root",
      nodes: [
        { id: "root", kind: "message", text: { segments: [{ kind: "text", text: "Hi" }] } },
        reply as ConversationDefinition["nodes"][number],
      ],
      edges: [{ id: "edge", source: "root", target: "reply" }],
    };
  }

  test("is accepted by the draft validation, so stored conversations still load", () => {
    const issues = validateConversationDraft(conversationWithReplyField(RETIRED_REPLY_CONDITION_FIELD)).issues;
    expect(issues.filter((item) => item.code === "node-field-invalid")).toEqual([]);
  });

  test("is the only extra field a reply may carry", () => {
    const issues = validateConversationDraft(conversationWithReplyField("somethingElse")).issues;
    expect(issues.some((item) => item.code === "node-field-invalid")).toBe(true);
  });
});

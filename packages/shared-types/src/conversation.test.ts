import { describe, expect, test } from "bun:test";
import { createConversationId } from "./conversation";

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

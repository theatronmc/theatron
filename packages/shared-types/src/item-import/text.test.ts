import { describe, expect, test } from "bun:test";
import { stripMiniMessage } from "./text";

describe("stripMiniMessage", () => {
  test("removes every tag and keeps the text between them", () => {
    expect(stripMiniMessage("<red>Hello</red> <bold>world</bold>")).toBe("Hello world");
    expect(stripMiniMessage("plain")).toBe("plain");
    expect(stripMiniMessage("")).toBe("");
    expect(stripMiniMessage("<>")).toBe("");
  });

  test("a tag ends at the first closing bracket and may contain an opening one", () => {
    expect(stripMiniMessage("a<b<c>d>e")).toBe("ad>e");
    expect(stripMiniMessage("<a><b>x<c>")).toBe("x");
  });

  test("an unclosed bracket stays as text", () => {
    expect(stripMiniMessage("1 < 2")).toBe("1 < 2");
    expect(stripMiniMessage("<red>a < b")).toBe("a < b");
    expect(stripMiniMessage("a > b")).toBe("a > b");
  });

  test("a long run of opening brackets stays linear", () => {
    const input = "<".repeat(100_000);
    const started = performance.now();
    expect(stripMiniMessage(input)).toBe(input);
    expect(performance.now() - started).toBeLessThan(1000);
  });

  test("a long run of complete tags stays linear", () => {
    const started = performance.now();
    expect(stripMiniMessage("<a>x".repeat(100_000))).toBe("x".repeat(100_000));
    expect(performance.now() - started).toBeLessThan(1000);
  });
});

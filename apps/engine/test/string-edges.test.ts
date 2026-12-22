import { describe, expect, test } from "bun:test";
import { trimEdgeHyphens, trimTrailingSlashes } from "engine/shared/string-edges.ts";

describe("trimTrailingSlashes", () => {
  test("drops every trailing slash and nothing else", () => {
    expect(trimTrailingSlashes("https://cdn.example/base///")).toBe("https://cdn.example/base");
    expect(trimTrailingSlashes("https://cdn.example/base")).toBe("https://cdn.example/base");
    expect(trimTrailingSlashes("/a//b/")).toBe("/a//b");
    expect(trimTrailingSlashes("///")).toBe("");
    expect(trimTrailingSlashes("")).toBe("");
  });

  test("a trailing newline keeps the slashes before it", () => {
    expect(trimTrailingSlashes("a//\n")).toBe("a//\n");
  });

  test("a long run of slashes followed by another character finishes fast", () => {
    const input = `${"/".repeat(100_000)}x`;
    const started = performance.now();
    expect(trimTrailingSlashes(input)).toBe(input);
    expect(performance.now() - started).toBeLessThan(1000);
  });
});

describe("trimEdgeHyphens", () => {
  test("drops hyphens at both ends only", () => {
    expect(trimEdgeHyphens("--a-b--")).toBe("a-b");
    expect(trimEdgeHyphens("a-b")).toBe("a-b");
    expect(trimEdgeHyphens("---")).toBe("");
    expect(trimEdgeHyphens("")).toBe("");
  });

  test("a long run of hyphens followed by another character finishes fast", () => {
    const input = `${"-".repeat(100_000)}x${"-".repeat(100_000)}y`;
    const started = performance.now();
    expect(trimEdgeHyphens(input)).toBe(`x${"-".repeat(100_000)}y`);
    expect(performance.now() - started).toBeLessThan(1000);
  });
});

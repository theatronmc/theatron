import { describe, expect, test } from "bun:test";
import { canonicalWorldMapLocalId } from "./authoring";

describe("canonicalWorldMapLocalId", () => {
  test("lowercases, strips accents and joins runs of unsupported characters with one dash", () => {
    expect(canonicalWorldMapLocalId("Caffè Città!!")).toBe("caffe-citta");
    expect(canonicalWorldMapLocalId("a b  c")).toBe("a-b-c");
    expect(canonicalWorldMapLocalId("keep_this.and/that-ok")).toBe("keep_this.and/that-ok");
  });

  test("trims leading and trailing dashes", () => {
    expect(canonicalWorldMapLocalId("---abc---")).toBe("abc");
    expect(canonicalWorldMapLocalId("  abc  ")).toBe("abc");
    expect(canonicalWorldMapLocalId("-a-b-")).toBe("a-b");
  });

  test("falls back to item when nothing is left", () => {
    expect(canonicalWorldMapLocalId("")).toBe("item");
    expect(canonicalWorldMapLocalId("---")).toBe("item");
    expect(canonicalWorldMapLocalId("!!!")).toBe("item");
  });

  test("keeps at most 95 characters", () => {
    expect(canonicalWorldMapLocalId("a".repeat(200))).toBe("a".repeat(95));
  });

  test("finishes fast on a long run of dashes that does not end the value", () => {
    const started = performance.now();
    const id = canonicalWorldMapLocalId(`${"-".repeat(100_000)}a${"-".repeat(100_000)}b`);
    expect(performance.now() - started).toBeLessThan(1000);
    expect(id).toBe(`a${"-".repeat(94)}`);
  });

  test("finishes fast on a long run of dashes after the last character", () => {
    const started = performance.now();
    const id = canonicalWorldMapLocalId(`a${"-".repeat(100_000)}`);
    expect(performance.now() - started).toBeLessThan(1000);
    expect(id).toBe("a");
  });
});

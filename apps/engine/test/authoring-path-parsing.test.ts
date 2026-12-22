import { expect, test } from "bun:test";
import { parseInteractionPath } from "engine/modules/authoring/services/item-mechanic-preset.service.ts";
import { customItemPath } from "engine/modules/authoring/services/library-definition.service.ts";

function elapsedMilliseconds(run: () => void): number {
  const started = performance.now();
  run();
  return performance.now() - started;
}

test("an interaction path is split into its index and the remaining path", () => {
  expect(parseInteractionPath("interactions.0")).toEqual({ index: 0, rest: "" });
  expect(parseInteractionPath("interactions.12.cooldown.seconds")).toEqual({ index: 12, rest: ".cooldown.seconds" });
  expect(parseInteractionPath("interactions.3[1]")).toEqual({ index: 3, rest: "[1]" });
});

test("a path that is not an interaction path is refused", () => {
  expect(parseInteractionPath("presets.0")).toBeNull();
  expect(parseInteractionPath("interactions.")).toBeNull();
  expect(parseInteractionPath("interactions.x")).toBeNull();
  expect(parseInteractionPath("xinteractions.1")).toBeNull();
  expect(parseInteractionPath("interactions.1\nnext")).toBeNull();
});

test("a very long interaction index is parsed or refused without backtracking", () => {
  const digits = "7".repeat(100_000);
  expect(elapsedMilliseconds(() => parseInteractionPath(`interactions.${digits}.field`))).toBeLessThan(1000);
  expect(
    elapsedMilliseconds(() => expect(parseInteractionPath(`interactions.${digits}\nfield`)).toBeNull()),
  ).toBeLessThan(1000);
});

test("a custom item name becomes a lowercase path of single underscores", () => {
  expect(customItemPath("Hello, World!")).toBe("hello_world");
  expect(customItemPath("  Crème Brûlée  ")).toBe("creme_brulee");
  expect(customItemPath("__a__b__")).toBe("a_b");
  expect(customItemPath("***")).toBe("item");
  expect(customItemPath("")).toBe("item");
});

test("a custom item name made of separators is trimmed in linear time", () => {
  expect(elapsedMilliseconds(() => expect(customItemPath("_".repeat(100_000))).toBe("item"))).toBeLessThan(1000);
  expect(elapsedMilliseconds(() => expect(customItemPath(`${"_".repeat(100_000)}x`)).toBe("x"))).toBeLessThan(1000);
  expect(elapsedMilliseconds(() => expect(customItemPath(`x${"!".repeat(100_000)}`)).toBe("x"))).toBeLessThan(1000);
});

import { describe, expect, test } from "bun:test";
import { storyValueConstraintIssue } from "./story-diagnostics";

const decimalVariable = (scale: number) => ({
  type: "decimal",
  constraints: { scale, min: "-1000000", max: "1000000" },
});

describe("storyValueConstraintIssue decimal values", () => {
  test("accepts a canonical decimal within scale and limits", () => {
    expect(storyValueConstraintIssue(decimalVariable(2), "12.50")).toBeNull();
    expect(storyValueConstraintIssue(decimalVariable(2), "-3")).toBeNull();
  });

  test("ignores trailing zeros when comparing against the scale", () => {
    expect(storyValueConstraintIssue(decimalVariable(1), "1.500000")).toBeNull();
    expect(storyValueConstraintIssue(decimalVariable(1), "1.25")).toBe("The value exceeds the Variable scale.");
  });

  test("rejects a non canonical decimal", () => {
    expect(storyValueConstraintIssue(decimalVariable(2), "01.5")).toBe("The value needs a canonical decimal.");
    expect(storyValueConstraintIssue(decimalVariable(2), "1.")).toBe("The value needs a canonical decimal.");
  });

  test("rejects a long run of zeros after the decimal point in linear time", () => {
    const value = `0.${"0".repeat(100_000)}1`;
    const started = performance.now();
    expect(storyValueConstraintIssue(decimalVariable(2), value)).toBe("The value needs a canonical decimal.");
    expect(performance.now() - started).toBeLessThan(1000);
  });

  test("handles a long fraction of trailing zeros without backtracking", () => {
    const value = `1.5${"0".repeat(100_000)}`;
    const started = performance.now();
    expect(storyValueConstraintIssue(decimalVariable(1), value)).toBe("The value needs a canonical decimal.");
    expect(performance.now() - started).toBeLessThan(1000);
  });

  test("trims a long run of trailing zeros in a limit in linear time", () => {
    const body = { type: "decimal", constraints: { scale: 2, min: `1.${"0".repeat(100_000)}`, max: "10" } };
    const started = performance.now();
    expect(storyValueConstraintIssue(body, "0.5")).toBe("The value does not respect the Variable limits.");
    expect(storyValueConstraintIssue(body, "5")).toBeNull();
    expect(performance.now() - started).toBeLessThan(1000);
  });
});

import { describe, expect, test } from "bun:test";
import { variableKind } from "engine/modules/authoring/schemas/kinds/variable.kind.ts";

function normalizeDecimal(initialValue: string, min = "0", max = "100") {
  const body = {
    type: "decimal",
    scope: "player",
    initialValue,
    constraints: { min, max, scale: 8 },
  };
  const normalized = variableKind.normalize?.(body) as {
    initialValue: string;
    constraints: { min: string; max: string };
  };
  return normalized;
}

describe("variable decimal normalization", () => {
  test("drops trailing fraction zeros and keeps the rest", () => {
    expect(normalizeDecimal("1.500").initialValue).toBe("1.5");
    expect(normalizeDecimal("1.0").initialValue).toBe("1");
    expect(normalizeDecimal("1.0050").initialValue).toBe("1.005");
    expect(normalizeDecimal("0.000").initialValue).toBe("0");
    expect(normalizeDecimal("10.100").initialValue).toBe("10.1");
  });

  test("normalizes the limits as well", () => {
    const { constraints } = normalizeDecimal("1", "-2.50", "7.00");
    expect(constraints.min).toBe("-2.5");
    expect(constraints.max).toBe("7");
  });

  test("negative zero loses its sign", () => {
    expect(normalizeDecimal("-0.00").initialValue).toBe("0");
    expect(normalizeDecimal("-0.50").initialValue).toBe("-0.5");
  });

  test("a long run of zeros followed by another digit finishes fast", () => {
    const started = performance.now();
    expect(normalizeDecimal(`1.${"0".repeat(100_000)}`).initialValue).toBe("1");
    expect(normalizeDecimal(`1.${"0".repeat(100_000)}1`).initialValue).toBe(`1.${"0".repeat(100_000)}1`);
    expect(performance.now() - started).toBeLessThan(1000);
  });
});

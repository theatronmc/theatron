import { describe, expect, test } from "bun:test";
import { isRecord } from "../is-record";
import { convertExternalItem } from "./convert";
import type { ExternalItemSource } from "./external-item-source";

function convert(fields: Record<string, unknown>) {
  const source: ExternalItemSource = { dialect: "nexo", sourceId: "sample", fields, inherited: [] };
  return convertExternalItem(source, { slug: "sample", bundle: new Map() });
}

function consumeSeconds(raw: unknown): number | undefined {
  const consumable = convert({ Components: { consumable: { consume_seconds: raw } } }).document.dataComponents[
    "minecraft:consumable"
  ];
  if (consumable?.type !== "object") return undefined;
  return (consumable.value as { consumeSeconds: number }).consumeSeconds;
}

describe("vendor durations", () => {
  test("a number, a unit and surrounding whitespace are read", () => {
    expect(consumeSeconds(2)).toBe(2);
    expect(consumeSeconds("1.5")).toBeCloseTo(1.5);
    expect(consumeSeconds("20t")).toBe(1);
    expect(consumeSeconds("2m")).toBe(120);
    expect(consumeSeconds(" 3 S ")).toBe(3);
    expect(consumeSeconds("\n10 t\n")).toBeCloseTo(0.5);
  });

  test("anything else falls back to the default", () => {
    for (const raw of ["", "s", "1..5", "1.", "1x", "1 ss", "1 2", "-1s", "1e3", {}])
      expect(consumeSeconds(raw)).toBeCloseTo(1.6);
  });

  test("long runs of digits and whitespace stay linear", () => {
    const started = performance.now();
    expect(consumeSeconds(`1${" ".repeat(100_000)}x`)).toBeCloseTo(1.6);
    expect(consumeSeconds(`${"1".repeat(100_000)}x`)).toBeCloseTo(1.6);
    expect(consumeSeconds(`${" ".repeat(100_000)}1 ${" ".repeat(100_000)}x`)).toBeCloseTo(1.6);
    expect(performance.now() - started).toBeLessThan(1000);
  });
});

function messageOf(action: string) {
  const { document, report } = convert({ Mechanics: { clickaction: { actions: [action] } } });
  const nodes = document.interactions?.[0]?.program.nodes ?? [];
  const entry = nodes.find((node) => node.entryId === "theatron:player.message");
  const configuration: unknown = entry?.configuration;
  return {
    message: isRecord(configuration) ? configuration.message : undefined,
    lines: report.items[0]?.lines.map((line) => line.code),
  };
}

describe("action lines", () => {
  test("the type is read in brackets and the text after it is trimmed on the left", () => {
    expect(messageOf("[message] hello").message).toBe("hello");
    expect(messageOf("[MESSAGE]\t  two words ").message).toBe("two words");
    expect(messageOf("[message]kept").message).toBe("kept");
    expect(messageOf("[message] first\nsecond").message).toBe("first\nsecond");
  });

  test("a line without a bracketed type is refused", () => {
    for (const line of ["message hello", "[] hello", "[a b] hello", "[message hello"])
      expect(messageOf(line).lines).toContain("refused:unknown-action");
  });

  test("long runs of whitespace stay linear", () => {
    const started = performance.now();
    expect(messageOf(`[message]${" ".repeat(100_000)}x`).message).toBe("x");
    expect(messageOf(`[${"a".repeat(100_000)} ] x`).lines).toContain("refused:unknown-action");
    expect(messageOf(`[message]${" \n".repeat(50_000)}`).message).toBe("");
    expect(performance.now() - started).toBeLessThan(1000);
  });
});
